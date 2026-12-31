import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { createFakeRun } from './tools/fakeRun.mjs'
import { pointTmp, listWork } from './tools/tmpEnv.mjs'


//規格(sgud/rule/rulebook.md R3、R8、R10): 結果檔之就位與yt-dlp之執行方式
//1. 就位為原子取代: 失敗時既有之fp不變、不留暫存檔; fp為符號連結者寫入其指向之檔案而連結不變, 懸空連結不建立其目標
//2. 同一行程內有較晚開始之同目標調用者, 較早之調用不寫入並以[superseded] reject; 不同目標互不影響; 就位之位置與先後之判定皆以調用當時之實際位置為準
//3. 工作夾以子行程之工作目錄指定, 引數內不出現工作夾路徑; 兩入口皆不讀使用者之設定檔
//以假yt-dlp真的起子行程, 不連外網; 真yt-dlp之對應案見dw_container.test.mjs
describe(`output file and work folder of WDwloadDlp`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    let fr = createFakeRun('apiOutput')
    let { fdt, spawnCalls } = fr
    let fdTmp = path.join(fdt, 'tmp')
    let fdOut = path.join(fdt, 'out')
    let fpGate = path.join(fdt, 'gate', 'g')
    let back = null
    let urlOf = (name) => `https://example.invalid/${name}`
    let textOf = (name) => `FAKE-MP4 ${urlOf(name)}`
    let running = []

    //dwl, 開始一次下載, 回傳之Promise恆resolve為'ok'或reject之字串
    let dwl = (name, fp, opt) => {
        let p = WDwloadDlp(urlOf(name), fp, opt).catch((err) => err)
        running.push(p)
        return p
    }
    let release = (name) => fs.writeFileSync(`${fpGate}-${name}`, '')
    let waitStarted = async(names) => {
        let tEnd = Date.now() + 30000
        while (!names.every((name) => fs.existsSync(`${fpGate}-${name}.started`))) {
            assert.equal(Date.now() < tEnd, true, `fake yt-dlp did not start: ${names}`)
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
    }
    let codeOf = (err) => (/^\[(\w+)\] /.exec(err) || ['', err])[1]

    before(fr.install)
    before(function() {
        fr.setEnv({ W_BIN_CACHE: path.join(fdt, 'cache'), W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
        back = pointTmp(fdTmp)
    })
    after(function() {
        back()
    })
    after(fr.uninstall)
    beforeEach(fr.reset)
    beforeEach(function() {
        for (let d of [fdOut, path.dirname(fpGate)]) {
            fs.rmSync(d, { recursive: true, force: true })
            fs.mkdirSync(d, { recursive: true })
        }
    })
    afterEach(async function() {
        for (let name of ['a', 'b', 'c', 'fail']) {
            release(name)
        }
        await Promise.all(running)
        running = []
        delete process.env.FAKE_DLP_GATE
        assert.deepEqual(fr.netCalls, [])
        assert.deepEqual(fr.outCalls, [])
        assert.deepEqual(listWork(fdTmp), [])
    })

    describe(`placing the file at fp`, function() {

        it(`should replace an existing file, and leave nothing else in its folder`, async function() {
            let fp = path.join(fdOut, 'v.mp4')
            fs.writeFileSync(fp, 'OLD')
            assert.equal(await dwl('v', fp), 'ok')
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('v'))
            assert.deepEqual(fs.readdirSync(fdOut), ['v.mp4'])
        })

        it(`should keep the existing file unchanged and leave no temporary file when the copy breaks off halfway`, async function() {
            //複製寫到一半失敗(磁碟滿): 直接覆寫fp者會留下半檔
            let fp = path.join(fdOut, 'v.mp4')
            fs.writeFileSync(fp, 'OLD')
            let bak = fs.copyFileSync
            let hit = 0
            fs.copyFileSync = (a, b, ...rest) => {
                if (path.dirname(String(b)) !== fdOut) {
                    return bak.call(fs, a, b, ...rest)
                }
                hit += 1
                fs.writeFileSync(b, 'HALF')
                throw Object.assign(new Error(`ENOSPC: no space left on device, copyfile '${a}' -> '${b}'`), { code: 'ENOSPC', path: a, dest: b })
            }
            let err = ''
            try {
                err = await dwl('v', fp)
            }
            finally {
                fs.copyFileSync = bak
            }
            assert.equal(hit, 1) //攔截有效
            assert.equal(err, '[copyFailed] can not copy the downloaded file to fp, check whether the folder exists and is writable\noperation failed (code ENOSPC)')
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
            assert.deepEqual(fs.readdirSync(fdOut), ['v.mp4'])
        })

        it(`should reject [copyFailed] with the error code when fp is a folder or a read-only file, and leave it as it is`, async function() {
            let fpDir = path.join(fdOut, 'd.mp4')
            fs.mkdirSync(fpDir)
            let head = '[copyFailed] can not copy the downloaded file to fp, check whether the folder exists and is writable'
            assert.equal(await dwl('v', fpDir), `${head}\noperation failed (code EISDIR)`)
            assert.deepEqual(fs.readdirSync(fpDir), [])
            let fpRo = path.join(fdOut, 'r.mp4')
            fs.writeFileSync(fpRo, 'OLD')
            fs.chmodSync(fpRo, 0o444)
            try {
                assert.equal(await dwl('v', fpRo), `${head}\noperation failed (code EPERM)`)
                assert.equal(fs.readFileSync(fpRo, 'utf8'), 'OLD')
            }
            finally {
                fs.chmodSync(fpRo, 0o666)
            }
            assert.deepEqual(fs.readdirSync(fdOut), ['d.mp4', 'r.mp4'])
        })

        it(`should write to the place that was fp when the call began, even when the working directory changes during the download`, async function() {
            let cwd0 = process.cwd()
            process.env.FAKE_DLP_GATE = fpGate
            let p = dwl('a', path.relative(cwd0, path.join(fdOut, 'rel.mp4')))
            await waitStarted(['a'])
            process.chdir(fdt)
            try {
                release('a')
                assert.equal(await p, 'ok')
            }
            finally {
                process.chdir(cwd0)
            }
            assert.equal(fs.readFileSync(path.join(fdOut, 'rel.mp4'), 'utf8'), textOf('a'))
        })

        //links, 符號連結各案: 建立符號連結須權限, 取不到者以替身(只令lstatSync、statSync、readlinkSync、realpathSync.native對該路徑回連結之結果)重現
        let withLink = async(fp, fpReal, fun) => {
            let real = true
            try {
                fs.symlinkSync(fpReal, fp, 'file')
            }
            catch (err) {
                assert.equal(err.code, 'EPERM')
                real = false
            }
            if (real) {
                return await fun(() => fs.lstatSync(fp).isSymbolicLink())
            }
            let bak = { lstatSync: fs.lstatSync, statSync: fs.statSync, readlinkSync: fs.readlinkSync, native: fs.realpathSync.native }
            let isFp = (p) => path.resolve(String(p)) === fp
            fs.lstatSync = (p, ...rest) => {
                if (!isFp(p)) {
                    return bak.lstatSync.call(fs, p, ...rest)
                }
                return { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false, dev: 1n, ino: 1n }
            }
            fs.statSync = (p, ...rest) => bak.statSync.call(fs, isFp(p) ? fpReal : p, ...rest)
            fs.readlinkSync = (p, ...rest) => (isFp(p) ? fpReal : bak.readlinkSync.call(fs, p, ...rest))
            fs.realpathSync.native = (p, ...rest) => bak.native.call(fs, isFp(p) ? fpReal : p, ...rest)
            try {
                return await fun(() => !fs.existsSync(fp)) //替身: 連結之位置未被寫成一般檔案
            }
            finally {
                fs.lstatSync = bak.lstatSync
                fs.statSync = bak.statSync
                fs.readlinkSync = bak.readlinkSync
                fs.realpathSync.native = bak.native
            }
        }

        it(`should write through a symbolic link to the file it points to, and keep the link`, async function() {
            let fp = path.join(fdOut, 'link.mp4')
            let fpReal = path.join(fdOut, 'sub', 'real.mp4')
            fs.mkdirSync(path.dirname(fpReal))
            fs.writeFileSync(fpReal, 'OLD')
            await withLink(fp, fpReal, async(stillLink) => {
                assert.equal(await dwl('v', fp), 'ok')
                assert.equal(stillLink(), true)
            })
            assert.equal(fs.readFileSync(fpReal, 'utf8'), textOf('v'))
            assert.deepEqual(fs.readdirSync(path.dirname(fpReal)), ['real.mp4'])
        })

        it(`should reject [copyFailed] and create nothing for a symbolic link whose target does not exist`, async function() {
            let fp = path.join(fdOut, 'link.mp4')
            let fpReal = path.join(fdOut, 'gone.mp4')
            await withLink(fp, fpReal, async(stillLink) => {
                assert.equal(codeOf(await dwl('v', fp)), 'copyFailed')
                assert.equal(stillLink(), true)
            })
            assert.equal(fs.existsSync(fpReal), false)
        })

        it(`should reject [copyFailed] and not create the target again when the file that the symbolic link points to is deleted during the download`, async function() {
            let fp = path.join(fdOut, 'link.mp4')
            let fpReal = path.join(fdOut, 'real.mp4')
            fs.writeFileSync(fpReal, 'OLD')
            process.env.FAKE_DLP_GATE = fpGate
            await withLink(fp, fpReal, async(stillLink) => {
                let p = dwl('a', fp)
                await waitStarted(['a'])
                fs.rmSync(fpReal)
                release('a')
                assert.equal(await p, '[copyFailed] can not copy the downloaded file to fp, check whether the folder exists and is writable\noperation failed (code EINVAL)')
                assert.equal(stillLink(), true)
            })
            assert.equal(fs.existsSync(fpReal), false)
        })

        it(`should not write through a link that takes the place of fp during the download`, async function() {
            let fp = path.join(fdOut, 'v.mp4')
            let fdOther = path.join(fdOut, 'other')
            fs.mkdirSync(fdOther)
            process.env.FAKE_DLP_GATE = fpGate
            let p = dwl('a', fp)
            await waitStarted(['a'])
            fs.symlinkSync(fdOther, fp, 'junction')
            release('a')
            assert.equal(codeOf(await p), 'copyFailed')
            assert.equal(fs.lstatSync(fp).isSymbolicLink(), true)
            assert.deepEqual(fs.readdirSync(fdOther), [])
        })

        it(`should not write to the file that such a link points to either, since that is not the place of the call`, async function() {
            let fp = path.join(fdOut, 'link.mp4')
            let fpReal = path.join(fdOut, 'real.mp4')
            fs.writeFileSync(fpReal, 'OTHER')
            process.env.FAKE_DLP_GATE = fpGate
            let p = dwl('a', fp)
            await waitStarted(['a'])
            await withLink(fp, fpReal, async(stillLink) => {
                release('a')
                assert.equal(codeOf(await p), 'copyFailed')
                assert.equal(stillLink(), true)
            })
            assert.equal(fs.readFileSync(fpReal, 'utf8'), 'OTHER')
        })

        it(`should name the file as fp does when the existing file differs in letter case`, async function() {
            fs.writeFileSync(path.join(fdOut, 'V.MP4'), 'OLD')
            assert.equal(await dwl('v', path.join(fdOut, 'v.mp4')), 'ok')
            assert.deepEqual(fs.readdirSync(fdOut), ['v.mp4'])
        })

        it(`should tell that a temporary file is left beside fp when it can not be deleted after a failed copy, with the error code but no name or path`, async function() {
            //改名與刪除皆遇占用: 同夾之暫存檔留下
            let fp = path.join(fdOut, 'v.mp4')
            fs.writeFileSync(fp, 'OLD')
            let bak = { renameSync: fs.renameSync, unlinkSync: fs.unlinkSync, rmSync: fs.rmSync }
            let isTemp = (p) => path.dirname(String(p)) === fdOut && String(p).endsWith('.tmp')
            let busy = (fun, code) => {
                return (p, ...rest) => {
                    if (isTemp(p)) {
                        throw Object.assign(new Error(`${code}: fake '${p}'`), { code, path: p })
                    }
                    return fun.call(fs, p, ...rest)
                }
            }
            fs.renameSync = busy(bak.renameSync, 'EBUSY')
            fs.unlinkSync = busy(bak.unlinkSync, 'EACCES')
            fs.rmSync = busy(bak.rmSync, 'EACCES')
            let err = ''
            try {
                err = await dwl('v', fp)
            }
            finally {
                Object.assign(fs, bak)
            }
            assert.deepEqual(err.split('\n'), [
                '[copyFailed] can not copy the downloaded file to fp, check whether the folder exists and is writable',
                'operation failed (code EBUSY)',
                'a temporary file is left in the folder of fp because it can not be deleted: operation failed (code EACCES)',
            ])
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
            //README所載之檔名樣式: <fp檔名>.<行程識別碼>-<時間>-<亂數>.tmp
            let left = fs.readdirSync(fdOut).filter((v) => v !== 'v.mp4')
            assert.equal(left.length, 1)
            assert.match(left[0], new RegExp(`^v\\.mp4\\.${process.pid}-[0-9a-z]+-[0-9a-z]+\\.tmp$`))
        })

        it(`should write into the real folder when the folder of fp is a junction`, async function() {
            fs.mkdirSync(path.join(fdOut, 'real'))
            fs.symlinkSync(path.join(fdOut, 'real'), path.join(fdOut, 'j'), 'junction')
            assert.equal(await dwl('v', path.join(fdOut, 'j', 'v.mp4')), 'ok')
            assert.equal(fs.readFileSync(path.join(fdOut, 'real', 'v.mp4'), 'utf8'), textOf('v'))
        })

    })

    describe(`calls with the same fp`, function() {

        beforeEach(function() {
            process.env.FAKE_DLP_GATE = fpGate
        })

        it(`should keep the file of the later call and reject the earlier one with [superseded] when the earlier one ends last`, async function() {
            //逾時後重試: 較早之調用較晚完成, 不得蓋掉較新之結果
            let fp = path.join(fdOut, 'v.mp4')
            let calls = []
            let pA = dwl('a', fp, { funProg: (p) => calls.push(p) })
            let pB = dwl('b', fp)
            await waitStarted(['a', 'b'])
            release('b')
            assert.equal(await pB, 'ok')
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('b'))
            release('a')
            assert.equal(await pA, '[superseded] a later call of this process has the same fp, so the file of this call is not written')
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('b'))
            assert.deepEqual(fs.readdirSync(fdOut), ['v.mp4'])
            assert.equal(calls.length > 0 && !calls.includes(100), true, calls.join()) //未完成者不回報100
        })

        it(`should do the same when the earlier one ends first, so that the result does not depend on the speed`, async function() {
            let fp = path.join(fdOut, 'v.mp4')
            fs.writeFileSync(fp, 'OLD')
            let pA = dwl('a', fp)
            let pB = dwl('b', fp)
            await waitStarted(['a', 'b'])
            release('a')
            assert.equal(codeOf(await pA), 'superseded')
            assert.equal(fs.readFileSync(fp, 'utf8'), 'OLD')
            release('b')
            assert.equal(await pB, 'ok')
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('b'))
        })

        it(`should not let an earlier call overwrite a newer result when the junction in fp is pointed to another folder between them`, async function() {
            //較早之調用寫入其開始時之位置, 較晚之調用寫入改指後之位置
            let [v1, v2, cur] = ['v1', 'v2', 'cur'].map((v) => path.join(fdOut, v))
            fs.mkdirSync(v1)
            fs.mkdirSync(v2)
            fs.symlinkSync(v1, cur, 'junction')
            let fp = path.join(cur, 'v.mp4')
            let pA = dwl('a', fp)
            await waitStarted(['a'])
            fs.rmdirSync(cur) //只移除連結
            fs.symlinkSync(v2, cur, 'junction')
            let pB = dwl('b', fp)
            await waitStarted(['b'])
            release('b')
            assert.equal(await pB, 'ok')
            release('a')
            assert.equal(await pA, 'ok')
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('b'))
            assert.equal(fs.readFileSync(path.join(v2, 'v.mp4'), 'utf8'), textOf('b'))
            assert.equal(fs.readFileSync(path.join(v1, 'v.mp4'), 'utf8'), textOf('a'))
        })

        it(`should see the same place in other spellings: letter case, relative path, and a path through a junction`, async function() {
            fs.mkdirSync(path.join(fdOut, 'real'))
            fs.symlinkSync(path.join(fdOut, 'real'), path.join(fdOut, 'j'), 'junction')
            let fp = path.join(fdOut, 'real', 'v.mp4')
            for (let other of [path.join(fdOut, 'REAL', 'V.MP4'), path.relative(process.cwd(), fp), path.join(fdOut, 'j', 'v.mp4')]) {
                fs.rmSync(path.dirname(fpGate), { recursive: true, force: true })
                fs.mkdirSync(path.dirname(fpGate))
                let pA = dwl('a', other)
                let pB = dwl('b', fp)
                await waitStarted(['a', 'b'])
                release('b')
                assert.equal(await pB, 'ok', other)
                release('a')
                assert.equal(codeOf(await pA), 'superseded', other)
                assert.equal(fs.readFileSync(fp, 'utf8'), textOf('b'))
            }
        })

        it(`should follow the same rule for a place whose real position can not be resolved: a drive that does not exist`, async function() {
            let drive = [...'QRTUVWXYZ'].find((v) => !fs.existsSync(`${v}:\\`))
            let pA = dwl('a', `${drive}:\\v.mp4`)
            let pB = dwl('b', `${drive.toLowerCase()}:\\V.mp4`)
            await waitStarted(['a', 'b'])
            release('b')
            assert.equal(codeOf(await pB), 'copyFailed')
            assert.equal(fr.outCalls.every((v) => v.toLowerCase().startsWith(`${drive.toLowerCase()}:\\`)), true) //替身攔下寫到測試夾外之複製
            fr.outCalls.length = 0
            release('a')
            assert.equal(codeOf(await pA), 'superseded')
        })

        it(`should not let calls with other places affect each other, whichever ends first`, async function() {
            let [fpA, fpB] = [path.join(fdOut, 'a.mp4'), path.join(fdOut, 'b.mp4')]
            let pA = dwl('a', fpA)
            let pB = dwl('b', fpB)
            await waitStarted(['a', 'b'])
            release('b')
            assert.equal(await pB, 'ok')
            release('a')
            assert.equal(await pA, 'ok')
            assert.equal(fs.readFileSync(fpA, 'utf8'), textOf('a'))
            assert.equal(fs.readFileSync(fpB, 'utf8'), textOf('b'))
        })

        it(`should reject the earlier call also when the later one has failed, and accept a new call after both have ended`, async function() {
            let fp = path.join(fdOut, 'v.mp4')
            let pA = dwl('a', fp)
            let pB = dwl('fail', fp)
            await waitStarted(['a', 'fail'])
            release('fail')
            assert.equal(codeOf(await pB), 'dlpFailed')
            release('a')
            assert.equal(codeOf(await pA), 'superseded')
            assert.equal(fs.existsSync(fp), false)
            release('c')
            assert.equal(await dwl('c', fp), 'ok') //紀錄已移除, 其後之調用不受影響
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('c'))
        })

        it(`should not count a call that is rejected by the input check as a later call`, async function() {
            let fp = path.join(fdOut, 'v.mp4')
            let pA = dwl('a', fp)
            assert.equal(codeOf(await WDwloadDlp('', fp).catch((err) => err)), 'invalidUrl')
            release('a')
            assert.equal(await pA, 'ok')
        })

        it(`should drop its record of a place when the last call for it ends, whether the calls succeed or fail`, async function() {
            //紀錄不對外提供, 以Map之寫入與刪除觀察: 鍵為本案檔名者, 其留存數
            let live = new Set()
            let mp = Map.prototype
            let bak = { set: mp.set, delete: mp.delete }
            let isKey = (k) => typeof k === 'string' && k.endsWith('record1801.mp4')
            mp.set = function(k, v) {
                if (isKey(k)) {
                    live.add(k)
                }
                return bak.set.call(this, k, v)
            }
            mp.delete = function(k) {
                if (isKey(k)) {
                    live.delete(k)
                }
                return bak.delete.call(this, k)
            }
            try {
                let fp = path.join(fdOut, 'record1801.mp4')
                let pA = dwl('a', fp)
                let pB = dwl('fail', fp)
                assert.equal(live.size, 1) //對照: 進行中者有紀錄, 確實觀察得到
                await waitStarted(['a', 'fail'])
                release('fail')
                assert.equal(codeOf(await pB), 'dlpFailed')
                assert.equal(live.size, 1) //較早者仍在進行, 紀錄須保留
                release('a')
                assert.equal(codeOf(await pA), 'superseded')
                assert.equal(live.size, 0)
            }
            finally {
                mp.set = bak.set
                mp.delete = bak.delete
            }
        })

    })

    describe(`running yt-dlp`, function() {

        //argsOk, 兩入口每次執行皆成立者
        let argsOk = (c) => {
            let iSep = c.args.indexOf('--') >= 0 ? c.args.indexOf('--') : c.args.length
            assert.equal(c.args.indexOf('--ignore-config') >= 0 && c.args.indexOf('--ignore-config') < iSep, true) //不讀使用者之設定檔
            assert.equal(path.dirname(c.dirWork).toLowerCase(), path.join(fdTmp, 'w-dwload-dlp').toLowerCase()) //工作夾以工作目錄指定
            for (let v of c.args) {
                assert.equal(v.toLowerCase().includes(path.basename(c.dirWork).toLowerCase()), false, v) //引數內不出現工作夾路徑
            }
        }

        it(`should give the work folder as the working directory of yt-dlp, not in an argument, and ignore the settings of the user (WDwloadDlp)`, async function() {
            assert.equal(await dwl('v', path.join(fdOut, 'v.mp4')), 'ok')
            assert.equal(spawnCalls.length, 1)
            argsOk(spawnCalls[0])
            let a = spawnCalls[0].args
            assert.equal(a[a.indexOf('-o') + 1], 'dl.%(ext)s')
            assert.equal(a[a.indexOf('--remux-video') + 1], 'mp4')
            assert.equal(a[a.indexOf('--merge-output-format') + 1], 'mp4')
        })

        it(`should do the same in both runs of dwloadSubtitle`, async function() {
            let r = await WDwloadDlp.dwloadSubtitle(urlOf('subManual'))
            assert.equal(r.language, 'zh-Hans')
            assert.equal(spawnCalls.length, 2)
            spawnCalls.forEach(argsOk)
            assert.equal(spawnCalls[0].dirWork, spawnCalls[1].dirWork)
            for (let { args: a } of spawnCalls) {
                assert.equal(a[a.indexOf('-o') + 1], 'dl')
            }
            assert.equal(spawnCalls[1].args[spawnCalls[1].args.indexOf('--load-info-json') + 1], 'dl.info.json')
        })

        it(`should reject [workFolderFailed] with the error code, no path, in both entries when the work folder can not be created, and start nothing`, async function() {
            //暫存夾之位置為檔案: 其下建不了資料夾
            let fpFile = path.join(fdt, 'tmp-is-file')
            fs.writeFileSync(fpFile, 'x')
            await WDwloadDlp.ensureBins() //先備妥執行檔, 使失敗只來自工作夾
            process.env.TEMP = fpFile
            process.env.TMP = fpFile
            let errs = []
            try {
                errs.push(await dwl('v', path.join(fdOut, 'v.mp4')))
                errs.push(await WDwloadDlp.dwloadSubtitle(urlOf('subManual')).catch((err) => err))
            }
            finally {
                process.env.TEMP = fdTmp
                process.env.TMP = fdTmp
            }
            for (let err of errs) {
                assert.match(err, /^\[workFolderFailed\] can not create the work folder under the temporary folder of the system, check whether the folder that TEMP names exists and is writable\noperation failed \(code [A-Z]+\)$/)
            }
            assert.deepEqual(spawnCalls, [])
        })

        it(`should not delete the folder that has the name of the work folder when creating the work folder has failed, since it is not of this call`, async function() {
            //替身: 建立失敗, 而該位置已有他方之資料夾
            await WDwloadDlp.ensureBins()
            let fdRoot = path.join(fdTmp, 'w-dwload-dlp')
            let bak = fs.mkdirSync
            let made = []
            fs.mkdirSync = (p, ...rest) => {
                let r = bak.call(fs, p, ...rest)
                if (path.dirname(String(p)).toLowerCase() === fdRoot.toLowerCase()) {
                    made.push(String(p))
                    fs.writeFileSync(path.join(String(p), 'other.txt'), 'OTHER')
                    throw Object.assign(new Error('EACCES: fake'), { code: 'EACCES' })
                }
                return r
            }
            let errs = []
            try {
                errs.push(await dwl('v', path.join(fdOut, 'v.mp4')))
                errs.push(await WDwloadDlp.dwloadSubtitle(urlOf('subManual')).catch((err) => err))
            }
            finally {
                fs.mkdirSync = bak
            }
            assert.equal(made.length, 2)
            for (let i = 0; i < 2; i++) {
                assert.equal(errs[i], '[workFolderFailed] can not create the work folder under the temporary folder of the system, check whether the folder that TEMP names exists and is writable\noperation failed (code EACCES)')
                assert.equal(fs.readFileSync(path.join(made[i], 'other.txt'), 'utf8'), 'OTHER')
                fs.rmSync(made[i], { recursive: true })
            }
            assert.deepEqual(spawnCalls, [])
        })

        it(`should reject [workFolderFailed] before creating anything when TEMP is longer than 223 characters, and work at 223, in both entries`, async function() {
            //工作夾較TEMP長35字元, 其長度逾258字元者不能作為行程之工作目錄
            await WDwloadDlp.ensureBins()
            let longDir = (len) => {
                let d = fdTmp
                while (len - d.length > 1) {
                    let rest = len - d.length - 1
                    d = path.join(d, 'x'.repeat(rest > 100 ? Math.min(100, rest - 2) : rest))
                }
                assert.equal(d.length, len)
                return d
            }
            for (let len of [223, 224]) {
                spawnCalls.length = 0
                let fd = longDir(len)
                let fp = path.join(fdOut, `v${len}.mp4`)
                let undo = pointTmp(fd)
                let rs = []
                try {
                    rs.push(await dwl('v', fp))
                    rs.push(await WDwloadDlp.dwloadSubtitle(urlOf('subManual')).then((r) => r.language, (err) => err))
                }
                finally {
                    undo()
                }
                if (len === 223) {
                    assert.deepEqual(rs, ['ok', 'zh-Hans'])
                    assert.equal(spawnCalls.length, 3)
                    assert.equal(spawnCalls[0].dirWork.length, 258)
                    continue
                }
                let msg = '[workFolderFailed] the path of the temporary folder of the system (TEMP) is too long, set TEMP to a shorter path\nTEMP must not be longer than 223 characters'
                assert.deepEqual(rs, [msg, msg])
                assert.deepEqual(spawnCalls, [])
                assert.deepEqual(fs.readdirSync(fd), [])
                assert.equal(fs.existsSync(fp), false)
            }
        })

        it(`should reject [remuxFailed], and not store the file as mp4, when yt-dlp ends normally with a file that is not mp4`, async function() {
            let fp = path.join(fdOut, 'v.mp4')
            assert.equal(await dwl('image', fp), '[remuxFailed] the downloaded media can not be put into an mp4 container (only the container is changed, the media is not re-encoded)\nyt-dlp finished without changing the container')
            assert.equal(fs.existsSync(fp), false)
        })

        it(`should take the mp4 when yt-dlp leaves other files of the same download beside it`, async function() {
            let fp = path.join(fdOut, 'v.mp4')
            assert.equal(await dwl('both', fp), 'ok')
            assert.equal(fs.readFileSync(fp, 'utf8'), textOf('both'))
        })

        it(`should reject [outputNotFound] when the work folder can not be listed after the download`, async function() {
            //模擬工作夾於下載中被他人刪除
            let fp = path.join(fdOut, 'v.mp4')
            let bak = fs.readdirSync
            let hit = 0
            fs.readdirSync = (p, ...rest) => {
                if (hit === 0 && path.dirname(String(p)).toLowerCase() === path.join(fdTmp, 'w-dwload-dlp').toLowerCase()) {
                    hit += 1
                    throw Object.assign(new Error('ENOENT: fake'), { code: 'ENOENT' })
                }
                return bak.call(fs, p, ...rest)
            }
            let err = ''
            try {
                err = await dwl('v', fp)
            }
            finally {
                fs.readdirSync = bak
            }
            assert.equal(hit, 1) //攔截有效
            assert.equal(codeOf(err), 'outputNotFound')
            assert.equal(fs.existsSync(fp), false)
        })

    })

})
