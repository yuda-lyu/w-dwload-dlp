import fs from 'fs'
import cp from 'child_process'
import path from 'path'
import assert from 'assert/strict'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { setupMirror } from './tools/dwMirror.mjs'
import { ensureFfmpeg, FFMPEG_BUDGET_MS } from './tools/ffmpegBins.mjs'
import { isolateExternal } from './tools/sampleServer.mjs'
import { startMediaServer, framesOf } from './tools/mediaServer.mjs'
import { pointTmp, listWork } from './tools/tmpEnv.mjs'


//規格(sgud/rule/rulebook_download.md R14): 來源缺片段時不得回成功, 以真yt-dlp.exe與真ffmpeg.exe驗:
//1. 清單所列者(HLS; DASH之SegmentTimeline)缺任一段即[fragmentMissing], fp原有之檔不變, 細節為各軌所缺之編號與HTTP狀態
//2. 由片長推算者(DASH之編號加片長)以各Period為單位, 某一軌於其Period之最末連續數段404為該軌於該Period到此為止, 照常完成; 其餘同上
//3. 一經確定即終止yt-dlp與其子孫, 其後之片段不再下載
//4. yt-dlp改由ffmpeg下載者亦同, 由ffmpeg之固定字樣判定; 換版而字樣改變時本檔會紅
//5. opt.skipMissingFragments為true者不判定, 存下其餘
//6. 重試而成功者不算缺; yt-dlp自行報錯者維持其代碼; 單一檔只收到一部分者不得回成功
//樣本由ffmpeg.exe當場產生, 由只聽127.0.0.1之服務供應; 備妥ffmpeg.exe之後全程離線. 逐段之判定另以真實輸出驗於unit-watchFragments.test.mjs
describe(`missing fragments with the real yt-dlp`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    let fdt = path.resolve('./test/_tmp/dwFragmentTmp')
    let fdTmp = path.join(fdt, 'tmp')
    let fdOut = path.join(fdt, 'out')
    let srv = null
    let undo = []
    let stderrs = {} //各情形之yt-dlp之stderr, 含ffmpeg所印者
    let rs = {} //各情形之結果

    const LISTED = 'fragments are listed by the source'
    const COUNTED = 'fragments are counted from the duration'

    //cases, 鍵為情形, 值為{ url, set: 於服務設定何者失敗(p為以檔名取完整路徑之函數), opt: 另給之選項 }; 各情形之路徑各有前綴, 故可同時進行
    let each404 = (...names) => (p) => names.forEach((name) => srv.fail(p(name), 404))
    let cases = {
        //完整
        hls: { url: '/hls/v.m3u8' },
        hlsRetry: { url: '/hls/v.m3u8', set: (p) => srv.fail(p('/hls/v1.ts'), 404, 3) },
        ff: { url: '/hls/enc.m3u8' },
        ff2: { url: '/hls/encm.m3u8' },
        dashShort: { url: '/dash/num.mpd' },
        dashBothLast: { url: '/dash/full.mpd', set: each404('/dash/full0-4.m4s', '/dash/full1-4.m4s') },
        dashLine: { url: '/dash/line.mpd' },
        twoShort: { url: '/dash/two.mpd' },
        threeMid: { url: '/dash/three.mpd', set: each404('/dash/three.p2.0-3.m4s', '/dash/three.p2.0-4.m4s', '/dash/three.p2.1-4.m4s') },
        linesOk: { url: '/dash/lines.mpd' },
        mixShort: { url: '/dash/mix.mpd' },
        //清單所列而缺
        hlsFirst: { url: '/hls/v.m3u8', set: each404('/hls/v0.ts') },
        hlsMid: { url: '/hls/v.m3u8', set: each404('/hls/v1.ts') },
        hlsLast: { url: '/hls/v.m3u8', set: each404('/hls/v3.ts') },
        hls403: { url: '/hls/v.m3u8', set: (p) => srv.fail(p('/hls/v1.ts'), 403) },
        hlsAudio: { url: '/hls/master.m3u8', set: each404('/hls/a1.ts') },
        hlsAll: { url: '/hls/v.m3u8', set: each404('/hls/v0.ts', '/hls/v1.ts', '/hls/v2.ts', '/hls/v3.ts') },
        ffMid: { url: '/hls/enc.m3u8', set: each404('/hls/v1.ts') },
        ffLast: { url: '/hls/enc.m3u8', set: each404('/hls/v3.ts') },
        ffMid500: { url: '/hls/enc.m3u8', set: (p) => srv.fail(p('/hls/v1.ts'), 500) },
        ffCut: { url: '/hls/enc.m3u8', set: (p) => srv.cut(p('/hls/v1.ts')) },
        ff2Audio: { url: '/hls/encm.m3u8', set: each404('/hls/a1.ts') },
        dashLineLast: { url: '/dash/line.mpd', set: each404('/dash/line0-4.m4s') },
        dashTimeLast: { url: '/dash/time.mpd', set: each404('/dash/time0-15360.m4s') },
        //由片長推算而缺
        dashMid: { url: '/dash/num.mpd', set: each404('/dash/num0-2.m4s') },
        dashLast403: { url: '/dash/num.mpd', set: (p) => srv.fail(p('/dash/num0-4.m4s'), 403) },
        twoMid1: { url: '/dash/two.mpd', set: each404('/dash/two.p1.0-2.m4s') },
        twoLast1: { url: '/dash/two.mpd', set: (p) => srv.fail(p('/dash/two.p1.0-4.m4s'), 403) },
        twoInit2: { url: '/dash/two.mpd', set: each404('/dash/two.p2.0-init.m4s') },
        twoFirst2: { url: '/dash/two.mpd', set: each404('/dash/two.p2.0-1.m4s') },
        linesLast1: { url: '/dash/lines.mpd', set: each404('/dash/lines.p1.0-4.m4s') },
        mixLast2: { url: '/dash/mix.mpd', set: each404('/dash/mix.p2.0-4.m4s') },
        dashAudioAll: { url: '/dash/full.mpd', set: each404('/dash/full1-1.m4s', '/dash/full1-2.m4s', '/dash/full1-3.m4s', '/dash/full1-4.m4s') },
        //yt-dlp自行報錯
        hlsMid500: { url: '/hls/v.m3u8', set: (p) => srv.fail(p('/hls/v1.ts'), 500) },
        mp4Cut: { url: '/mp4.mp4', set: (p) => srv.cut(p('/mp4.mp4')) },
        webmCut: { url: '/webm.webm', set: (p) => srv.cut(p('/webm.webm')) },
        //不判定
        skipHls: { url: '/hls/v.m3u8', set: each404('/hls/v1.ts'), opt: { skipMissingFragments: true } },
        skipFf: { url: '/hls/enc.m3u8', set: each404('/hls/v1.ts'), opt: { skipMissingFragments: true } },
        skipDash: { url: '/dash/num.mpd', set: (p) => srv.fail(p('/dash/num0-4.m4s'), 403), opt: { skipMissingFragments: true } },
    }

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
        undo.push(setupMirror('dwFragment').restore)
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.mkdirSync(fdOut, { recursive: true })
        undo.push(pointTmp(fdTmp))
        undo.push(isolateExternal())
        let spawnBak = cp.spawn
        cp.spawn = (prog, args, ...rest) => {
            let c = spawnBak(prog, args, ...rest)
            let m = /\/~(\w+)\//.exec(args[args.length - 1])
            if (m !== null) {
                stderrs[m[1]] = ''
                c.stderr.on('data', (b) => (stderrs[m[1]] += b))
            }
            return c
        }
        undo.push(() => {
            cp.spawn = spawnBak
        })
        srv = await startMediaServer(fpFfmpeg, path.join(fdt, 'media'))

        //run, 執行1個情形, 記錄落定結果、結果檔之幀數(未寫入者為null)與該情形之請求
        let run = async(k) => {
            let { url, set, opt } = cases[k]
            if (set) {
                set((name) => `/~${k}${name}`)
            }
            let fp = path.join(fdOut, `${k}.mp4`)
            fs.writeFileSync(fp, 'OLD')
            let r = await WDwloadDlp(`${srv.origin}/~${k}${url}`, fp, opt).then((v) => ({ ok: true, v }), (err) => ({ ok: false, err }))
            let frames = fs.statSync(fp).size === 3 ? null : (await framesOf(fpFfmpeg, fp)).frames
            rs[k] = { ...r, frames, requests: srv.requests.filter((p) => p.startsWith(`/~${k}/`)) }
        }
        let ks = Object.keys(cases)
        await Promise.all([1, 2, 3, 4].map(async() => {
            while (ks.length > 0) {
                await run(ks.shift())
            }
        }))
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

    //isStored, 正常完成而結果檔有n幀
    let isStored = (k, n) => {
        let { ok, v, err, frames } = rs[k]
        assert.deepEqual({ ok, v, err, frames }, { ok: true, v: 'ok', err: undefined, frames: n })
    }

    //isRejected, 以代碼code拒絕且fp原有之檔不變; lines為其細節(不計進度列), 未給者不比
    let isRejected = (k, code, lines) => {
        let { ok, err, frames } = rs[k]
        assert.equal(ok, false)
        let ls = String(err).split('\n')
        assert.equal(/^\[(\w+)\] \S/.exec(ls[0])[1], code, err)
        assert.equal(frames, null)
        if (lines) {
            assert.deepEqual(ls.slice(1).filter((l) => !l.startsWith('progress: ')), lines)
        }
    }

    for (let [k, n, title] of [
        ['hls', 20, 'every fragment of HLS is obtained'],
        ['hlsRetry', 20, 'a fragment fails first and is obtained by a retry'],
        ['ff', 20, 'ffmpeg downloads every fragment'],
        ['ff2', 20, 'ffmpeg downloads every fragment of two tracks'],
        ['dashShort', 20, 'the audio is shorter than the duration from which its fragments are counted'],
        ['dashBothLast', 15, 'both tracks end before the duration from which their fragments are counted'],
        ['dashLine', 18, 'every fragment in the SegmentTimeline is obtained'],
        ['twoShort', 40, 'the audio ends early in each of two periods'],
        ['threeMid', 50, 'both tracks end early in the second of three periods only'],
        ['linesOk', 36, 'every fragment in the SegmentTimeline of two periods is obtained'],
        ['mixShort', 38, 'the audio ends early in the first period, and the second period has a SegmentTimeline'],
    ]) {
        it(`should store the file when ${title}`, function() {
            isStored(k, n)
        })
    }

    for (let [k, lines, title] of [
        ['hlsFirst', [`track 1: ${LISTED}, missing 1 (HTTP 404) of 4`], 'the first fragment of HLS is 404'],
        ['hlsMid', [`track 1: ${LISTED}, missing 2 (HTTP 404) of 4`], 'a fragment in the middle of HLS is 404'],
        ['hlsLast', [`track 1: ${LISTED}, missing 4 (HTTP 404) of 4`], 'the last fragment of HLS is 404'],
        ['hls403', [`track 1: ${LISTED}, missing 2 (HTTP 403) of 4`], 'a fragment of HLS is 403'],
        ['hlsAudio', [`track 2: ${LISTED}, missing 2 (HTTP 404) of 3`], 'only the audio of HLS lacks a fragment'],
        ['hlsAll', [`track 1: ${LISTED}, missing 1 (HTTP 404) of 4`], 'every fragment of HLS is 404'],
        ['ffMid', [`track 1: ${LISTED}, missing 1 (HTTP 404)`], 'ffmpeg downloads and a fragment in the middle is 404'],
        ['ffLast', [`track 1: ${LISTED}, missing 3 (HTTP 404)`], 'ffmpeg downloads and the last fragment is 404'],
        ['ffMid500', [`track 1: ${LISTED}, missing 1 (HTTP 500)`], 'ffmpeg downloads and a fragment is 500'],
        ['ffCut', [`track 1: ${LISTED}, one ends before its declared length`], 'ffmpeg downloads and only a part of a fragment arrives'],
        ['ff2Audio', [`track 2: ${LISTED}, missing 1 (HTTP 404)`], 'ffmpeg downloads two tracks and the audio lacks a fragment'],
        ['dashLineLast', [`track 1: ${LISTED}, missing 5 (HTTP 404) of 5`], 'the last fragment in the SegmentTimeline is 404'],
        ['dashTimeLast', [`track 1: ${LISTED}, missing 5 (HTTP 404) of 5`], 'the last fragment in the SegmentTimeline, named by its time, is 404'],
        ['dashMid', [`track 1: ${COUNTED}, missing 3 (HTTP 404) of 5`], 'a fragment in the middle is 404 and the fragments are counted from the duration'],
        ['dashLast403', [`track 1: ${COUNTED}, missing 5 (HTTP 403) of 5`], 'the last fragment is 403 and the fragments are counted from the duration'],
        ['twoMid1', [`track 1 period 1: ${COUNTED}, missing 3 (HTTP 404) of 10`], 'a fragment in the middle of the first period is 404'],
        ['twoLast1', [`track 1 period 1: ${COUNTED}, missing 5 (HTTP 403) of 10`], 'the last fragment of the first period is 403'],
        ['twoInit2', [`track 1 period 2: ${COUNTED}, missing 6 (HTTP 404) of 10`], 'the initialization fragment of the second period is 404'],
        ['twoFirst2', [`track 1 period 2: ${COUNTED}, missing 7 (HTTP 404) of 10`], 'the first media fragment of the second period is 404'],
        ['linesLast1', [`track 1 period 1: ${LISTED}, missing 5 (HTTP 404) of 10`], 'the last fragment of the first period is 404 and both periods have a SegmentTimeline'],
        ['mixLast2', [`track 1 period 2: ${LISTED}, missing 10 (HTTP 404) of 10`], 'the last fragment of the second period is 404 and only that period has a SegmentTimeline'],
        ['dashAudioAll', [`track 2: ${COUNTED}, missing 2 (HTTP 404) of 5`], 'no fragment of the audio exists and the fragments are counted from the duration'],
    ]) {
        it(`should reject [fragmentMissing] and keep fp when ${title}`, function() {
            isRejected(k, 'fragmentMissing', lines)
        })
    }

    for (let [k, code, title] of [
        ['hlsMid500', 'httpError', 'a fragment is 500, on which yt-dlp itself fails'],
        ['mp4Cut', 'dlpFailed', 'only a part of a single mp4 arrives'],
        ['webmCut', 'dlpFailed', 'only a part of a single webm arrives'],
    ]) {
        it(`should reject [${code}] and keep fp when ${title}`, function() {
            isRejected(k, code)
        })
    }

    for (let k of ['skipHls', 'skipFf', 'skipDash']) {
        it(`should store the other fragments when opt.skipMissingFragments is true (${k})`, function() {
            isStored(k, 15)
        })
    }

    it(`should keep the wording of ffmpeg.exe that tells a skipped fragment and a shortened one`, function() {
        //字樣取自所附版本之實跑; 換版而此案轉紅者, 須一併修改src/watchFragments.mjs之樣式
        assert.match(stderrs.skipFf, /\[hls @ \w+\] Opening 'http[^']+v1\.ts' for reading/)
        assert.match(stderrs.skipFf, /\[http @ \w+\] HTTP error 404 Not Found/)
        assert.match(stderrs.skipFf, /\[hls @ \w+\] Segment 1 of playlist 0 failed too many times, skipping/)
        assert.match(stderrs.ffCut, /\[http @ \w+\] Stream ends prematurely at \d+, should be \d+/)
        for (let k of ['ff', 'ff2']) {
            assert.equal(/failed too many times|ends prematurely/.test(stderrs[k]), false)
        }
    })

    it(`should not take long to end: a fragment behind the missing one is not downloaded, and the connection to it is closed`, async function() {
        //缺片段之後一段停住不回應: 未終止者會一直等到yt-dlp與ffmpeg自己逾時, 其後之片段亦會被下載
        for (let [k, url] of [['holdHls', '/hls/v.m3u8'], ['holdFf', '/hls/enc.m3u8']]) {
            let fp = path.join(fdOut, `${k}.mp4`)
            fs.writeFileSync(fp, 'OLD')
            srv.fail(`/~${k}/hls/v1.ts`, 404)
            srv.hold(`/~${k}/hls/v2.ts`)
            let err = await WDwloadDlp(`${srv.origin}/~${k}${url}`, fp).then(() => '', (err) => err)
            assert.match(err, /^\[fragmentMissing\] /)
            assert.equal(srv.requests.filter((p) => p === `/~${k}/hls/v2.ts`).length <= 1, true)
            assert.equal(srv.requests.includes(`/~${k}/hls/v3.ts`), false)
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
        }
    })

    it(`should leave neither a work folder nor what yt-dlp unpacks, whether yt-dlp was ended or not`, function() {
        assert.deepEqual(listWork(fdTmp), [])
        assert.deepEqual(fs.readdirSync(fdTmp).filter((v) => v !== 'w-dwload-dlp'), [])
    })

})
