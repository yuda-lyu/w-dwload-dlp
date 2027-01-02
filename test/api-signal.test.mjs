import fs from 'fs'
import path from 'path'
import cp from 'child_process'
import assert from 'assert/strict'
import { getEventListeners } from 'events'
import WFfmpeg from 'w-ffmpeg'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { createFakeRun } from './tools/fakeRun.mjs'
import { pointTmp, listWork } from './tools/tmpEnv.mjs'


//規格(sgud/rule/rulebook_download.md R11): 以opt.signal取消, 兩入口行為相同
//1. 未給、undefined、null者不可取消, 其餘皆同未支援前; 給了而非AbortSignal或讀取拋錯者, 於必給參數檢測之後、任何等待與寫檔之前以[invalidSignal] reject
//2. 取消者以signal.reason原值reject(任何型別); 呼叫時已取消者不取執行檔、不建立工作夾、不起子行程、不登記輸出位置
//3. 取得執行檔期間取消者立即reject, 該工作照常做完, 其失敗不成為未處理之拒絕
//4. yt-dlp執行期間取消者, 待其結束後刪除工作夾才reject; 子行程已結束而尚未就位者不就位; 就位之後才取消者照常resolve
//5. 取消後不再呼叫funProg; 結束後signal上不留監聽
//以假yt-dlp真的起子行程, 不連外網; 真yt-dlp與其子孫行程之案見dw_signal.test.mjs
describe(`opt.signal of WDwloadDlp and dwloadSubtitle`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    const MSG_BAD = '[invalidSignal] invalid opt.signal: must be an AbortSignal'

    let fr = createFakeRun('apiSignal')
    let { fdt, spawnCalls, ffCalls } = fr
    let fdTmp = path.join(fdt, 'tmp')
    let fdOut = path.join(fdt, 'out')
    let fdCache = path.join(fdt, 'cache')
    let fpGate = path.join(fdt, 'gate', 'g')
    let back = null
    let unhandled = []
    let onUnhandled = (e) => unhandled.push(e) //mocha不把未處理之拒絕判為失敗, 須自行收集
    let nOut = 0
    let urlOf = (name) => `https://example.invalid/${name}`
    let textOf = (name) => `FAKE-MP4 ${urlOf(name)}`

    before(fr.install)
    before(async function() {
        fr.setEnv({ W_BIN_CACHE: fdCache, W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
        back = pointTmp(fdTmp)
        fs.mkdirSync(fdOut, { recursive: true })
        await WDwloadDlp.ensureBins()
        process.on('unhandledRejection', onUnhandled)
    })
    after(function() {
        process.off('unhandledRejection', onUnhandled)
        back()
    })
    after(fr.uninstall)
    beforeEach(fr.reset)
    beforeEach(function() {
        unhandled = []
        fs.rmSync(path.dirname(fpGate), { recursive: true, force: true })
        fs.mkdirSync(path.dirname(fpGate), { recursive: true })
    })
    afterEach(async function() {
        delete process.env.FAKE_DLP_GATE
        delete process.env.FAKE_DLP_SCRIPT
        //未處理之拒絕於微任務清空後之下一輪才發出
        await new Promise((resolve) => setImmediate(resolve))
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(unhandled.length, 0)
        assert.deepEqual(fr.netCalls, [])
        assert.deepEqual(fr.outCalls, [])
        assert.deepEqual(listWork(fdTmp), []) //工作夾皆已刪除
    })

    //settle, 落定結果; 拒絕值不轉換
    let settle = (pm) => pm.then((v) => ({ ok: true, v }), (err) => ({ ok: false, err }))
    let isPending = async(pm, ms) => {
        let r = await Promise.race([pm, new Promise((resolve) => setTimeout(resolve, ms, 'PENDING'))])
        return r === 'PENDING'
    }
    let listeners = (signal) => getEventListeners(signal, 'abort').length
    let hops = async(n) => {
        for (let i = 0; i < n; i++) {
            await null
        }
    }

    //gate, 令假yt-dlp於各次執行停住; free為不停住者
    let gate = (free = []) => {
        process.env.FAKE_DLP_GATE = fpGate
        free.forEach(release)
    }
    let release = (name) => fs.writeFileSync(`${fpGate}-${name}`, '')
    let started = async(name) => {
        let fp = `${fpGate}-${name}.started`
        let tEnd = Date.now() + 30000
        while (!fs.existsSync(fp) || fs.readFileSync(fp, 'utf8') === '') {
            assert.equal(Date.now() < tEnd, true, `fake yt-dlp did not start: ${name}`)
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        return Number(fs.readFileSync(fp, 'utf8'))
    }
    let isAlive = (pid) => {
        try {
            process.kill(pid, 0)
            return true
        }
        catch (err) {
            return false
        }
    }

    //isReason, 拒絕值即signal.reason之同一值, 錯誤訊息固定(值可能不能轉為字串)
    let isReason = (r, signal) => {
        assert.equal(r.ok, false, 'should reject')
        assert.ok(Object.is(r.err, signal.reason), 'should reject with signal.reason itself')
    }

    //newOld, 新的輸出位置, 其既有內容為OLD
    let newOld = () => {
        nOut += 1
        let fp = path.join(fdOut, `o${nOut}.mp4`)
        fs.writeFileSync(fp, 'OLD')
        return fp
    }

    //entries, 兩入口: run(opt)回傳落定結果與輸出位置, kept(r)驗未寫入結果, done(r)驗正常完成, stages為各次執行之閘門末段
    let entries = [
        {
            name: 'WDwloadDlp',
            stages: ['v'],
            run: (opt) => {
                let fp = newOld()
                return { fp, pm: settle(WDwloadDlp(urlOf('v'), fp, opt)) }
            },
            kept: ({ fp }) => assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD'),
            done: ({ fp }, r) => {
                assert.deepEqual(r, { ok: true, v: 'ok' })
                assert.equal(fs.readFileSync(fp, 'utf8'), textOf('v'))
            },
        },
        {
            name: 'dwloadSubtitle',
            stages: ['sub1', 'sub2'],
            run: (opt) => ({ pm: settle(WDwloadDlp.dwloadSubtitle(urlOf('subManual'), opt)) }),
            kept: () => {},
            done: (c, r) => {
                assert.equal(r.ok, true)
                assert.equal(r.v.language, 'zh-Hans')
            },
        },
    ]

    //reasons, 取消之原因: 任何型別皆原樣交出, 含不能轉為字串者; 未給者為名稱'AbortError'之DOMException
    let reasons = [
        ['no reason', undefined],
        ['an Error', new Error('stop by the user')],
        ['a string that looks like a rejection of this package', '[superseded] stop'],
        ['null', null],
        ['0', 0],
        ['an object that can not be turned into a string', Object.create(null)],
        ['a symbol', Symbol('stop')],
    ]
    let abortWith = (ac, reason) => {
        if (reason === undefined) {
            ac.abort()
            assert.equal(ac.signal.reason.name, 'AbortError')
        }
        else {
            ac.abort(reason)
        }
    }

    for (let e of entries) {
        describe(e.name, function() {

            it(`should work as usual when signal is not given, undefined or null, with the temporary folder of yt-dlp left as it is unless this package itself may end yt-dlp`, async function() {
                //WDwloadDlp於來源缺片段時自行終止yt-dlp(R14), 故其暫存夾改為工作夾(規則8)
                for (let opt of [undefined, {}, { signal: undefined }, { signal: null }, Object.assign(Object.create({ signal: 'inherited' }), {})]) {
                    fr.reset()
                    let c = e.run(opt)
                    e.done(c, await c.pm)
                    assert.equal(spawnCalls.length, e.stages.length)
                    for (let v of spawnCalls) {
                        assert.equal(v.temp, e.name === 'WDwloadDlp' ? v.dirWork : fdTmp)
                    }
                    assert.deepEqual(ffCalls, e.name === 'WDwloadDlp' ? [{ names: 'ffmpeg.exe' }] : []) //只取所需之執行檔
                }
            })

            it(`should reject [invalidSignal] before getting the executables, waiting or writing, when signal is given but is not an AbortSignal or can not be read`, async function() {
                let bads = [true, 1, '', 'x', [], {}, { aborted: false, addEventListener: () => {}, removeEventListener: () => {} }, new AbortController(), () => {}, new EventTarget()]
                let getter = Object.defineProperty({}, 'signal', {
                    get: () => {
                        throw new Error('SECRET-MARK')
                    },
                })
                for (let opt of [...bads.map((signal) => ({ signal })), getter]) {
                    let c = e.run(opt)
                    //任何等待之前: 拒絕於數個微任務內即完成, 不經計時器與I/O
                    let r = null
                    c.pm.then((v) => (r = v))
                    await hops(20)
                    assert.deepEqual(r, { ok: false, err: MSG_BAD })
                    e.kept(c)
                }
                assert.deepEqual(ffCalls, [])
                assert.deepEqual(spawnCalls, [])
            })

            it(`should check the required parameters first, and read signal once`, async function() {
                let n = 0
                let opt = Object.defineProperty({}, 'signal', {
                    configurable: true,
                    enumerable: true,
                    get: () => {
                        n += 1
                        return 'x'
                    },
                })
                let call = e.name === 'WDwloadDlp' ? (url) => WDwloadDlp(url, path.join(fdOut, 'x.mp4'), opt) : (url) => WDwloadDlp.dwloadSubtitle(url, opt)
                assert.equal((await settle(call(' '))).err, '[invalidUrl] url is not an effective string')
                if (e.name === 'WDwloadDlp') {
                    assert.match((await settle(WDwloadDlp(urlOf('v'), '', opt))).err, /^\[invalidFp\] /)
                }
                assert.equal(n, 0)
                assert.equal((await settle(call(urlOf('v')))).err, MSG_BAD)
                assert.equal(n, 1)
                //各選項皆先於debug被讀, 且只讀1次
                let ks = []
                for (let k of ['debug', 'signal', 'langs', 'funProg']) {
                    Object.defineProperty(opt, k, {
                        configurable: true,
                        get: () => {
                            ks.push(k)
                            return 'x'
                        },
                    })
                }
                assert.equal((await settle(call(urlOf('v')))).err, MSG_BAD)
                assert.deepEqual(ks, [e.name === 'WDwloadDlp' ? 'funProg' : 'langs', 'signal', 'debug'])
            })

            it(`should neither warn about the other options nor use up their only warning when it is rejected for its signal`, async function() {
                //規則1、3: 先判定signal才讀其餘選項; 警告於每行程各只1次, 被遭拒之呼叫用掉者, 其後有效之呼叫即不再警告
                getOptReader.resetWarned()
                let keys = []
                let opt = { funProg: 1, maxRes: 'x', skipMissingFragments: 'x', langs: [], debug: true, funLog: (msg, info) => keys.push(info.key) }
                let signal = AbortSignal.abort('STOP')
                assert.deepEqual(await e.run({ ...opt, signal: 'x' }).pm, { ok: false, err: MSG_BAD })
                assert.deepEqual(await e.run({ ...opt, signal }).pm, { ok: false, err: 'STOP' })
                assert.deepEqual(keys, [])
                let c = e.run(opt)
                e.done(c, await c.pm)
                assert.deepEqual(keys, e.name === 'WDwloadDlp' ? ['funProg', 'maxRes', 'skipMissingFragments'] : ['langs'])
                getOptReader.resetWarned()
            })

            for (let [title, reason] of reasons) {
                it(`should reject with signal.reason and start nothing when the signal is already aborted (${title})`, async function() {
                    let ac = new AbortController()
                    abortWith(ac, reason)
                    let fdNone = path.join(fdt, 'cache-none')
                    process.env.W_BIN_CACHE = fdNone
                    try {
                        let c = e.run({ signal: ac.signal })
                        isReason(await c.pm, ac.signal)
                        e.kept(c)
                    }
                    finally {
                        process.env.W_BIN_CACHE = fdCache
                    }
                    assert.equal(fs.existsSync(fdNone), false) //未取執行檔
                    assert.deepEqual(ffCalls, [])
                    assert.deepEqual(spawnCalls, [])
                    assert.equal(listeners(ac.signal), 0)
                })

                it(`should end yt-dlp, delete the work folder and reject with signal.reason when aborted while yt-dlp runs (${title})`, async function() {
                    gate()
                    let ac = new AbortController()
                    let calls = []
                    let c = e.run({ signal: ac.signal, funProg: (...a) => calls.push(a) })
                    let pid = await started(e.stages[0])
                    assert.equal(isAlive(pid), true)
                    assert.equal(listWork(fdTmp).length, 1)
                    abortWith(ac, reason)
                    let r = await c.pm
                    //落定當下即已結束與刪除
                    assert.equal(isAlive(pid), false)
                    assert.deepEqual(listWork(fdTmp), [])
                    isReason(r, ac.signal)
                    e.kept(c)
                    assert.equal(spawnCalls.length, 1)
                    assert.deepEqual(calls, [])
                    assert.equal(listeners(ac.signal), 0)
                })
            }

            it(`should reject at once when aborted while yt-dlp.exe is being obtained, let that work finish for other calls, and not leave its failure unhandled`, async function() {
                for (let good of [true, false]) {
                    //連網取主幹清單時停住, 其後放行: good者由鏡像取得, 否則無處可取而失敗
                    let hold = Promise.withResolvers()
                    let reached = Promise.withResolvers()
                    let bak = globalThis.fetch
                    let fdNew = path.join(fdt, `cache-${e.name}-${good}`)
                    globalThis.fetch = async() => {
                        reached.resolve()
                        await hold.promise
                        throw new Error('no network')
                    }
                    fr.setEnv({ W_BIN_CACHE: fdNew, W_BIN_MIRROR: good ? fr.mirror : undefined })
                    let other = null
                    try {
                        let ac = new AbortController()
                        let c = e.run({ signal: ac.signal })
                        other = settle(WDwloadDlp.ensureBins())
                        await reached.promise
                        assert.equal(listeners(ac.signal), 1) //對照: 等待中確有監聽
                        ac.abort('STOP')
                        isReason(await c.pm, ac.signal) //此時取得工作仍停住
                        e.kept(c)
                        assert.equal(listeners(ac.signal), 0)
                    }
                    finally {
                        hold.resolve()
                        let r = await other
                        assert.equal(r.ok, good)
                        globalThis.fetch = bak
                        fr.setEnv({ W_BIN_CACHE: fdCache, W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
                    }
                    assert.equal(fs.existsSync(path.join(fdNew, fr.pkgName, fr.sha256, fr.name)), good) //取得工作做完
                }
                assert.deepEqual(ffCalls, []) //不再取下一個執行檔
                assert.deepEqual(spawnCalls, [])
            })

            it(`should not start yt-dlp, or end it, when aborted within the steps right after the executables are ready`, async function() {
                for (let n = 0; n <= 12; n++) {
                    let ac = new AbortController()
                    let c = null
                    if (e.name === 'WDwloadDlp') {
                        let ffBak = WFfmpeg.ensureBins
                        WFfmpeg.ensureBins = async(...a) => {
                            WFfmpeg.ensureBins = ffBak
                            hops(n).then(() => ac.abort(n))
                            return ffBak(...a)
                        }
                        c = e.run({ signal: ac.signal })
                    }
                    else {
                        let pm = WDwloadDlp.ensureBins()
                        c = e.run({ signal: ac.signal })
                        pm.then(() => hops(n)).then(() => ac.abort(n))
                    }
                    isReason(await c.pm, ac.signal)
                    e.kept(c)
                    assert.equal(listeners(ac.signal), 0)
                    assert.deepEqual(listWork(fdTmp), [])
                }
            })

            it(`should not even make a work folder when aborted at the very moment the last executable is ready`, async function() {
                //取得完成時先移除監聽才交出結果, 於該刻取消: 已來不及由等待處拒絕, 須由建立工作夾之前的檢查攔下
                let nth = e.name === 'WDwloadDlp' ? 2 : 1 //WDwloadDlp另取ffmpeg.exe
                let ac = new AbortController()
                let { signal } = ac
                let n = 0
                signal.removeEventListener = (...a) => {
                    EventTarget.prototype.removeEventListener.apply(signal, a)
                    n += 1
                    if (n === nth) {
                        ac.abort('STOP')
                    }
                }
                let fdRoot = path.join(fdTmp, 'w-dwload-dlp')
                fs.rmSync(fdRoot, { recursive: true, force: true })
                let c = e.run({ signal })
                isReason(await c.pm, signal)
                e.kept(c)
                assert.equal(n, nth)
                assert.equal(fs.existsSync(fdRoot), false)
                assert.deepEqual(spawnCalls, [])

                //對照: 未取消者會建立工作夾之上層夾並執行yt-dlp
                c = e.run({ signal: new AbortController().signal })
                e.done(c, await c.pm)
                assert.equal(fs.existsSync(fdRoot), true)
                assert.equal(spawnCalls.length, e.stages.length)
            })

            it(`should either finish or keep everything as it was, at whichever step after the end of yt-dlp it is aborted`, async function() {
                //子行程結束之當下起, 越過0、1、2…個微任務才取消: 就位前取消者不就位, 其後照常完成, 沒有中間狀態
                let seen = { ok: 0, stop: 0 }
                for (let n = 0; n <= 24; n++) {
                    fr.reset()
                    let ac = new AbortController()
                    let nClose = 0
                    fr.onSpawn = (child) => {
                        child.on('close', () => {
                            nClose += 1
                            if (nClose === e.stages.length) {
                                process.nextTick(() => hops(n).then(() => ac.abort(n)))
                            }
                        })
                    }
                    let c = e.run({ signal: ac.signal })
                    let r = await c.pm
                    if (r.ok) {
                        seen.ok += 1
                        e.done(c, r)
                    }
                    else {
                        assert.equal(seen.ok, 0, `aborted later but rejected: ${n}`)
                        seen.stop += 1
                        isReason(r, ac.signal)
                        e.kept(c)
                    }
                    assert.equal(listeners(ac.signal), 0)
                    assert.deepEqual(listWork(fdTmp), [])
                }
                assert.equal(seen.stop > 0 && seen.ok > 0, true, JSON.stringify(seen)) //兩側皆涵蓋
            })

            it(`should leave no listener on the signal after success, failure and abort, and let several calls share one signal`, async function() {
                let ac = new AbortController()
                for (let i = 0; i < 2; i++) {
                    let c = e.run({ signal: ac.signal })
                    e.done(c, await c.pm)
                    assert.equal(listeners(ac.signal), 0)
                }
                let fail = e.name === 'WDwloadDlp' ? WDwloadDlp(urlOf('fail'), newOld(), { signal: ac.signal }) : WDwloadDlp.dwloadSubtitle(urlOf('subInfoFail'), { signal: ac.signal })
                assert.match((await settle(fail)).err, /^\[(dlpFailed|unavailable)\] /)
                assert.equal(listeners(ac.signal), 0)
                gate()
                let cs = [1, 2, 3].map(() => e.run({ signal: ac.signal }))
                await started(e.stages[0])
                let tEnd = Date.now() + 30000
                while (spawnCalls.length < e.stages.length * 2 + 1 + 3 && Date.now() < tEnd) {
                    await new Promise((resolve) => setTimeout(resolve, 20))
                }
                assert.equal(listeners(ac.signal), 3) //對照: 進行中者各有監聽
                ac.abort('ALL')
                for (let c of cs) {
                    isReason(await c.pm, ac.signal)
                    e.kept(c)
                }
                assert.equal(listeners(ac.signal), 0)
            })

            it(`should stop with a TimeoutError when AbortSignal.timeout is given and the time is up`, async function() {
                gate()
                let signal = AbortSignal.timeout(1500)
                let c = e.run({ signal })
                let r = await c.pm
                isReason(r, signal)
                assert.equal(r.err.name, 'TimeoutError')
                assert.equal(signal.aborted, true)
                e.kept(c)
            })

            it(`should give the work folder to yt-dlp as its temporary folder, so that what it unpacks there is deleted too, except when that path is too long for it`, async function() {
                let max = 115 //工作夾較暫存夾長35字元, 其路徑不逾150字元者才採用
                for (let len of [0, max, max + 1]) {
                    fr.reset()
                    let fd = len === 0 ? fdTmp : path.join(fdTmp, 'x'.repeat(len - fdTmp.length - 1))
                    let undo = pointTmp(fd)
                    try {
                        assert.equal(len === 0 || fd.length === len, true)
                        let c = e.run({ signal: new AbortController().signal })
                        e.done(c, await c.pm)
                        assert.equal(spawnCalls.length, e.stages.length)
                        for (let v of spawnCalls) {
                            assert.equal(v.temp, len > max ? fd : v.dirWork)
                        }
                        assert.deepEqual(listWork(fd), [])
                        //不改暫存夾者同樣可於執行中取消
                        if (len > max) {
                            gate()
                            let ac = new AbortController()
                            c = e.run({ signal: ac.signal })
                            let pid = await started(e.stages[0])
                            ac.abort('STOP')
                            isReason(await c.pm, ac.signal)
                            assert.equal(isAlive(pid), false)
                            e.kept(c)
                            assert.deepEqual(listWork(fd), [])
                        }
                    }
                    finally {
                        undo()
                    }
                }
            })

            it(`should wait, without blocking, until the work folder can be deleted after an abort`, async function() {
                gate()
                let ac = new AbortController()
                let c = e.run({ signal: ac.signal })
                let pid = await started(e.stages[0])
                //另一行程以工作夾為工作目錄, 使其刪不掉
                let dir = spawnCalls[0].dirWork
                let holder = cp.fork(path.resolve('test/tools/holdDir.mjs'), [], { cwd: dir, windowsHide: true, silent: true })
                await new Promise((resolve) => holder.once('message', resolve))
                let gone = new Promise((resolve) => holder.once('close', resolve))
                try {
                    ac.abort('STOP')
                    let tEnd = Date.now() + 30000
                    while (isAlive(pid) && Date.now() < tEnd) {
                        await new Promise((resolve) => setTimeout(resolve, 20))
                    }
                    assert.equal(await isPending(c.pm, 700), true) //逾fsDeleteFolderSafe預設之0.3秒仍在等
                    assert.equal(fs.existsSync(dir), true)
                    holder.kill()
                    await gone
                    isReason(await c.pm, ac.signal)
                    assert.equal(fs.existsSync(dir), false)
                }
                finally {
                    holder.kill()
                    await gone
                    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
                }
            })

            //abortAndFail, 於yt-dlp執行中取消, 其後工作夾之刪除以codeOf(第幾次)所回之錯誤碼失敗, 空字串為照常刪除; 回傳{ nTry: 嘗試次數, waits: 各次重試前之等待(ms), isLeft: 工作夾是否留下(留待之後之調用清理) }
            let abortAndFail = async(codeOf) => {
                gate()
                let ac = new AbortController()
                let c = e.run({ signal: ac.signal })
                await started(e.stages[0])
                let dir = spawnCalls[0].dirWork
                //第1次失敗後之計時器記下其時間而立即觸發, 不真的等5秒
                let nTry = 0
                let waits = []
                let rmBak = fs.rmSync
                let timerBak = globalThis.setTimeout
                fs.rmSync = (p, ...a) => {
                    if (path.resolve(String(p)).startsWith(path.resolve(dir))) {
                        nTry += 1
                        let code = codeOf(nTry)
                        if (code !== '') {
                            throw Object.assign(new Error(`${code}: fake`), { code })
                        }
                    }
                    return rmBak(p, ...a)
                }
                globalThis.setTimeout = (f, ms, ...a) => {
                    if (nTry === 0) {
                        return timerBak(f, ms, ...a)
                    }
                    waits.push(ms)
                    return timerBak(f, 0, ...a)
                }
                try {
                    ac.abort('STOP')
                    isReason(await c.pm, ac.signal)
                }
                finally {
                    fs.rmSync = rmBak
                    globalThis.setTimeout = timerBak
                }
                e.kept(c)
                let isLeft = fs.existsSync(dir)
                fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
                return { nTry, waits, isLeft }
            }

            for (let code of ['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']) {
                it(`should give up after 50 tries, 100 ms apart, when the work folder is in use (${code}), and still reject with signal.reason`, async function() {
                    assert.deepEqual(await abortAndFail(() => code), { nTry: 50, waits: new Array(50).fill(100), isLeft: true })
                })
            }

            it(`should not try again to delete the work folder when it fails for a reason other than being in use`, async function() {
                for (let [codes, n] of [[['EIO'], 1], [['ENAMETOOLONG'], 1], [['EBUSY', 'EPERM', 'EIO'], 3]]) {
                    assert.deepEqual(await abortAndFail((i) => codes[Math.min(i, codes.length) - 1]), { nTry: n, waits: new Array(n - 1).fill(100), isLeft: true }, codes.join())
                    fr.reset()
                    fs.rmSync(path.dirname(fpGate), { recursive: true, force: true })
                    fs.mkdirSync(path.dirname(fpGate), { recursive: true })
                }
            })

            it(`should stop trying as soon as the work folder is deleted`, async function() {
                assert.deepEqual(await abortAndFail((i) => i < 3 ? 'EBUSY' : ''), { nTry: 3, waits: [100, 100], isLeft: false })
            })

        })
    }

    describe(`only WDwloadDlp`, function() {

        let script = (ls, end = '\n') => {
            let fp = path.join(fdt, `script${nOut}.json`)
            fs.writeFileSync(fp, JSON.stringify({ out: `${ls.join('\n')}${end}`, err: '', code: 0 }))
            process.env.FAKE_DLP_SCRIPT = fp
        }
        let rows = [1, 2, 3, 4].map((i) => `[download]  ${i * 25}.0% of ~   1.00MiB at    1.00MiB/s ETA 00:01 (frag ${i}/4)`)
        let head = ['[info] v: Downloading 1 format(s): 0', '[hlsnative] Total fragments: 4', '[download] Destination: dl.mp4']

        it(`should reject at once when aborted while ffmpeg.exe is being obtained, whether that work succeeds or fails later`, async function() {
            for (let good of [true, false]) {
                let hold = Promise.withResolvers()
                let reached = Promise.withResolvers()
                let bak = WFfmpeg.ensureBins
                WFfmpeg.ensureBins = async(...a) => {
                    reached.resolve()
                    await hold.promise
                    if (!good) {
                        throw new Error('late failure')
                    }
                    return bak(...a)
                }
                try {
                    let ac = new AbortController()
                    let fp = newOld()
                    let pm = settle(WDwloadDlp(urlOf('v'), fp, { signal: ac.signal }))
                    await reached.promise
                    ac.abort('STOP')
                    isReason(await pm, ac.signal)
                    assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
                    assert.equal(listeners(ac.signal), 0)
                }
                finally {
                    hold.resolve()
                    await new Promise((resolve) => setImmediate(resolve))
                    WFfmpeg.ensureBins = bak
                }
            }
            assert.deepEqual(spawnCalls, [])
        })

        it(`should reject with signal.reason, not [exeNotReady], when the executables fail at the moment of the abort`, async function() {
            let bak = WFfmpeg.ensureBins
            let ac = new AbortController()
            WFfmpeg.ensureBins = () => {
                ac.abort('STOP')
                throw new Error('fail at once')
            }
            try {
                isReason(await settle(WDwloadDlp(urlOf('v'), newOld(), { signal: ac.signal })), ac.signal)
            }
            finally {
                WFfmpeg.ensureBins = bak
            }
        })

        it(`should not report any more once aborted inside funProg, and not place the file`, async function() {
            //各列同一次送出, 於同一次輸出內逐列解析
            script([...head, ...rows])
            let ac = new AbortController()
            let fp = newOld()
            let calls = []
            let r = await settle(WDwloadDlp(urlOf('v'), fp, {
                signal: ac.signal,
                funProg: (p, nn, na) => {
                    calls.push([nn, na])
                    if (nn === 2) {
                        ac.abort('ENOUGH')
                    }
                },
            }))
            isReason(r, ac.signal)
            assert.deepEqual(calls, [[1, 4], [2, 4]])
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
            assert.equal(listeners(ac.signal), 0)
        })

        it(`should not place the file when aborted inside funProg by the last row, which has no line break and is read only after yt-dlp has ended`, async function() {
            script([...head, rows[0]], '')
            let ac = new AbortController()
            let fp = newOld()
            let calls = []
            let r = await settle(WDwloadDlp(urlOf('v'), fp, {
                signal: ac.signal,
                funProg: (p, nn) => {
                    calls.push(nn)
                    ac.abort('LAST')
                },
            }))
            isReason(r, ac.signal)
            assert.deepEqual(calls, [1])
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
        })

        it(`should resolve as usual when aborted inside the last funProg, since the file is already in place`, async function() {
            script([...head, ...rows])
            let ac = new AbortController()
            let fp = newOld()
            let calls = []
            let r = await settle(WDwloadDlp(urlOf('v'), fp, {
                signal: ac.signal,
                funProg: (p) => {
                    calls.push(p)
                    if (p === 100) {
                        assert.equal(fs.readFileSync(fp, 'utf8'), textOf('v'))
                        ac.abort('TOO LATE')
                    }
                },
            }))
            assert.deepEqual(r, { ok: true, v: 'ok' })
            assert.equal(calls.filter((p) => p === 100).length, 1)
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('v'))
            assert.equal(listeners(ac.signal), 0)
        })

        it(`should not make an earlier call with the same fp [superseded] when the later one is already aborted or has an invalid signal`, async function() {
            gate()
            let fp = newOld()
            let pA = settle(WDwloadDlp(urlOf('v'), fp))
            await started('v')
            assert.equal((await settle(WDwloadDlp(urlOf('w'), fp, { signal: AbortSignal.abort('X') }))).err, 'X')
            assert.equal((await settle(WDwloadDlp(urlOf('w'), fp, { signal: 'x' }))).err, MSG_BAD)
            release('v')
            assert.deepEqual(await pA, { ok: true, v: 'ok' })
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('v'))
        })

        it(`should keep the rule of the same fp for a call aborted after it began: the earlier one is [superseded], and a call after them is not affected`, async function() {
            gate(['x'])
            let fp = newOld()
            let ac = new AbortController()
            let pA = settle(WDwloadDlp(urlOf('v'), fp))
            let pB = settle(WDwloadDlp(urlOf('w'), fp, { signal: ac.signal }))
            await started('v')
            await started('w')
            ac.abort('STOP')
            isReason(await pB, ac.signal)
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
            release('v')
            assert.match((await pA).err, /^\[superseded\] /)
            assert.deepEqual(await settle(WDwloadDlp(urlOf('x'), fp)), { ok: true, v: 'ok' })
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('x'))
        })

        it(`should reject with signal.reason, not [superseded], when the earlier of two calls is aborted`, async function() {
            gate()
            let fp = newOld()
            let ac = new AbortController()
            let pA = settle(WDwloadDlp(urlOf('v'), fp, { signal: ac.signal }))
            let pB = settle(WDwloadDlp(urlOf('w'), fp))
            await started('v')
            await started('w')
            ac.abort('STOP')
            isReason(await pA, ac.signal)
            release('w')
            assert.deepEqual(await pB, { ok: true, v: 'ok' })
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('w'))
        })

        it(`should leave the temporary folder of yt-dlp as it is when neither a signal nor a missing fragment can end yt-dlp`, async function() {
            for (let [opt, isWork] of [
                [{ skipMissingFragments: true }, false],
                [{ skipMissingFragments: true, signal: new AbortController().signal }, true],
                [{ skipMissingFragments: false }, true],
            ]) {
                fr.reset()
                assert.deepEqual(await settle(WDwloadDlp(urlOf('v'), newOld(), opt)), { ok: true, v: 'ok' })
                assert.equal(spawnCalls[0].temp, isWork ? spawnCalls[0].dirWork : fdTmp)
            }
        })

        describe(`when a missing fragment ends yt-dlp`, function() {

            //規格(R14規則4): 來源缺片段者以取消之機制終止yt-dlp; 假yt-dlp輸出略過1段之各列後停住不結束
            let fpHold = () => {
                script([...head, rows[0], '[download] Got error: HTTP Error 404: Not Found. Retrying fragment 2 (10/10)...', '[download] fragment not found; Skipping fragment 2 ...'])
                let fpSc = process.env.FAKE_DLP_SCRIPT
                fs.writeFileSync(fpSc, JSON.stringify({ ...JSON.parse(fs.readFileSync(fpSc, 'utf8')), hold: true }))
                gate(['v'])
                return newOld()
            }
            let isMissing = (r) => {
                assert.equal(r.ok, false)
                assert.match(r.err, /^\[fragmentMissing\] [^\n]+\nprogress: 1\/4 fragments downloaded before failure\ntrack 1: fragments are listed by the source, missing 2 \(HTTP 404\) of 4$/)
            }

            it(`should end it at once, keep fp, and neither abort nor keep listening to the signal of the user`, async function() {
                for (let ac of [null, new AbortController()]) {
                    let fp = fpHold()
                    let pid = 0
                    fr.onSpawn = (child) => {
                        pid = child.pid
                    }
                    let calls = []
                    isMissing(await settle(WDwloadDlp(urlOf('v'), fp, { signal: ac && ac.signal, funProg: (...a) => calls.push(a) })))
                    assert.equal(pid > 0 && !isAlive(pid), true)
                    assert.deepEqual(calls, [[24.75, 1, 4]]) //完成前之上限為99(R9規則2)
                    assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
                    assert.deepEqual(listWork(fdTmp), [])
                    if (ac) {
                        assert.equal(ac.signal.aborted, false)
                        assert.equal(listeners(ac.signal), 0)
                    }
                }
            })

            it(`should reject with signal.reason when the user aborts while it is being ended`, async function() {
                let fp = fpHold()
                let ac = new AbortController()
                fr.onSpawn = (child) => {
                    child.on('close', () => ac.abort('USER'))
                }
                isReason(await settle(WDwloadDlp(urlOf('v'), fp, { signal: ac.signal })), ac.signal)
                assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
                assert.equal(listeners(ac.signal), 0)
            })

            it(`should reject with signal.reason when the user aborts inside funProg by the row before the missing one`, async function() {
                let fp = fpHold()
                let ac = new AbortController()
                isReason(await settle(WDwloadDlp(urlOf('v'), fp, { signal: ac.signal, funProg: () => ac.abort('USER') })), ac.signal)
                assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
            })

            it(`should not affect another call, whether it shares the signal or the fp`, async function() {
                let fp = fpHold()
                let ac = new AbortController()
                let pA = settle(WDwloadDlp(urlOf('v'), fp, { signal: ac.signal }))
                let tEnd = Date.now() + 30000
                while (spawnCalls.length < 1 && Date.now() < tEnd) {
                    await new Promise((resolve) => setTimeout(resolve, 5))
                }
                delete process.env.FAKE_DLP_SCRIPT //第2次呼叫正常下載
                delete process.env.FAKE_DLP_GATE
                let pB = settle(WDwloadDlp(urlOf('w'), fp, { signal: ac.signal }))
                isMissing(await pA)
                assert.deepEqual(await pB, { ok: true, v: 'ok' })
                assert.equal(fs.readFileSync(fp, 'utf8'), textOf('w'))
                assert.equal(listeners(ac.signal), 0)
            })

        })

    })

    describe(`only dwloadSubtitle`, function() {

        it(`should end the second run too when aborted while the subtitle is downloaded`, async function() {
            gate(['sub1'])
            let ac = new AbortController()
            let pm = settle(WDwloadDlp.dwloadSubtitle(urlOf('subManual'), { signal: ac.signal }))
            let pid = await started('sub2')
            ac.abort('STOP')
            isReason(await pm, ac.signal)
            assert.equal(isAlive(pid), false)
            assert.equal(spawnCalls.length, 2)
        })

        it(`should not start the second run when aborted between the two runs`, async function() {
            let ac = new AbortController()
            fr.onSpawn = (child) => {
                child.on('close', () => process.nextTick(() => ac.abort('STOP')))
            }
            isReason(await settle(WDwloadDlp.dwloadSubtitle(urlOf('subManual'), { signal: ac.signal })), ac.signal)
            assert.equal(spawnCalls.length, 1)
        })

    })

})
