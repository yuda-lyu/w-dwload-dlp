import fs from 'fs'
import cp from 'child_process'
import path from 'path'
import assert from 'assert/strict'
import { getEventListeners } from 'events'
import execProcessList from 'wsemi/src/execProcessList.mjs'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { setupMirror } from './tools/dwMirror.mjs'
import { ensureFfmpeg, FFMPEG_BUDGET_MS } from './tools/ffmpegBins.mjs'
import { isolateExternal } from './tools/sampleServer.mjs'
import { startMediaServer } from './tools/mediaServer.mjs'
import { pointTmp, listWork } from './tools/tmpEnv.mjs'


//規格(sgud/rule/rulebook_download.md R11): 以真yt-dlp.exe與真ffmpeg.exe驗取消: 落定時yt-dlp與其子孫行程皆已結束、工作夾已刪、暫存夾不遺留yt-dlp.exe之解壓夾、fp原有之檔不變
//yt-dlp.exe為單檔執行檔, 執行時為兩層行程(啟動程式與其子行程), 需ffmpeg.exe者為其再下一層
//樣本由ffmpeg.exe當場產生, 由只聽127.0.0.1之服務供應並停在下載途中; 備妥ffmpeg.exe之後全程離線, 其餘各時點以假yt-dlp驗(api-signal.test.mjs)
describe(`cancelling with the real yt-dlp`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    let fdt = path.resolve('./test/_tmp/dwSignalTmp')
    let fdTmp = path.join(fdt, 'tmp')
    let fp = path.join(fdt, 'out', 'a.mp4')
    let srv = null
    let undo = []
    let pids = [] //本案所起之行程

    before(async function() {
        this.timeout(FFMPEG_BUDGET_MS)
        let fpFfmpeg = await ensureFfmpeg()
        let old = process.env.W_BIN_OFFLINE
        undo.push(() => {
            if (old === undefined) {
                delete process.env.W_BIN_OFFLINE
            }
            else {
                process.env.W_BIN_OFFLINE = old
            }
        })
        process.env.W_BIN_OFFLINE = '1'
        undo.push(setupMirror('dwSignal').restore)
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        undo.push(pointTmp(fdTmp))
        undo.push(isolateExternal())
        let spawnBak = cp.spawn
        cp.spawn = (...args) => {
            let c = spawnBak(...args)
            pids.push(c.pid)
            return c
        }
        undo.push(() => {
            cp.spawn = spawnBak
        })
        srv = await startMediaServer(fpFfmpeg, path.join(fdt, 'media'))
    })
    after(async function() {
        if (srv) {
            await srv.close()
        }
        for (let f of undo.reverse()) {
            f()
        }
        fs.rmSync(fdt, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    })
    beforeEach(function() {
        pids.length = 0
        fs.writeFileSync(fp, 'OLD')
    })

    //treeOf, 由pid起之整棵行程樹(含其自身), 每項為{ pid, name, startMs }; 父行程之識別碼可能被重用, 故子行程不得早於父行程
    let treeOf = async(pid) => {
        let ps = await execProcessList()
        let out = ps.filter((p) => p.pid === pid)
        for (let i = 0; i < out.length; i++) {
            out.push(...ps.filter((p) => p.ppid === out[i].pid && p.pid !== p.ppid && p.startMs >= out[i].startMs))
        }
        return out
    }
    let aliveOf = async(tree) => {
        let ps = await execProcessList()
        return tree.filter((t) => ps.some((p) => p.pid === t.pid && p.startMs === t.startMs)).map((t) => t.name)
    }
    let countOf = (tree, name) => tree.filter((p) => p.name.toLowerCase() === name).length

    //cancelAt, 令伺服器停在h(srv.hold所回者), 執行run(signal), 停住後取消, 斷言落定時之狀態; nFfmpeg為當時應有之ffmpeg.exe行程數
    let cancelAt = async(h, nFfmpeg, run) => {
        let ac = new AbortController()
        let reason = new Error('stop by the user')
        let settled = false
        let pm = run(ac.signal).then((v) => ({ ok: true, v }), (err) => ({ ok: false, err })).finally(() => {
            settled = true
        })
        let tree = []
        let r = null
        try {
            await Promise.race([h.reached, pm]) //提早落定者不等到逾時
            assert.equal(settled, false)
            tree = await treeOf(pids[0])
            assert.equal(countOf(tree, 'yt-dlp.exe'), 2, tree.map((p) => p.name).join())
            assert.equal(countOf(tree, 'ffmpeg.exe'), nFfmpeg, tree.map((p) => p.name).join())
            assert.equal(listWork(fdTmp).length, 1)
        }
        finally {
            ac.abort(reason) //斷言失敗者亦不留下行程
            r = await pm
        }
        assert.deepEqual(listWork(fdTmp), []) //落定當下工作夾已刪除
        assert.equal(r.ok, false)
        assert.ok(r.err === reason, 'should reject with signal.reason itself')
        assert.deepEqual(await aliveOf(tree), [])
        await h.closed //下載之連線已中斷
        assert.deepEqual(fs.readdirSync(fdTmp).filter((v) => v !== 'w-dwload-dlp'), []) //不遺留解壓夾(_MEI…)
        assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
        assert.deepEqual(fs.readdirSync(path.dirname(fp)), ['a.mp4'])
        assert.equal(getEventListeners(ac.signal, 'abort').length, 0)
    }

    it(`should end yt-dlp and its child process when aborted while a fragment is downloaded, and report nothing after that`, async function() {
        let calls = []
        await cancelAt(srv.hold('/hls/v2.ts'), 0, (signal) => WDwloadDlp(`${srv.origin}/hls/master.m3u8`, fp, { signal, funProg: (...a) => calls.push(a) }))
        assert.equal(calls.length > 0 && calls.every((v) => v[0] < 100), true, JSON.stringify(calls))
    })

    it(`should end ffmpeg.exe too when aborted while yt-dlp lets it download`, async function() {
        await cancelAt(srv.hold('/hls/v1.ts'), 1, (signal) => WDwloadDlp(`${srv.origin}/hls/enc.m3u8`, fp, { signal }))
    })

    it(`should do the same for dwloadSubtitle while the information of the video is read`, async function() {
        //yt-dlp對播放清單先發1個請求看類型(只讀標頭), 第2個才讀內容
        await cancelAt(srv.hold('/hls/master.m3u8', 2), 0, (signal) => WDwloadDlp.dwloadSubtitle(`${srv.origin}/hls/master.m3u8`, { signal }))
    })

    it(`should download as usual with a signal that is not aborted, and leave neither the work folder nor what yt-dlp unpacks`, async function() {
        let ac = new AbortController()
        assert.equal(await WDwloadDlp(`${srv.origin}/mp4.mp4`, fp, { signal: ac.signal }), 'ok')
        assert.equal(fs.readFileSync(fp).equals(srv.read('/mp4.mp4')), true)
        assert.deepEqual(listWork(fdTmp), [])
        assert.deepEqual(fs.readdirSync(fdTmp).filter((v) => v !== 'w-dwload-dlp'), [])
        assert.equal(getEventListeners(ac.signal, 'abort').length, 0)
        let err = await WDwloadDlp.dwloadSubtitle(`${srv.origin}/mp4.mp4`, { signal: ac.signal }).catch((e) => e)
        assert.match(err, /^\[noSubtitle\] /)
        assert.equal(getEventListeners(ac.signal, 'abort').length, 0)
    })

})
