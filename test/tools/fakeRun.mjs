import fs from 'fs'
import path from 'path'
import cp from 'child_process'
import WFfmpeg from 'w-ffmpeg'


//splitChunks, 使串流s之'data'監聽者收到每n個位元組1塊(原本之1塊同步拆成多塊, 內容與順序不變)
function splitChunks(s, n) {
    let on = s.on
    s.on = (name, fun) => {
        if (name !== 'data') {
            return on.call(s, name, fun)
        }
        return on.call(s, name, (b) => {
            for (let i = 0; i < b.length; i += n) {
                fun(b.subarray(i, i + n))
            }
        })
    }
}


//createFakeRun, 主函數類測試(api-ensureBins、api-workFolder)共用之假執行環境: WDwloadDlp主函數無法注入fetch與spawn, 故攔截全域fetch(被呼叫即記錄並拋錯)與child_process.spawn(記錄後改以node執行假yt-dlp), 另以假檔取代w-ffmpeg之ensureBins
//另攔截fs.copyFileSync(WDwloadDlp就位輸出檔所用, 目標為fp同夾之暫存檔): 目標不在本案夾(fdt)內者不寫入, 記錄於outCalls並拋錯, 使輸入檢測失效時亦不會把檔案寫到套件根或他處
//spawnCalls每項之dirWork為該次子行程之工作目錄(即該次呼叫之工作夾), cwd為本行程當時之工作目錄, temp為該次子行程之暫存夾(環境變數TEMP與TMP須相同)
//onSpawn為函數時, 於子行程建立後、execProcess登記監聽之前以該子行程呼叫, 供測試於其結束之當下動作
//chunk大於0時, 子行程之stdout與stderr以每chunk個位元組為1塊交給監聽者, 用以重現輸出在列中與多位元組字元中被切開之情形(直接逐位元組寫入管線者會被作業系統合併, 切不開)
//斷言: 未連網(否則回歸為直連時測試仍會因真網路而綠)、啟動者為ensureBins回傳之路徑(舊路徑檔與快取檔位元相同時, 只驗功能輸出之測試對[先取得卻仍用舊路徑]盲)
//用法: let fr = createFakeRun('案名'); before(fr.install); after(fr.uninstall); beforeEach(fr.reset)
//陣列netCalls、spawnCalls、ffCalls、outCalls全程為同一個物件(reset時就地清空), 可解構後長期持有; ffMode可設為'fail'令假WFfmpeg.ensureBins拋錯、'offline'令其拋E_OFFLINE_MISSING(帶ffMissing)、'throw'令其拋出ffThrown(任意值, 含null、非Error), reset時還原為'ok'
function createFakeRun(tag) {
    let fdt = path.resolve('./test/_tmp', tag)
    let manifest = JSON.parse(fs.readFileSync('bin/manifest.json', 'utf8'))
    let keys = ['W_BIN_CACHE', 'W_BIN_MIRROR', 'W_BIN_OFFLINE']
    let bak = {}
    let fetchBak = null
    let spawnBak = null
    let copyBak = null
    let ffBak = null

    let fr = {
        fdt,
        manifest,
        sha256: manifest.files[0].sha256,
        name: 'yt-dlp.exe',
        pkgName: 'w-dwload-dlp',
        mirror: path.join(fdt, 'mirror'),
        fpFakeFfmpeg: path.join(fdt, 'fake-ffmpeg', 'ffmpeg.exe'),
        fpFakeDlp: path.resolve('test/tools/fakeDlp.mjs'),
        netCalls: [],
        spawnCalls: [],
        ffCalls: [],
        outCalls: [],
        ffMode: 'ok',
        ffThrown: undefined,
        chunk: 0,
        onSpawn: null,
        ffMissing: { name: 'ffmpeg.exe', sha256: 'f1e2d3c4b5a6978877665544332211009f8e7d6c5b4a39281706f5e4d3c2b1a0', size: 123456789, cachePath: 'Z:\\fake-w-ffmpeg-cache\\f1e2d3c4\\ffmpeg.exe', mirrorPath: null, url: 'https://fake.invalid/w-ffmpeg/ffmpeg.exe', member: null, archive: null, parts: null, reasons: [], bundle: null },
    }

    //setEnv, 設定W_BIN_*環境變數(未給或值為undefined者刪除)
    fr.setEnv = (vars) => {
        for (let k of keys) {
            if (vars[k] === undefined) {
                delete process.env[k]
            }
            else {
                process.env[k] = vars[k]
            }
        }
    }

    fr.install = () => {
        fetchBak = globalThis.fetch
        globalThis.fetch = (url) => {
            fr.netCalls.push(String(url))
            throw new Error(`network access is forbidden in tests: ${url}`)
        }
        spawnBak = cp.spawn
        cp.spawn = (prog, args, opts) => {
            if (path.basename(prog).toLowerCase() === 'taskkill.exe') { //execProcess於取消時用以終止子行程者, 照常執行
                return spawnBak(prog, args, opts)
            }
            let env = opts.env || process.env
            fr.spawnCalls.push({ prog, args: [...args], cwd: process.cwd(), dirWork: opts.cwd, temp: env.TEMP === env.TMP ? env.TEMP : [env.TEMP, env.TMP] })
            let c = spawnBak(process.execPath, [fr.fpFakeDlp, ...args], opts)
            if (fr.onSpawn !== null) {
                fr.onSpawn(c)
            }
            if (fr.chunk > 0) {
                splitChunks(c.stdout, fr.chunk)
                splitChunks(c.stderr, fr.chunk)
            }
            return c
        }
        copyBak = fs.copyFileSync
        fs.copyFileSync = (src, tar, ...rest) => {
            let rel = path.relative(fdt, path.resolve(String(tar)))
            if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
                fr.outCalls.push(String(tar))
                throw Object.assign(new Error('copying to a path outside the folder of this test is forbidden'), { code: 'E_TEST_OUTSIDE' })
            }
            return copyBak.call(fs, src, tar, ...rest)
        }
        ffBak = WFfmpeg.ensureBins
        WFfmpeg.ensureBins = async(opt) => {
            fr.ffCalls.push(opt)
            if (fr.ffMode === 'fail') {
                let err = new Error('fake failure of w-ffmpeg')
                err.code = 'E_FAKE_FFMPEG'
                throw err
            }
            if (fr.ffMode === 'offline') {
                //離線缺檔: 帶code與結構欄位missing[](值為逐筆相異之sha256、大小、路徑); 訊息刻意帶值與標記, 用以確認包裝不轉抄訊息而只取missing[].name
                let err = new Error(`fake offline message FAKE-MSG-MARK ${fr.ffMissing.sha256} ${fr.ffMissing.cachePath}`)
                err.code = 'E_OFFLINE_MISSING'
                err.missing = [fr.ffMissing]
                throw err
            }
            if (fr.ffMode === 'throw') {
                throw fr.ffThrown
            }
            return { 'ffmpeg.exe': fr.fpFakeFfmpeg }
        }
        for (let k of keys) {
            bak[k] = process.env[k]
        }
        fs.rmSync(fdt, { recursive: true, force: true })
        let fd = path.join(fr.mirror, fr.pkgName, fr.sha256)
        fs.mkdirSync(fd, { recursive: true })
        fs.copyFileSync('bin/yt-dlp.exe', path.join(fd, fr.name))
        fs.mkdirSync(path.dirname(fr.fpFakeFfmpeg), { recursive: true })
        fs.writeFileSync(fr.fpFakeFfmpeg, 'FAKE-FFMPEG')
    }

    fr.uninstall = () => {
        globalThis.fetch = fetchBak
        cp.spawn = spawnBak
        fs.copyFileSync = copyBak
        WFfmpeg.ensureBins = ffBak
        fr.setEnv(bak)
        fs.rmSync(fdt, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }

    fr.reset = () => {
        fr.netCalls.length = 0
        fr.spawnCalls.length = 0
        fr.ffCalls.length = 0
        fr.outCalls.length = 0
        fr.ffMode = 'ok'
        fr.ffThrown = undefined
        fr.chunk = 0
        fr.onSpawn = null
    }

    return fr
}


export { createFakeRun }
