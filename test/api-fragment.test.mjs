import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { createFakeRun } from './tools/fakeRun.mjs'
import { pointTmp, listWork } from './tools/tmpEnv.mjs'


//規格(sgud/rule/rulebook_download.md R14): WDwloadDlp依yt-dlp與ffmpeg之輸出判定來源是否缺片段之接線, 即兩串流之列與片段資訊檔確實交到判定處, 結果確實改變回傳與結果檔
//以假yt-dlp重播真yt-dlp與ffmpeg於各情形之輸出(test/tools/dlpFragmentSamples.json, 網址為示意值), 不連外網; 以真程式對本機伺服器者見dw_fragment.test.mjs, 判定本身見unit-watchFragments.test.mjs
describe(`missing fragments told by the output of yt-dlp`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    let S = JSON.parse(fs.readFileSync('test/tools/dlpFragmentSamples.json', 'utf8'))
    let fr = createFakeRun('apiFragment')
    let { fdt, spawnCalls } = fr
    let fdTmp = path.join(fdt, 'tmp')
    let fdOut = path.join(fdt, 'out')
    let url = 'https://example.invalid/v'
    let back = null
    let nOut = 0

    before(fr.install)
    before(async function() {
        fr.setEnv({ W_BIN_CACHE: path.join(fdt, 'cache'), W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
        back = pointTmp(fdTmp)
        fs.mkdirSync(fdOut, { recursive: true })
        await WDwloadDlp.ensureBins()
    })
    after(function() {
        back()
    })
    after(fr.uninstall)
    beforeEach(fr.reset)
    afterEach(function() {
        delete process.env.FAKE_DLP_SCRIPT
        assert.deepEqual(fr.netCalls, [])
        assert.deepEqual(fr.outCalls, [])
        assert.deepEqual(listWork(fdTmp), [])
    })

    //play, 以假yt-dlp重播sc({ out, err, code, print })並下載, 回傳{ res: 'ok'或代碼, lines: 次行起, isNew: 結果檔是否已為本次之內容 }
    let play = async(sc, opt) => {
        nOut += 1
        let fpSc = path.join(fdt, `s${nOut}.json`)
        fs.writeFileSync(fpSc, JSON.stringify(sc))
        process.env.FAKE_DLP_SCRIPT = fpSc
        let fp = path.join(fdOut, `o${nOut}.mp4`)
        fs.writeFileSync(fp, 'OLD')
        let r = await WDwloadDlp(url, fp, opt).catch((err) => err)
        let [head, ...lines] = r.split('\n')
        let m = /^\[(\w+)\] /.exec(head)
        return { res: m === null ? head : m[1], lines, isNew: fs.readFileSync(fp, 'utf8') === `FAKE-MP4 ${url}` }
    }
    let scOf = (k) => ({ out: S[k].out, err: S[k].err, code: S[k].code, print: S[k].info === null ? undefined : `${JSON.stringify(S[k].info)}\n` })

    const OK = { res: 'ok', lines: [], isNew: true }
    let lacks = (...lines) => ({ res: 'fragmentMissing', lines, isNew: false })
    const LISTED = 'fragments are listed by the source'
    const COUNTED = 'fragments are counted from the duration'

    for (let k of ['hlsOk', 'hlsRetryOk', 'dashFull', 'dashShortAudio', 'dashBothLast404', 'dashEvenLast404', 'dashTwoOk', 'dashThreeLast404', 'dashMixOk', 'ffOk', 'ff2Ok']) {
        it(`should store the file for ${k}`, async function() {
            assert.deepEqual(await play(scOf(k)), OK)
        })
    }

    for (let [k, line] of [
        ['hlsMid404', `track 1: ${LISTED}, missing 2 (HTTP 404) of 4`],
        ['hlsAudio404', `track 2: ${LISTED}, missing 2 (HTTP 404) of 3`],
        ['dashMid404', `track 1: ${COUNTED}, missing 3 (HTTP 404) of 5`],
        ['dashLast403', `track 1: ${COUNTED}, missing 5 (HTTP 403) of 5`],
        ['dashLineLast404', `track 1: ${LISTED}, missing 5 (HTTP 404) of 5`], //片段資訊取自影音分軌者之各軌
        ['dashTimeLast404', `track 1: ${LISTED}, missing 5 (HTTP 404) of 5`], //片段資訊取自單一格式
        ['dashTwoMid404', `track 1 period 1: ${COUNTED}, missing 3 (HTTP 404) of 10`],
        ['dashTwoFirst404', `track 1 period 2: ${COUNTED}, missing 7 (HTTP 404) of 10`],
        ['dashMixLast404', `track 1 period 2: ${LISTED}, missing 10 (HTTP 404) of 10`],
        ['ffMid404', `track 1: ${LISTED}, missing 1 (HTTP 404)`], //只見於stderr
        ['ffMidCut', `track 1: ${LISTED}, one ends before its declared length`],
    ]) {
        it(`should reject and keep fp for ${k}, and store the rest when opt.skipMissingFragments is true`, async function() {
            let r = await play(scOf(k))
            assert.deepEqual({ ...r, lines: r.lines.filter((l) => !l.startsWith('progress: ')) }, lacks(line))
            assert.deepEqual(await play(scOf(k), { skipMissingFragments: true }), OK)
        })
    }

    it(`should keep the code of yt-dlp when yt-dlp itself fails on a fragment`, async function() {
        for (let k of ['hlsMid500', 'hlsMidCut', 'dashMid500']) {
            let r = await play(scOf(k))
            assert.equal(r.isNew, false)
            assert.equal(r.res, k === 'hlsMidCut' ? 'dlpFailed' : 'httpError')
        }
    })

    it(`should tell the same wherever the output is cut, and with the line breaks that ffmpeg uses for its progress`, async function() {
        for (let chunk of [1, 7, 64]) {
            for (let k of ['hlsMid404', 'ffMid404', 'ffOk']) {
                fr.chunk = chunk
                let sc = scOf(k)
                sc.err = sc.err.replaceAll('\n', '\r') //進度列與其後之訊息以\r相隔
                let r = await play(sc)
                assert.equal(r.res, k === 'ffOk' ? 'ok' : 'fragmentMissing', `${k} ${chunk}`)
            }
        }
    })

    it(`should tell also by the last line, which has no line break, of both stdout and stderr`, async function() {
        let out = S.hlsMid404.out
        let i = out.indexOf('Skipping fragment 2 ...')
        assert.equal(i > 0, true)
        assert.equal((await play({ out: out.slice(0, i + 'Skipping fragment 2 ...'.length), err: '', code: 0 })).res, 'fragmentMissing')
        let err = S.ffMid404.err
        let end = 'failed too many times, skipping'
        i = err.indexOf(end)
        assert.equal(i > 0, true)
        assert.equal((await play({ out: S.ffMid404.out, err: err.slice(0, i + end.length), code: 0 })).res, 'fragmentMissing')
    })

    it(`should tell also what is certain only when the download has ended: a fragment before the last one is missing, and no progress comes after it`, async function() {
        let out = S.dashEvenLast404.out.replaceAll('fragment 5 ', 'fragment 4 ').replace(/^.*\(frag 4\/5\).*\n/m, '')
        assert.equal(out.includes('Skipping fragment 4 ...'), true)
        let r = await play({ ...scOf('dashEvenLast404'), out })
        assert.deepEqual({ ...r, lines: r.lines.filter((l) => !l.startsWith('progress: ')) }, lacks(`track 1: ${COUNTED}, missing 4 (HTTP 404) of 5`))
    })

    describe(`the list of fragments written by yt-dlp`, function() {

        //dashLineLast404: 影軌為不等長之SegmentTimeline, 末段404; 取得其片段資訊者為清單所列而不完整, 取不到者視為推算而該軌到此為止
        let isListed = async(print) => {
            let { res } = await play({ ...scOf('dashLineLast404'), print })
            assert.equal(res === 'ok' || res === 'fragmentMissing', true, res)
            return res === 'fragmentMissing'
        }
        let info = JSON.stringify(S.dashLineLast404.info)

        it(`should be asked for with a template and a name that is not taken as the result`, async function() {
            await play(scOf('dashFull'))
            let { args } = spawnCalls[0]
            let i = args.indexOf('--print-to-file')
            assert.deepEqual(args.slice(i, i + 3), ['--print-to-file', 'before_dl:[%(.{format_id,fragments})j,%(requested_formats.:.{format_id,fragments}|)j]', 'fragments.json'])
            assert.equal(i < args.indexOf('--'), true)
        })

        it(`should be read from its last line, since yt-dlp appends one for each video`, async function() {
            assert.equal(await isListed(`${info}\n`), true)
            assert.equal(await isListed(info), true)
            assert.equal(await isListed(`${JSON.stringify(S.dashFull.info)}\n${info}\n`), true)
            assert.equal(await isListed(`${info}\n${JSON.stringify(S.dashFull.info)}\n`), false)
        })

        it(`should be matched to the track by the name of its file`, async function() {
            //缺者為影軌, 兩軌只有其一為清單所列: 皆依影軌之片段, 與兩軌之先後無關
            let [all, [video, audio]] = S.dashLineLast404.info
            let even = S.dashFull.info[1][1].fragments //等長且連號, 視為推算
            for (let [v, a, listed] of [[video.fragments, even, true], [even, audio.fragments, false]]) {
                let tracks = [{ ...video, fragments: v }, { ...audio, fragments: a }]
                assert.equal(await isListed(JSON.stringify([all, tracks])), listed)
                assert.equal(await isListed(JSON.stringify([all, [...tracks].reverse()])), listed)
            }
        })

        it(`should be taken as unknown when it is missing or can not be parsed`, async function() {
            for (let print of [undefined, '', '\n', '{', 'null', '[]', '[{}]', '[null,null]', '[{},[null]]', '[{},"x"]']) {
                assert.equal(await isListed(print), false, String(print))
            }
        })

    })

})
