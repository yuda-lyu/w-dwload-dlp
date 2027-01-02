import fs from 'fs'
import os from 'os'
import path from 'path'
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import fsCopyFile from 'wsemi/src/fsCopyFile.mjs'
import fsCopyFileSafe from 'wsemi/src/fsCopyFileSafe.mjs'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { createFakeRun } from './tools/fakeRun.mjs'


//規格(sgud/rule/rulebook.md R7、R4規則7): WDwloadDlp(url, fp, opt)之輸入檢測與reject字串
//url、fp於取得執行檔與下載之前檢測; opt只讀自有屬性且每鍵只讀1次, 非預期者視為未給; reject字串首行為`[代碼] …`, 除yt-dlp執行失敗者外次行只含固定詞彙與錯誤碼
//以假yt-dlp(test/tools/fakeDlp.mjs)真的起子行程, 不連外網; 以環境變數TEMP/TMP把os.tmpdir()導到test/_tmp, 不碰使用者之暫存夾
describe(`inputs and rejections of WDwloadDlp`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    let fr = createFakeRun('mainInputs')
    let { fdt, spawnCalls, ffCalls, netCalls, outCalls, setEnv } = fr
    let fdTmp = path.join(fdt, 'tmp')
    let fdRoot = path.join(fdTmp, 'w-dwload-dlp')
    let fdOut = path.join(fdt, 'out')
    let fdCacheNone = path.join(fdt, 'cache-none') //輸入檢測各案專用之快取夾, 取得yt-dlp.exe者即會建立它
    let tmpBak = {}
    let urlOk = 'https://example.invalid/v'
    let nOut = 0
    let newFp = () => {
        nOut += 1
        return path.join(fdOut, `o${nOut}.mp4`)
    }

    //rejectOf, 取reject之值, 未reject或非字串即失敗
    let rejectOf = async(p) => {
        let r = await p.then(() => ({ ok: true }), (err) => ({ ok: false, err }))
        assert.equal(r.ok, false, 'should reject')
        assert.equal(typeof r.err, 'string', 'reject value should be a string')
        return r.err
    }

    //assertNothingStarted, 未取執行檔(yt-dlp.exe之快取夾未被建立, 未取ffmpeg.exe)、未起行程、未建工作夾
    let assertNothingStarted = (msg) => {
        assert.equal(fs.existsSync(fdCacheNone), false, msg)
        assert.deepEqual(ffCalls, [], msg)
        assert.deepEqual(spawnCalls, [], msg)
        assert.equal(fs.existsSync(fdRoot), false, msg)
    }

    before(fr.install)
    before(function() {
        setEnv({ W_BIN_CACHE: path.join(fdt, 'cache'), W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
        for (let k of ['TEMP', 'TMP']) {
            tmpBak[k] = process.env[k]
            process.env[k] = fdTmp
        }
        fs.mkdirSync(fdTmp, { recursive: true })
        assert.equal(path.resolve(os.tmpdir()).toLowerCase(), path.resolve(fdTmp).toLowerCase()) //os.tmpdir()確實已導向測試夾
    })
    after(function() {
        for (let k of ['TEMP', 'TMP']) {
            if (tmpBak[k] === undefined) {
                delete process.env[k]
            }
            else {
                process.env[k] = tmpBak[k]
            }
        }
    })
    after(fr.uninstall)
    beforeEach(fr.reset)
    beforeEach(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.rmSync(fdOut, { recursive: true, force: true })
        fs.mkdirSync(fdOut, { recursive: true })
        getOptReader.resetWarned() //警告狀態為行程層級, 每案重設
    })
    afterEach(function() {
        assert.deepEqual(netCalls, []) //全部案例皆未連網
        assert.deepEqual(outCalls, []) //全部案例皆未把輸出檔寫到測試夾之外
    })

    it(`should have a guard that stops the test from copying a file out of the test folder`, function() {
        //夾具之自驗: 相對路徑(即套件根)之複製被攔下並記錄, 不產生檔案; 測試夾內之複製照常. 未設此守門時, fp檢測一旦失效, 下方無效fp各案會把輸出檔寫到套件根
        let fpSrc = path.join(fdOut, 'guard-src.mp4')
        fs.writeFileSync(fpSrc, 'x')
        let r = fsCopyFile(fpSrc, 'guard-out.mp4')
        assert.notEqual(r.error, undefined)
        assert.equal(fs.existsSync('guard-out.mp4'), false)
        assert.deepEqual(outCalls, ['guard-out.mp4'])
        outCalls.length = 0
        //WDwloadDlp所用之fsCopyFileSafe(先寫fp同夾之暫存檔)同樣被攔下
        assert.notEqual(fsCopyFileSafe(fpSrc, 'guard-out.mp4').error, undefined)
        assert.equal(fs.existsSync('guard-out.mp4'), false)
        assert.equal(outCalls.length >= 1, true)
        assert.equal(outCalls.every((v) => path.dirname(path.resolve(v)) === process.cwd()), true, outCalls.join())
        outCalls.length = 0
        assert.equal(fsCopyFile(fpSrc, path.join(fdOut, 'guard-in.mp4')).error, undefined)
        assert.equal(fsCopyFileSafe(fpSrc, path.join(fdOut, 'guard-in2.mp4')).error, undefined)
        assert.deepEqual(outCalls, [])
    })

    describe(`url and fp`, function() {

        beforeEach(function() {
            fs.rmSync(fdCacheNone, { recursive: true, force: true })
            setEnv({ W_BIN_CACHE: fdCacheNone, W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
        })
        after(function() {
            setEnv({ W_BIN_CACHE: path.join(fdt, 'cache'), W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
        })

        it(`should prepare the executables, start yt-dlp and use a work folder for valid inputs, so that the next cases can tell that nothing was started`, async function() {
            //對照: assertNothingStarted所看之各項, 於輸入有效時確實會發生
            assert.equal(await WDwloadDlp(urlOk, newFp()), 'ok')
            assert.equal(fs.existsSync(fdCacheNone), true)
            assert.equal(ffCalls.length, 1)
            assert.equal(spawnCalls.length, 1)
            assert.equal(fs.existsSync(fdRoot), true)
        })

        it(`should reject [invalidUrl] for a non-string or blank url, like dwloadSubtitle does, before preparing anything`, async function() {
            //規格: url為非空白之原始字串(S1), 兩入口之收拒相同
            //eslint-disable-next-line no-new-wrappers
            for (let url of [undefined, null, '', ' ', '\t\n', '\u3000', 0, 123, true, {}, [], () => {}, new String(urlOk)]) {
                let err1 = await rejectOf(WDwloadDlp(url, newFp()))
                let err2 = await rejectOf(WDwloadDlp.dwloadSubtitle(url))
                assert.equal(err1, '[invalidUrl] url is not an effective string')
                assert.equal(err2, err1)
                assertNothingStarted(typeof url)
            }
        })

        it(`should reject [invalidFp] for an fp that can not be a file to write, before preparing anything, without echoing it`, async function() {
            //規格: fp須為可寫入之檔案路徑, 無效者於下載之前即拒, 訊息不含傳入之值(V20)
            let cs = [
                [undefined, 'must be a non-empty string'],
                [null, 'must be a non-empty string'],
                ['', 'must be a non-empty string'],
                [123, 'must be a non-empty string'],
                [{}, 'must be a non-empty string'],
                [['a.mp4'], 'must be a non-empty string'],
                ['   ', 'must be a non-blank string'],
                ['\u3000', 'must be a non-blank string'],
                ['a\u0000b.mp4', 'must not contain a NUL character'],
                [`${fdOut}/sub/`, 'must be a file path'],
                [`${fdOut}\\sub\\`, 'must be a file path'],
                ['.', 'must be a file path'],
                [`${fdOut}\\..`, 'must be a file path'],
                ['C:\\', 'must be a file path'],
                ['nul.mp4', 'must be a file path'],
                [path.join(fdOut, 'a?.mp4'), 'must be a file path'],
                [path.join(fdOut, 'a.mp4.'), 'must be a file path'],
                //中段之資料夾名: Windows保留名、結尾之點或空白(複製時必被拒), 不等下載完才失敗
                [path.join(fdOut, 'nul', 'a.mp4'), 'must not contain a name that is reserved on Windows or ends with a dot or space'],
                [path.join(fdOut, 'sub', 'COM1', 'a.mp4'), 'must not contain a name that is reserved on Windows or ends with a dot or space'],
                [path.join(fdOut, 'a.', 'b.mp4'), 'must not contain a name that is reserved on Windows or ends with a dot or space'],
                [path.join(fdOut, 'a ', 'b.mp4'), 'must not contain a name that is reserved on Windows or ends with a dot or space'],
            ]
            for (let [fp, desc] of cs) {
                let err = await rejectOf(WDwloadDlp(urlOk, fp))
                assert.equal(err, `[invalidFp] invalid fp: ${desc}`)
                assertNothingStarted(String(fp))
            }
        })

        it(`should accept names that only look like the refused ones, and create the missing folders`, async function() {
            //規格: 正常之路徑不受影響: 保留名只是開頭相同者、點在開頭或中間者、含空白與中文者、相對路徑
            let cs = [
                path.join('nulx', 'con-1.mp4'),
                path.join('COM10', 'a.mp4'),
                path.join('.hidden', 'a.b', 'c.d.mp4'),
                path.join('中文 夾', '影片 1.mp4'),
            ].map((v) => path.join(fdOut, v))
            cs.push(path.relative(process.cwd(), path.join(fdOut, 'rel', 'a.mp4')), `${fdOut}/x/../y/a.mp4`)
            for (let fp of cs) {
                assert.equal(await WDwloadDlp(urlOk, fp), 'ok', fp)
                assert.equal(fs.readFileSync(fp, 'utf8'), `FAKE-MP4 ${urlOk}`)
            }
            assert.equal(fs.existsSync(path.join(fdOut, 'x')), false)
        })

        it(`should not read opt nor warn when url or fp is invalid, in both entries`, async function() {
            //規格: V17: 檢測先於副作用, 無效之呼叫不留副作用(警告每行程只1次, 不得被無效之呼叫用掉)
            let seq = []
            let opt = {}
            for (let k of ['funProg', 'maxRes', 'langs', 'debug', 'funLog']) {
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get() {
                        seq.push(k)
                        return k === 'funLog' ? () => seq.push('warned') : (k === 'debug' ? true : 5)
                    },
                })
            }
            assert.equal(await rejectOf(WDwloadDlp('', newFp(), opt)), '[invalidUrl] url is not an effective string')
            assert.equal(await rejectOf(WDwloadDlp(urlOk, '', opt)), '[invalidFp] invalid fp: must be a non-empty string')
            assert.equal(await rejectOf(WDwloadDlp.dwloadSubtitle('', opt)), '[invalidUrl] url is not an effective string')
            assert.deepEqual(seq, [])
            assert.equal(await WDwloadDlp(urlOk, newFp(), opt), 'ok') //對照: 有效之呼叫會讀取並警告
            assert.deepEqual(seq, ['funProg', 'maxRes', 'debug', 'funLog', 'warned'])
        })

        it(`should check the operating system, then url, then fp`, async function() {
            //規格: 檢測順序固定, 同時無效時回最先者
            assert.equal(await rejectOf(WDwloadDlp('', '')), '[invalidUrl] url is not an effective string')
            let bak = Object.getOwnPropertyDescriptor(process, 'platform')
            Object.defineProperty(process, 'platform', { ...bak, value: 'linux' })
            try {
                assert.equal(await rejectOf(WDwloadDlp('', '')), '[osNotSupported] operating system is not windows')
            }
            finally {
                Object.defineProperty(process, 'platform', bak)
            }
        })

    })

    describe(`opt.funProg, opt.debug and opt.funLog`, function() {

        let calls = []
        let f = (...args) => {
            calls.push(args)
        }
        beforeEach(function() {
            calls = []
        })

        for (let c of [
            { title: 'a plain object', mk: () => ({ funProg: f }) },
            { title: 'an object without a prototype', mk: () => Object.assign(Object.create(null), { funProg: f }) },
        ]) {
            it(`should report the progress and end with 100 when funProg is a property of ${c.title}`, async function() {
                //規格: funProg(prog, nn, na), 進度遞增, 完成時以(100, na, na)結尾
                assert.equal(await WDwloadDlp(urlOk, newFp(), c.mk()), 'ok')
                assert.equal(calls.length >= 2, true, JSON.stringify(calls))
                assert.equal(calls[0][0] > 0 && calls[0][0] < 100, true, JSON.stringify(calls))
                assert.deepEqual(calls[calls.length - 1], [100, 100, 100])
            })
        }

        class Opt {

            constructor() {
                this.funProg = f
            }

        }
        let mkThrowing = () => Object.defineProperty({}, 'funProg', {
            enumerable: true,
            get() {
                throw new Error('unreadable funProg')
            },
        })
        let mkRevoked = () => {
            let p = Proxy.revocable({ funProg: f }, {})
            p.revoke()
            return p.proxy
        }
        for (let c of [
            { title: 'opt is undefined', mk: () => undefined },
            { title: 'opt is null', mk: () => null },
            { title: 'opt is a number', mk: () => 123 },
            { title: 'opt is a string', mk: () => 'abc' },
            { title: 'funProg is undefined', mk: () => ({ funProg: undefined }) },
            { title: 'funProg is null', mk: () => ({ funProg: null }) },
            { title: 'funProg is a number', mk: () => ({ funProg: 5 }) },
            { title: 'funProg is an object', mk: () => ({ funProg: {} }) },
            { title: 'funProg is inherited', mk: () => Object.create({ funProg: f }) },
            { title: 'opt is an instance of a class', mk: () => new Opt() },
            { title: 'opt is a function with a property', mk: () => Object.assign(() => {}, { funProg: f }) },
            { title: 'opt is an array with a property', mk: () => Object.assign([], { funProg: f }) },
            { title: 'reading funProg throws', mk: mkThrowing },
            { title: 'opt is a revoked proxy', mk: mkRevoked },
        ]) {
            it(`should download without progress when ${c.title}`, async function() {
                //規格: V4、V11、K3: 只讀一般物件之自有屬性, 非預期或讀取拋錯者視為未給, 不報錯, 未開debug時不警告; 未給者沒有可失敗之回呼, 故亦不印R9規則1之訊息
                let warnBak = console.warn
                let logBak = console.log
                let warns = []
                let logs = []
                console.warn = (...args) => warns.push(args)
                console.log = (...args) => logs.push(args)
                try {
                    let fp = newFp()
                    assert.equal(await WDwloadDlp(urlOk, fp, c.mk()), 'ok')
                    assert.equal(fs.readFileSync(fp, 'utf8'), `FAKE-MP4 ${urlOk}`)
                }
                finally {
                    console.warn = warnBak
                    console.log = logBak
                }
                assert.deepEqual(calls, [])
                assert.deepEqual(warns, [])
                assert.deepEqual(logs, [])
            })
        }

        it(`should warn once per process, with a fixed message, through funLog when debug is true and funProg is unexpected`, async function() {
            //規格: K3、K9: debug恰為true才警告, 訊息只含固定詞彙, 每行程一次
            let logs = []
            let funLog = (msg, info) => logs.push([msg, info])
            await WDwloadDlp(urlOk, newFp(), { funProg: 987654, debug: 1, funLog })
            await WDwloadDlp(urlOk, newFp(), { funProg: f, debug: true, funLog })
            await WDwloadDlp(urlOk, newFp(), { debug: true, funLog })
            assert.deepEqual(logs, [])
            await WDwloadDlp(urlOk, newFp(), { funProg: 987654, debug: true, funLog })
            await WDwloadDlp(urlOk, newFp(), { funProg: 987654, debug: true, funLog })
            assert.deepEqual(logs, [[
                '[w-dwload-dlp WDwloadDlp] invalid opt.funProg: must be a function, using default none',
                { fn: 'w-dwload-dlp WDwloadDlp', reason: 'invalid', key: 'funProg' },
            ]])
        })

        it(`should warn through console.warn when debug is true without funLog`, async function() {
            //規格: K3: 未給funLog時出口為console.warn
            let warnBak = console.warn
            let warns = []
            console.warn = (...args) => warns.push(args)
            try {
                await WDwloadDlp(urlOk, newFp(), { funProg: 'x', debug: true })
            }
            finally {
                console.warn = warnBak
            }
            assert.deepEqual(warns, [['[w-dwload-dlp WDwloadDlp] invalid opt.funProg: must be a function, using default none']])
        })

        it(`should read each key of opt only once, funProg first`, async function() {
            //規格: V11: 每個鍵只讀一次(快照), 業務鍵先於debug與funLog
            let seq = []
            let opt = {}
            let vals = { funProg: f, maxRes: 720, skipMissingFragments: true, debug: true, funLog: () => {} }
            for (let k of ['funLog', 'debug', 'skipMissingFragments', 'maxRes', 'funProg']) {
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get() {
                        seq.push(k)
                        return vals[k]
                    },
                })
            }
            assert.equal(await WDwloadDlp(urlOk, newFp(), opt), 'ok')
            assert.deepEqual(seq, ['funProg', 'maxRes', 'skipMissingFragments', 'debug', 'funLog'])
            assert.equal(calls.length >= 2, true)
        })

    })

    describe(`opt.maxRes`, function() {

        //sortOf, 本次執行yt-dlp之-S(須在--之前), 未給者為null
        let sortOf = () => {
            let a = fr.spawnCalls[fr.spawnCalls.length - 1].args
            let i = a.indexOf('-S')
            assert.equal(i < a.indexOf('--'), true)
            return i < 0 ? null : a[i + 1]
        }

        it(`should limit the resolution only when maxRes is a positive integer, and treat the rest as not given without a warning`, async function() {
            //規格: R12規則1、V4、K3
            let warnBak = console.warn
            let warns = []
            console.warn = (...args) => warns.push(args)
            try {
                for (let [v, sort] of [
                    [720, 'res:720'], [1, 'res:1'], ['720', 'res:720'],
                    [undefined, null], [null, null], [0, null], [-720, null], [720.5, null], [NaN, null], [Infinity, null], ['Infinity', null], [2 ** 53, null], ['', null], ['720p', null], [true, null], [[720], null], [{}, null],
                ]) {
                    assert.equal(await WDwloadDlp(urlOk, newFp(), { maxRes: v }), 'ok')
                    assert.equal(sortOf(), sort, String(v))
                }
            }
            finally {
                console.warn = warnBak
            }
            assert.deepEqual(warns, [])
        })

        it(`should warn once with a fixed message when debug is true and maxRes is unexpected`, async function() {
            //規格: K3、K9
            let logs = []
            let funLog = (msg, info) => logs.push([msg, info])
            await WDwloadDlp(urlOk, newFp(), { maxRes: 720, debug: true, funLog })
            assert.deepEqual(logs, [])
            await WDwloadDlp(urlOk, newFp(), { maxRes: '987p', debug: true, funLog })
            await WDwloadDlp(urlOk, newFp(), { maxRes: '987p', debug: true, funLog })
            assert.deepEqual(logs, [[
                '[w-dwload-dlp WDwloadDlp] invalid opt.maxRes: must be a positive integer, using default none',
                { fn: 'w-dwload-dlp WDwloadDlp', reason: 'invalid', key: 'maxRes' },
            ]])
        })

    })

    describe(`opt.skipMissingFragments`, function() {

        //以假yt-dlp輸出其略過1段而正常結束時之各列(HLS, 片段為清單所列)
        let out = [
            '[hlsnative] Total fragments: 4',
            '[download] Destination: dl.mp4',
            '[download]  25.0% of ~   1.00MiB at    1.00MiB/s ETA 00:01 (frag 1/4)',
            '[download] Got error: HTTP Error 404: Not Found. Retrying fragment 2 (10/10)...',
            '[download] fragment not found; Skipping fragment 2 ...',
            '[download]  50.0% of ~   1.00MiB at    1.00MiB/s ETA 00:01 (frag 2/4)',
            '[download] 100% of    1.00MiB in 00:00:01 at 1.00MiB/s',
            '',
        ].join('\n')
        beforeEach(function() {
            let fp = path.join(fdt, 'skip.json')
            fs.writeFileSync(fp, JSON.stringify({ out, err: '', code: 0 }))
            process.env.FAKE_DLP_SCRIPT = fp
        })
        afterEach(function() {
            delete process.env.FAKE_DLP_SCRIPT
        })
        let isAsked = () => spawnCalls[spawnCalls.length - 1].args.includes('--print-to-file')

        it(`should store the rest and resolve only when it is true, and ask yt-dlp for the list of fragments only when it is not`, async function() {
            //規格: R14規則1、6
            let fp = newFp()
            assert.equal(await WDwloadDlp(urlOk, fp, { skipMissingFragments: true }), 'ok')
            assert.equal(fs.readFileSync(fp, 'utf8'), `FAKE-MP4 ${urlOk}`)
            assert.equal(isAsked(), false)

            fs.writeFileSync(fp, 'OLD')
            for (let opt of [{ skipMissingFragments: false }, {}, undefined, Object.create({ skipMissingFragments: true })]) {
                let err = await rejectOf(WDwloadDlp(urlOk, fp, opt))
                let ls = err.split('\n')
                assert.match(ls[0], /^\[fragmentMissing\] /)
                assert.deepEqual(ls.slice(1), ['progress: 1/4 fragments downloaded before failure', 'track 1: fragments are listed by the source, missing 2 (HTTP 404) of 4'])
                assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
                assert.equal(isAsked(), true)
            }
        })

        it(`should keep the other options working when it is true`, async function() {
            //規格: R14規則6、R12
            let calls = []
            assert.equal(await WDwloadDlp(urlOk, newFp(), { skipMissingFragments: true, maxRes: 720, funProg: (...v) => calls.push(v) }), 'ok')
            let { args } = spawnCalls[spawnCalls.length - 1]
            assert.equal(args[args.indexOf('-S') + 1], 'res:720')
            assert.deepEqual(calls[0], [24.75, 1, 4]) //完成前之進度以99為上限
            assert.deepEqual(calls[calls.length - 1], [100, 4, 4])
        })

        it(`should treat a value that is not a boolean, or can not be read, as not given without a warning`, async function() {
            //規格: V4、V11、K3
            let warnBak = console.warn
            let warns = []
            console.warn = (...args) => warns.push(args)
            try {
                let bads = [undefined, null, 1, 0, 'true', 'false', '', [true], {}, NaN].map((skipMissingFragments) => ({ skipMissingFragments }))
                bads.push(Object.defineProperty({}, 'skipMissingFragments', {
                    enumerable: true,
                    get() {
                        throw new Error('unreadable')
                    },
                }))
                for (let opt of bads) {
                    assert.match(await rejectOf(WDwloadDlp(urlOk, newFp(), opt)), /^\[fragmentMissing\] /)
                }
            }
            finally {
                console.warn = warnBak
            }
            assert.deepEqual(warns, [])
        })

        it(`should warn once with a fixed message when debug is true and it is unexpected`, async function() {
            //規格: K3、K9
            let logs = []
            let funLog = (msg, info) => logs.push([msg, info])
            await WDwloadDlp(urlOk, newFp(), { skipMissingFragments: true, debug: true, funLog })
            assert.deepEqual(logs, [])
            await rejectOf(WDwloadDlp(urlOk, newFp(), { skipMissingFragments: 'true', debug: true, funLog }))
            await rejectOf(WDwloadDlp(urlOk, newFp(), { skipMissingFragments: 'true', debug: true, funLog }))
            assert.deepEqual(logs, [[
                '[w-dwload-dlp WDwloadDlp] invalid opt.skipMissingFragments: must be a boolean, using default false',
                { fn: 'w-dwload-dlp WDwloadDlp', reason: 'invalid', key: 'skipMissingFragments' },
            ]])
        })

    })

    describe(`second line of the rejections`, function() {

        let headExe = '[exeNotReady] can not prepare yt-dlp.exe or ffmpeg.exe, check the network, or see the README (external executables) for W_BIN_CACHE, W_BIN_MIRROR and W_BIN_OFFLINE'
        let mark = 'C:\\secret-dir\\secret.exe'
        let mkGetter = () => {
            let e = Object.assign(new Error('x'), { code: 'E_FAKE', path: mark })
            Object.defineProperty(e, 'message', {
                configurable: true,
                get() {
                    throw new Error('unreadable message')
                },
            })
            return e
        }
        for (let c of [
            { title: 'null', mk: () => null, line: 'E_ENSURE_BINS' },
            { title: 'undefined', mk: () => undefined, line: 'E_ENSURE_BINS' },
            { title: 'a string', mk: () => mark, line: 'E_ENSURE_BINS' },
            { title: 'an empty object', mk: () => ({}), line: 'E_ENSURE_BINS' },
            { title: 'an object with a path and no message', mk: () => ({ fp: mark }), line: 'E_ENSURE_BINS' },
            { title: 'an object that is not an Error, with a code and a message', mk: () => ({ code: 'E_FAKE', message: mark }), line: 'E_FAKE' },
            { title: 'an Error without a message', mk: () => new Error(''), line: 'E_ENSURE_BINS' },
            { title: 'an Error without a message, with a code and a path', mk: () => Object.assign(new Error(''), { code: 'E_FAKE', path: mark }), line: 'E_FAKE' },
            { title: 'an Error without a message, with a cause', mk: () => new Error('', { cause: new Error(`open '${mark}'`) }), line: 'E_ENSURE_BINS' },
            { title: 'an Error whose message throws when it is read', mk: mkGetter, line: 'E_FAKE' },
            { title: 'an Error whose message is an object', mk: () => Object.assign(new Error('x'), { code: 'E_FAKE', message: { p: mark } }), line: 'E_FAKE' },
            { title: 'an Error with a blank message', mk: () => Object.assign(new Error('  '), { code: 'E_FAKE' }), line: 'E_FAKE' },
            { title: 'an Error with a code and a message', mk: () => Object.assign(new Error('fixed words of ensureBins'), { code: 'E_FAKE' }), line: 'E_FAKE fixed words of ensureBins' },
        ]) {
            it(`should be the code, followed by the message only if there is one, when an executable can not be obtained because of ${c.title}`, async function() {
                //規格(R4規則7、V20): [exeNotReady]之次行為錯誤碼與Error之字串訊息, 其餘情形只有錯誤碼, 不帶出欄位之值, 行尾無空白
                fr.ffMode = 'throw'
                fr.ffThrown = c.mk()
                let err = await rejectOf(WDwloadDlp(urlOk, newFp()))
                assert.equal(err, `${headExe}\n${c.line}`)
                assert.deepEqual(spawnCalls, [])
            })
        }

        it(`should name the expected files but no path when yt-dlp ends without the output file`, async function() {
            //規格(R4規則7、V20): [outputNotFound]之次行為固定詞彙, 不含工作夾路徑
            let err = await rejectOf(WDwloadDlp('https://example.invalid/nofile', newFp()))
            assert.equal(err, '[outputNotFound] yt-dlp finished but the downloaded file can not be found, it may be removed during downloading\nexpected dl.mp4 in the work folder of this call')
        })

        it(`should be the error code, without fp or the message of the system, when the output can not be copied to fp`, async function() {
            //規格(R4規則7、V20): [copyFailed]之次行為固定詞彙加錯誤碼, 不回顯fp與原生訊息
            let head = '[copyFailed] can not copy the downloaded file to fp, check whether the folder exists and is writable'

            //實際之失敗: fp之上層是檔案而非資料夾
            fs.writeFileSync(path.join(fdOut, 'blocker'), 'x')
            let ls = (await rejectOf(WDwloadDlp(urlOk, path.join(fdOut, 'blocker', 'secret-name.mp4')))).split('\n')
            assert.equal(ls.length, 2, ls.join('\n'))
            assert.equal(ls[0], head)
            assert.match(ls[1], /^operation failed \(code [A-Z]+\)$/)

            //指定錯誤碼之失敗: 寫入fp之同夾時被占用
            let fp = path.join(fdOut, 'secret-name.mp4')
            let bak = fs.copyFileSync
            fs.copyFileSync = (a, b, ...rest) => {
                if (path.dirname(String(b)) === fdOut) {
                    throw Object.assign(new Error(`EBUSY: resource busy or locked, copyfile '${a}' -> '${b}'`), { code: 'EBUSY', path: a, dest: b })
                }
                return bak.call(fs, a, b, ...rest)
            }
            let err = ''
            try {
                err = await rejectOf(WDwloadDlp(urlOk, fp))
            }
            finally {
                fs.copyFileSync = bak
            }
            assert.equal(err, `${head}\noperation failed (code EBUSY)`)
        })

    })

})
