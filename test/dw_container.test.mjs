import fs from 'fs'
import cp from 'child_process'
import path from 'path'
import assert from 'assert/strict'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { setupMirror } from './tools/dwMirror.mjs'
import { ensureFfmpeg, FFMPEG_BUDGET_MS } from './tools/ffmpegBins.mjs'
import { isolateExternal } from './tools/sampleServer.mjs'
import { startMediaServer, tracksOf, sizeOf } from './tools/mediaServer.mjs'
import { pointTmp, listWork } from './tools/tmpEnv.mjs'


//規格(sgud/rule/rulebook.md R3、R8、R9、R10): 以真yt-dlp.exe與真ffmpeg.exe驗假yt-dlp測不到者, 即引數交給真程式後之結果:
//1. 結果檔一律為mp4: 只換容器不重新編碼, 已為mp4者位元不變, 無法換者[remuxFailed]
//2. 兩入口皆不讀使用者之yt-dlp設定檔
//3. 暫存夾路徑含yt-dlp輸出範本之語法(%與$)時照常
//4. opt.maxRes取不逾該值之最高畫質(短邊), 皆逾者取最低者; 未給或非正整數者為最高畫質(R12)
//樣本由ffmpeg.exe當場產生, 由只聽127.0.0.1之服務供應; 備妥ffmpeg.exe之後全程離線(W_BIN_OFFLINE), yt-dlp.exe之對外請求經不通之代理
describe(`containers, user settings and folder names with the real yt-dlp`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    let fdt = path.resolve('./test/_tmp/dwContainerTmp')
    let fdTmp = path.join(fdt, 'tmp')
    let fdOut = path.join(fdt, 'out')
    let fpFfmpeg = ''
    let fpDlp = ''
    let srv = null
    let undo = []
    let keep = (k) => {
        let old = process.env[k]
        undo.push(() => {
            if (old === undefined) {
                delete process.env[k]
            }
            else {
                process.env[k] = old
            }
        })
    }

    before(async function() {
        this.timeout(FFMPEG_BUDGET_MS)
        fpFfmpeg = await ensureFfmpeg()
        for (let k of ['W_BIN_OFFLINE', 'APPDATA']) {
            keep(k)
        }
        process.env.W_BIN_OFFLINE = '1'
        undo.push(setupMirror('dwContainer').restore)
        fs.rmSync(fdt, { recursive: true, force: true })
        undo.push(pointTmp(fdTmp))
        undo.push(isolateExternal())
        fpDlp = (await WDwloadDlp.ensureBins({ names: 'yt-dlp.exe' }))['yt-dlp.exe']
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
        fs.rmSync(fdOut, { recursive: true, force: true })
        fs.mkdirSync(fdOut, { recursive: true })
    })
    afterEach(function() {
        assert.deepEqual(listWork(fdTmp), []) //工作夾皆已刪除
    })

    //dwl, 下載樣本p, 回傳'ok'或reject之字串
    let dwl = (p, fp, opt) => WDwloadDlp(`${srv.origin}${p}`, fp, opt).catch((err) => err)
    let sub = (p, opt) => WDwloadDlp.dwloadSubtitle(`${srv.origin}${p}`, opt).catch((err) => err)
    let headOf = (b) => b.subarray(0, 4).toString('hex') === '1a45dfa3' ? 'webm' : (b.subarray(4, 8).toString('latin1') === 'ftyp' ? 'mp4' : 'unknown')

    //plain, 不經本套件直接執行yt-dlp.exe下載mp4樣本(不加--ignore-config), 回傳是否寫出檔案; 作為設定檔確實生效之對照
    let plain = async(fpExe) => {
        let fd = path.join(fdOut, 'plain')
        fs.mkdirSync(fd, { recursive: true })
        await new Promise((resolve, reject) => {
            let c = cp.spawn(fpExe, ['-o', 'x.mp4', '--', `${srv.origin}/mp4.mp4`], { cwd: fd, windowsHide: true, stdio: 'ignore' })
            c.on('error', reject)
            c.on('close', resolve)
        })
        return fs.existsSync(path.join(fd, 'x.mp4'))
    }

    describe(`container`, function() {

        for (let p of ['/webm.webm', '/noext-webm']) {
            it(`should put a webm into an mp4 container and keep the codecs of its tracks (${p})`, async function() {
                let fp = path.join(fdOut, 'a.mp4')
                assert.equal(headOf(srv.read(p)), 'webm') //樣本確為webm
                assert.equal(await dwl(p, fp), 'ok')
                assert.equal(headOf(fs.readFileSync(fp)), 'mp4')
                assert.deepEqual(await tracksOf(fpFfmpeg, fp), ['Video: vp9', 'Audio: opus'])
            })
        }

        for (let p of ['/mp4.mp4', '/noext-mp4']) {
            it(`should store an mp4 without changing a byte (${p})`, async function() {
                let fp = path.join(fdOut, 'a.mp4')
                assert.equal(await dwl(p, fp), 'ok')
                assert.equal(fs.readFileSync(fp).equals(srv.read(p)), true)
            })
        }

        it(`should reject [remuxFailed] and keep the existing file when the tracks can not be put into an mp4 container`, async function() {
            let fp = path.join(fdOut, 'a.mp4')
            fs.writeFileSync(fp, 'OLD')
            let ls = (await dwl('/vp8.webm', fp)).split('\n')
            assert.equal(ls[0], '[remuxFailed] the downloaded media can not be put into an mp4 container (only the container is changed, the media is not re-encoded)')
            assert.equal(ls.some((v) => v.startsWith('ERROR: Postprocessing: ')), true, ls.join('\n'))
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
            assert.deepEqual(fs.readdirSync(fdOut), ['a.mp4'])
        })

        it(`should merge separate video and audio tracks into one mp4, and report the fragments of both`, async function() {
            let fp = path.join(fdOut, 'a.mp4')
            let calls = []
            assert.equal(await dwl('/hls/master.m3u8', fp, { funProg: (...args) => calls.push(args) }), 'ok')
            assert.equal(headOf(fs.readFileSync(fp)), 'mp4')
            assert.deepEqual((await tracksOf(fpFfmpeg, fp)).sort(), ['Audio: aac', 'Video: h264'])
            assert.deepEqual(calls[calls.length - 1], [100, 7, 7]) //影4段、音3段
            for (let i = 1; i < calls.length; i++) {
                assert.equal(calls[i][0] >= calls[i - 1][0] && calls[i][1] >= calls[i - 1][1] && calls[i][2] >= calls[i - 1][2], true, JSON.stringify(calls))
            }
        })

    })

    describe(`highest resolution to download`, function() {

        for (let [title, p, opt, size] of [
            ['the highest one without maxRes', '/hls/res.m3u8', undefined, '480x270'],
            ['the highest one when maxRes is not a positive integer', '/hls/res.m3u8', { maxRes: 0 }, '480x270'],
            ['the highest one when all are below maxRes', '/hls/res.m3u8', { maxRes: 1080 }, '480x270'],
            ['the one equal to maxRes', '/hls/res.m3u8', { maxRes: 180 }, '320x180'],
            ['the highest one below maxRes', '/hls/res.m3u8', { maxRes: 269 }, '320x180'],
            ['the lowest one when all are above maxRes', '/hls/res.m3u8', { maxRes: 50 }, '128x96'],
            ['the one whose width is within maxRes for a portrait video', '/hls/resv.m3u8', { maxRes: 200 }, '180x320'],
        ]) {
            it(`should take ${title}`, async function() {
                let fp = path.join(fdOut, 'a.mp4')
                assert.equal(await dwl(p, fp, opt), 'ok')
                assert.equal(await sizeOf(fpFfmpeg, fp), size)
            })
        }

        it(`should not fail for a source that does not tell its resolution`, async function() {
            let fp = path.join(fdOut, 'a.mp4')
            assert.equal(await dwl('/mp4.mp4', fp, { maxRes: 50 }), 'ok')
            assert.equal(fs.readFileSync(fp).equals(srv.read('/mp4.mp4')), true)
        })

    })

    describe(`settings of the user`, function() {

        it(`should ignore the yt-dlp configuration in the application data folder in both entries`, async function() {
            let fd = path.join(fdt, 'appdata')
            fs.mkdirSync(path.join(fd, 'yt-dlp'), { recursive: true })
            fs.writeFileSync(path.join(fd, 'yt-dlp', 'config'), '--simulate\n--no-progress\n')
            process.env.APPDATA = fd
            assert.equal(await plain(fpDlp), false) //對照: 該設定檔確實會被yt-dlp讀取
            let calls = []
            let fp = path.join(fdOut, 'a.mp4')
            assert.equal(await dwl('/hls/master.m3u8', fp, { funProg: (...args) => calls.push(args) }), 'ok')
            assert.equal(calls.some((v) => v[0] < 100), true, JSON.stringify(calls)) //下載中之進度未因設定而消失
            assert.match(await sub('/mp4.mp4'), /^\[noSubtitle\] /) //取得影片資訊(未因設定而不寫檔)才得此結果
        })

        it(`should ignore the yt-dlp configuration beside the executable`, async function() {
            let old = process.env.W_BIN_CACHE
            process.env.W_BIN_CACHE = path.join(fdt, 'cache') //專用之執行檔副本, 不在共用之快取夾放設定檔
            try {
                let fpExe = (await WDwloadDlp.ensureBins({ names: 'yt-dlp.exe' }))['yt-dlp.exe']
                fs.writeFileSync(path.join(path.dirname(fpExe), 'yt-dlp.conf'), '--simulate\n')
                assert.equal(await plain(fpExe), false)
                assert.match(await sub('/mp4.mp4'), /^\[noSubtitle\] /)
            }
            finally {
                if (old === undefined) {
                    delete process.env.W_BIN_CACHE
                }
                else {
                    process.env.W_BIN_CACHE = old
                }
            }
        })

    })

    describe(`temporary folder whose name has the syntax of the output template of yt-dlp`, function() {

        //不含已存在之環境變數(例如%TEMP%): yt-dlp.exe之啟動程式自己會展開暫存夾路徑內之%變數名%而無法啟動, 非引數所能避免
        for (let name of ['%(id)s', '100% $HOME 中文 %NOT_SET_1801%']) {
            it(`should download the media and the subtitle when the folder is named ${name}`, async function() {
                let back = pointTmp(path.join(fdTmp, name))
                let spawnBak = cp.spawn
                //第1次執行之影片資訊補上由本機供應之字幕軌, 使第2次以真yt-dlp依該檔下載字幕; 監聽先於execProcess登記, 故於其結束等待之前改完
                cp.spawn = (prog, args, opts) => {
                    let c = spawnBak(prog, args, opts)
                    if (args.includes('--write-info-json')) {
                        c.on('close', () => {
                            let fpInfo = path.join(opts.cwd, 'dl.info.json')
                            let info = JSON.parse(fs.readFileSync(fpInfo, 'utf8'))
                            info.subtitles = { en: [{ ext: 'json3', name: 'English', url: `${srv.origin}/en.json3` }] }
                            fs.writeFileSync(fpInfo, JSON.stringify(info))
                        })
                    }
                    return c
                }
                try {
                    let fp = path.join(fdOut, 'a.mp4')
                    assert.equal(await dwl('/mp4.mp4', fp), 'ok')
                    assert.equal(fs.readFileSync(fp).equals(srv.read('/mp4.mp4')), true)
                    let r = await sub('/mp4.mp4')
                    assert.equal(r.plainText, 'line one\n第二行', String(r))
                    assert.equal(r.language, 'en')
                    assert.deepEqual(listWork(path.join(fdTmp, name)), [])
                }
                finally {
                    cp.spawn = spawnBak
                    back()
                }
            })
        }

    })

})
