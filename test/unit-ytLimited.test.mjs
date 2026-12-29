import fs from 'fs'
import assert from 'assert/strict'
import parseDlpError from '../src/parseDlpError.mjs'
import { isLimited, isLimitedRaw } from './tools/ytLimited.mjs'


//規格(sgud/rule/rulebook.md R6): 真實網路案遇YouTube之限制(HTTP 429與要求確認不是機器人)時標pending; 其他錯誤照常失敗, 不得被吞成pending
describe(`limits of YouTube in the real network tests`, function() {

    let bot = (q) => `ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm you${q}re not a bot. Use --cookies-from-browser or --cookies for the authentication.`
    let e429 = `ERROR: Unable to download video subtitles for 'zh-Hant': HTTP Error 429: Too Many Requests`

    it(`should treat [httpError] with HTTP Error 429 and [botCheck] as a limit, as parseDlpError classifies them`, function() {
        for (let raw of [e429, bot(`'`), bot('\u2019')]) {
            assert.equal(isLimited(parseDlpError(`${raw}\n`)), true, raw)
            assert.equal(isLimitedRaw(raw), true, raw)
        }
    })

    it(`should treat nothing else as a limit`, function() {
        for (let err of [
            '[http403] source refused access (403)\nERROR: HTTP Error 429',
            '[httpError] source responded with an http error\nERROR: HTTP Error 500: Internal Server Error',
            '[dlpFailed] yt-dlp failed\nERROR: HTTP Error 429',
            `[dlpFailed] yt-dlp failed\n${bot(`'`)}`,
            '[execFailed] 429',
            '[remuxFailed] x',
            new Error('[httpError] HTTP Error 429'),
            new Error('[botCheck] x'),
            undefined,
        ]) {
            assert.equal(isLimited(err), false, String(err))
        }
        for (let raw of ['ERROR: HTTP Error 500: Internal Server Error', 'ERROR: [youtube] a: Sign in to confirm your age', '', undefined]) {
            assert.equal(isLimitedRaw(raw), false, String(raw))
        }
    })

    it(`should be used by every test file that connects to YouTube`, function() {
        //接線: 逐檔確認, 新增之真實網路測試檔若未採用即現形
        let fns = fs.readdirSync('test').filter((v) => /^dw_.*\.test\.mjs$/.test(v) && fs.readFileSync(`test/${v}`, 'utf8').includes('www.youtube.com/watch'))
        assert.deepEqual(fns, ['dw_mp4.test.mjs', 'dw_subtitle.test.mjs'])
        for (let v of fns) {
            let c = fs.readFileSync(`test/${v}`, 'utf8')
            assert.equal(c.includes(`from './tools/ytLimited.mjs'`), true, v)
            assert.equal(/if \(isLimited\(err\)\) \{\s+(this|ctx)\.skip\(\)/.test(c), true, v)
        }
    })

})
