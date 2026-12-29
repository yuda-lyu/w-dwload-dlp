import fs from 'fs'
import os from 'os'
import path from 'path'
import process from 'process'
import get from 'lodash-es/get.js'
import size from 'lodash-es/size.js'
import sumBy from 'lodash-es/sumBy.js'
import each from 'lodash-es/each.js'
import every from 'lodash-es/every.js'
import isArray from 'lodash-es/isArray.js'
import isPlainObject from 'lodash-es/isPlainObject.js'
import genID from 'wsemi/src/genID.mjs'
import now2strp from 'wsemi/src/now2strp.mjs'
import sep from 'wsemi/src/sep.mjs'
import strright from 'wsemi/src/strright.mjs'
import strdelright from 'wsemi/src/strdelright.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isnum from 'wsemi/src/isnum.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isErr from 'wsemi/src/isErr.mjs'
import cint from 'wsemi/src/cint.mjs'
import cdbl from 'wsemi/src/cdbl.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import getDiagSecrets from 'wsemi/src/getDiagSecrets.mjs'
import evem from 'wsemi/src/evem.mjs'
import evEmit from 'wsemi/src/evEmit.mjs'
import execProcess from 'wsemi/src/execProcess.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsReadText from 'wsemi/src/fsReadText.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'
import fsCopyFileSafe from 'wsemi/src/fsCopyFileSafe.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsDeleteFolder from 'wsemi/src/fsDeleteFolder.mjs'
import fsDeleteFolderSafe from 'wsemi/src/fsDeleteFolderSafe.mjs'
import WFfmpeg from 'w-ffmpeg'
import ensureBins from './ensureBins.mjs'
import parseDlpError from './parseDlpError.mjs'
import pickSubTrack from './pickSubTrack.mjs'
import parseSubJson3 from './parseSubJson3.mjs'


//fnExeDlp, fnExeFfmpeg, 外部執行檔名稱(清單bin/manifest.json與w-ffmpeg之清單所載)
let fnExeDlp = 'yt-dlp.exe'
let fnExeFfmpeg = 'ffmpeg.exe'

//msStaleWork, 殘留工作夾之判定時間(ms)
//每次呼叫皆在自己之工作夾內作業, 結束時(成功或失敗)即刪除, 逾此時間仍存在者必為行程崩潰或被強制結束所遺留, 於之後任一次呼叫開始時刪除;
//取24小時是因其遠大於一般下載耗時, 使併行中之他呼叫(其工作夾修改時間較新)不致被誤刪, 又不令殘留檔久佔硬碟
let msStaleWork = 24 * 60 * 60 * 1000

//reWork, 工作夾名稱格式, 須與mkIdWork產生者一致; 清除殘留時只認此格式之資料夾, 不動os.tmpdir()/w-dwload-dlp/下的其他東西
let reWork = /^\d{14}-[0-9A-Za-z]{6}$/

//fnAny, yt-dlp輸出檔名之前綴; 工作夾已唯一(每次調用1個), 夾內檔名固定即可
//yt-dlp之-o會展開%(欄位)s、%環境變數%與$環境變數, 故引數內一律只給相對檔名, 工作夾改以子行程之工作目錄(cwd)指定, 暫存夾路徑含%或$者才不會被改寫(規則R3)
let fnAny = 'dl'

//argsBase, 兩入口每次執行yt-dlp共用之引數
//--ignore-config, 不讀使用者之yt-dlp設定檔(%APPDATA%、使用者資料夾、工作目錄與執行檔旁), 否則其內之--simulate、--no-progress等會改變本套件之行為(規則R8)
//--encoding utf-8, yt-dlp於Windows預設以系統字碼頁輸出, 與execProcess預設之utf-8解碼不符, 致路徑與系統錯誤訊息之中文成亂碼
let argsBase = ['--ignore-config', '--newline', '--no-playlist', '--encoding', 'utf-8']

//MSG_PROG, opt.funProg失敗時印出之固定訊息
const MSG_PROG = '[w-dwload-dlp] opt.funProg threw or rejected: the download is not affected, and only the first failure is reported'


function isWindows() {
    return process.platform === 'win32'
}


//isNonBlankStr, 是否為非空白之原始字串(去除前後空白後不為空); url(交給spawn)與opt.langs之各語言共用
function isNonBlankStr(v) {
    return isestr(v) && v.trim() !== ''
}


//strExeNotReady, 取得外部執行檔失敗時reject之字串(既有契約為字串, 不改型別): 首行為[exeNotReady]與處置, 次行為錯誤碼與說明
//訊息不帶路徑、sha256、網址與大小(輸入參數之檢測機制V20): 離線缺檔(E_OFFLINE_MISSING)時次行只含缺哪些檔之檔名與固定說明(離線準備請呼叫ensureBins()並讀err.missing[]取得放置位置), 其餘錯誤碼沿用ensureBins之說明(固定詞彙, 不含值)
//說明只取Error之字串訊息, 其餘(非Error、訊息為空或非字串、讀取拋錯)只輸出錯誤碼; 不用getErrorMessage: 它對訊息讀不到或為物件之Error回其欄位之JSON、對訊息為空而有cause者回cause之訊息(實測), 會帶出路徑等值
function strExeNotReady(what, err) {
    let code = get(err, 'code', 'E_ENSURE_BINS')
    let head = `[exeNotReady] can not prepare ${what}, check the network, or see the README (external executables) for W_BIN_CACHE, W_BIN_MIRROR and W_BIN_OFFLINE`
    if (code === 'E_OFFLINE_MISSING') {
        let names = []
        each(get(err, 'missing', []), (v) => {
            let nm = get(v, 'name', '')
            if (isestr(nm)) {
                names.push(nm)
            }
        })
        return `${head}\n${code} offline: ${names.length > 0 ? names.join(', ') : 'the file(s)'} not in the cache or the mirror; to prepare offline, call ensureBins() (of this package for yt-dlp.exe, of w-ffmpeg for ffmpeg.exe) and read err.missing[] for where to put the file(s)`
    }
    let msg = ''
    try {
        let m = isErr(err) ? err.message : ''
        if (isestr(m)) {
            msg = m
        }
    }
    catch (e) {}
    return `${head}\n${code} ${msg}`.trimEnd()
}


//strFsError, 檔案操作失敗之次行(V20): 有錯誤碼者一律為`operation failed (code <碼>)`, 無錯誤碼者用wsemi之固定說明; 皆不含路徑
function strFsError(err) {
    let code = get(err, 'code')
    return isestr(code) ? `operation failed (code ${code})` : getErrorMessage(err)
}


//mkLines, 把分段到達之輸出以整列(去除前後空白, 略過空列)交給funLine: put(文字)收一段, 未以換行結尾之部分留待下一段; end()於輸出結束時交出最後未換行之一列
//子行程之輸出可在任一處被切開, 不緩衝則半列會被當成一列解析(進度列缺片段資訊、format(s):列缺格式), 致進度錯誤
function mkLines(funLine) {
    let rest = ''
    let give = (l) => {
        l = l.trim()
        if (l !== '') {
            funLine(l)
        }
    }
    let put = (s) => {
        let ls = `${rest}${s}`.split('\n')
        rest = ls.pop()
        ls.forEach(give)
    }
    let end = () => {
        give(rest)
        rest = ''
    }
    return { put, end }
}


//targets, 同一行程內下載中之各輸出位置, 鍵為實際位置, 值為{ last: 最後一次調用之序號, n: 尚未結束之調用數 }; seqCall, 調用序號
let targets = new Map()
let seqCall = 0

//enterTarget, 登記1次以fp(絕對路徑)為輸出之調用: isLatest()回傳是否為該位置最後開始之調用, leave()於調用結束時註銷(該位置已無調用者即移除紀錄)
//呼叫端逾時後重試時, 先前之調用仍在下載, 若較晚完成會蓋掉較新之結果, 故就位前須以isLatest確認; 位置取實際位置(連結、8.3短名與大小寫不同之寫法視為同一處), 無法取得者用絕對路徑
function enterTarget(fp) {
    let key = (fsRealPath(fp) || fp).toLowerCase() //Windows檔名不分大小寫
    let t = targets.get(key) || { last: 0, n: 0 }
    seqCall += 1
    let seq = seqCall
    t.last = seq
    t.n += 1
    targets.set(key, t)
    let isLatest = () => {
        return t.last === seq
    }
    let leave = () => {
        t.n -= 1
        if (t.n === 0) {
            targets.delete(key)
        }
    }
    return { isLatest, leave }
}


//placeOutput, 把工作夾內之輸出檔複製到fp, 回傳wsemi之結果物件; 以同夾暫存檔寫完再改名取代(fsCopyFileSafe), 失敗或中斷時既有之fp不變
//fp為指向檔案之符號連結者寫入其實際位置(連結不變, fsCopyFileSafe不寫入連結); 懸空連結不建立其目標, 由fsCopyFileSafe回報失敗
function placeOutput(fpSrc, fp) {
    let isLink = false
    try {
        isLink = fs.lstatSync(fp).isSymbolicLink()
    }
    catch (err) {}
    let fpTar = isLink && fsIsFile(fp, { followLink: true }) ? (fsRealPath(fp) || fp) : fp
    return fsCopyFileSafe(fpSrc, fpTar)
}


//findOutput, 於工作夾找本次下載之結果檔名: 前綴為fnAny而其後只有1個副檔名者(分軌檔dl.f137.mp4、下載中dl.mp4.part、轉檔中dl.temp.mp4皆不符), 有mp4者取mp4; 無則回傳空字串
function findOutput(fdWork) {
    let names = []
    try {
        names = fs.readdirSync(fdWork)
    }
    catch (err) {} //工作夾於下載中被他人刪除等, 視為找不到
    names = names.filter((v) => {
        return v.startsWith(`${fnAny}.`) && v.split('.').length === 2
    })
    return names.find(isMp4Name) || names[0] || ''
}


function isMp4Name(fn) {
    return fn.toLowerCase().endsWith('.mp4')
}


function mkIdWork() {
    return `${now2strp()}-${genID(6)}`
}


//cleanStaleWork, 刪除fdRoot下修改時間逾msStaleWork之工作夾(僅名稱符合reWork之資料夾, 不跟進連結), 任何失敗(fdRoot不存在、他行程同時在刪、刪不掉)皆忽略, 不影響本次呼叫
function cleanStaleWork(fdRoot) {
    let vs = []
    try {
        vs = fs.readdirSync(fdRoot, { withFileTypes: true })
    }
    catch (err) {
        return
    }
    let tNow = Date.now()
    each(vs, (v) => {
        if (!v.isDirectory() || !reWork.test(v.name)) {
            return
        }
        let fd = path.join(fdRoot, v.name)
        try {
            if (tNow - fs.statSync(fd).mtimeMs > msStaleWork) {
                fsDeleteFolder(fd) //不檢查錯誤, 刪不掉者留待之後的呼叫
            }
        }
        catch (err) {}
    })
}


//runInWork, 於本次調用專用之工作夾內執行fun(fdWork), 結束時(成功或失敗)刪除工作夾; WDwloadDlp與dwloadSubtitle共用, 工作夾之建名、刪除、殘留清理各僅1處(規則R3)
async function runInWork(fun) {

    //fdRoot, 各次調用之工作夾的上層夾, 執行檔位於內容定址之快取夾(由清單校驗, 可能共用或唯讀), 故資料交換檔改寫作業系統暫存夾, 不寫執行檔所在夾
    let fdRoot = path.join(os.tmpdir(), 'w-dwload-dlp')
    // console.log('fdRoot', fdRoot)

    //cleanStaleWork, 先清除崩潰殘留之舊工作夾
    cleanStaleWork(fdRoot)

    //fdWork, 本次調用專用之工作夾, 不與其他調用共用, 故併行調用不會互相清掉對方下載中之檔; 作為yt-dlp行程之工作目錄, 須先建立
    let fdWork = path.join(fdRoot, mkIdWork())
    // console.log('fdWork', fdWork)

    try {
        let rc = fsCreateFolder(fdWork)
        if (rc.error !== undefined) {
            return Promise.reject(`[workFolderFailed] can not create the work folder under the temporary folder of the system, check whether the folder that TEMP names exists and is writable\n${strFsError(rc.error)}`)
        }
        return await fun(fdWork)
    }
    finally {

        //刪除工作夾(含中介檔與失敗時的殘檔), 暫時被占用(例如防毒掃描)時重試, 仍刪不掉則忽略並留待之後調用的殘留清理, 不可讓清理失敗蓋過本次調用的結果
        //wsemi 1.9.90起之fsDeleteFolderSafe為同步, 回傳結果物件而不拋錯, 故不接.catch(對結果物件呼叫即拋TypeError)亦不檢查結果;
        //沿用預設retries 3: 僅占用類錯誤才重試, 重試前之同步等待合計至多0.3秒(期間阻塞事件迴圈), 換取不遺留工作夾
        fsDeleteFolderSafe(fdWork)

    }

}


/**
 * 下載video檔案，存為mp4，核心調用yt-dlp，只能用於Windows作業系統
 *
 * yt-dlp: https://github.com/yt-dlp/yt-dlp
 *
 * yt-dlp.exe與ffmpeg.exe不含於npm包，首次調用時經ensureBins依清單之SHA-256與大小校驗後取得(快取、鏡像或GitHub)，安裝時不下載；
 * 部署前可預先調用WDwloadDlp.ensureBins()(yt-dlp.exe)與WFfmpeg.ensureBins()(ffmpeg.exe，見w-ffmpeg)，
 * 離線與內網之用法(W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE)見README〈外部執行檔〉；
 * 每次調用在作業系統暫存夾(os.tmpdir())下之w-dwload-dlp夾內，以時間加隨機id命名專用之工作夾內作業(下載、合併、轉檔之中介檔皆在其內)，結束時(成功或失敗)刪除該夾，結果檔複製到fp，
 * 故fp不同之多個調用可併行互不影響，不寫執行檔所在夾，也不切換工作路徑；每次調用開始時另刪除w-dwload-dlp/下修改時間逾24小時之殘留工作夾(行程崩潰或被強制結束所遺)
 *
 * 結果檔一律為mp4：來源為其他容器(例如webm)者由ffmpeg換容器，不重新編碼，無法換者以[remuxFailed] reject；
 * 就位時先於fp之同夾寫入暫存檔再改名取代，失敗或中斷時既有之fp不變；
 * 同一行程內有較晚開始而fp為同一位置之調用時(例如逾時後重試)，較早之調用不寫入fp並以[superseded] reject，不論較晚之調用是否成功；不同行程之間不協調；
 * 不讀使用者之yt-dlp設定檔
 *
 * @param {String} url 輸入網址字串，不得為空白，支援網站種類詳見yt-dlp；以-開頭之字串亦視為網址，不會被當成yt-dlp選項
 * @param {String} fp 輸入儲存video(*.mp4)檔案路徑字串，須為可寫入之檔案路徑(不得為空白、含空字元、以路徑分隔字元結尾、為根或磁碟根，檔名不得為Windows保留名或含其不允許之字元，各層資料夾名不得為Windows保留名或以點、空白結尾)，於下載前檢測，不檢查存在與權限
 * @param {Object} [opt={}] 輸入設定物件，須為一般物件，只讀其自有屬性，非一般物件視為未給，預設{}
 * @param {Function} [opt.funProg=null] 輸入回傳進度函數，傳入參數為prog代表進度百分比、nn代表當前已下載ts檔案數量、na代表全部須下載ts檔案數量，影音分軌者nn與na為已開始下載之各軌之和(故na可能於下一軌開始時增加，prog不倒退)，無片段資訊時nn為百分比、na為100；不影響下載：拋錯或回傳之Promise被拒時，下載與其後之回報照常，每次下載只以console.log印出第1次之失敗(固定訊息，附遮蔽後之原錯誤)，故不能以拋錯中止下載；非函數或讀取拋錯者視為未給，預設null
 * @param {Boolean} [opt.debug=false] 輸入是否於opt.funProg為非預期之輸入時輸出警告，須為true才生效，警告不含傳入之值，同一行程只警告一次，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給則用console.warn，預設null
 * @returns {Promise} 回傳Promise，resolve回傳成功訊息，reject回傳錯誤訊息字串，首行固定為`[代碼] 說明與處置`供調用方判斷錯誤類型，代碼可為osNotSupported、invalidUrl、invalidFp、exeNotReady、workFolderFailed、outputNotFound、remuxFailed、superseded、copyFailed，以及yt-dlp執行失敗時由parseDlpError分類之unsupportedUrl、unavailable、botCheck、remuxFailed、sslFailed、dnsFailed、connectFailed、http403、http404、httpError、dlpFailed、execFailed；次行起為細節，yt-dlp執行失敗時依序為下載進度(有fragment資訊時)與yt-dlp之ERROR、WARNING原文，其餘只含固定詞彙與錯誤碼，不含路徑與檔案內容
 * @example
 * import fs from 'fs'
 * import WDwloadDlp from './src/WDwloadDlp.mjs'
 *
 * async function test() {
 *
 *     //url
 *     let url = `https://www.youtube.com/watch?v=jfXg5ZslKg4` //youtube mp4
 *     // let url = `https://www.youtube.com/watch?v=fTk0mc946dk` //youtube webm
 *     // let url = `https://www.youtube.com/watch?v=lKoCiBVKQaQ` //youtube webm
 *     // let url = `https://www.bilibili.com/video/BV1JZ421x7q8/?spm_id_from=333.1073.channel.secondary_floor_video.click` //bilibili
 *     // let url = `https://ooo.mp4` //直接提供mp4檔
 *     // let url = `https://cdn.jsdelivr.net/npm/w-demores/res/video/aigen_hls/playlist.m3u8`
 *
 *     //fp
 *     let fp = './test.mp4'
 *
 *     //funProg
 *     let funProg = (prog, nn, na) => {
 *         console.log('prog', `${prog.toFixed(2)}%`, nn, na)
 *     }
 *
 *     //WDwloadDlp
 *     await WDwloadDlp(url, fp, {
 *         funProg,
 *     })
 *
 *     //len
 *     let len = fs.statSync(fp).size
 *     console.log('len', len)
 *
 *     console.log('done:', fp)
 * }
 * test()
 *     .catch((err) => {
 *         console.log('catch', err)
 *     })
 * // prog 0.49% 1 99
 * // prog 5.05% 4 99
 * // ...
 * // prog 99.00% 98 99
 * // prog 100.00% 99 99
 * // len 22394508
 * // done: ./test.mp4
 *
 */
async function WDwloadDlp(url, fp, opt = {}) {

    //isWindows
    if (!isWindows()) {
        return Promise.reject('[osNotSupported] operating system is not windows')
    }

    //check
    if (!isNonBlankStr(url)) {
        return Promise.reject('[invalidUrl] url is not an effective string')
    }

    //check, fp於取得執行檔與下載之前檢測, 否則無效者要等整部影片下載完才於複製時失敗
    //先檢測原字串(path.resolve會去除結尾之分隔字元等), 再以絕對路徑檢測Windows上其他程式無法開啟之名稱(含工作目錄之各段); 其後一律使用該絕對路徑, 不受下載期間切換工作目錄影響
    let errFp = chkPath(fp, 'fp', { file: true, nonBlank: true })
    let fpAbs = errFp === '' ? path.resolve(fp) : ''
    if (errFp === '') {
        errFp = chkPath(fpAbs, 'fp', { file: true, nonBlank: true, winName: true })
    }
    if (errFp !== '') {
        return Promise.reject(`[invalidFp] ${errFp}`)
    }

    //funProg, 只讀opt之自有屬性且只讀1次, 非函數或讀取拋錯者視為未給(null); 列於keys使其先於opt.debug被讀; 於必給參數之檢測後才讀(同dwloadSubtitle), 使無效之呼叫不讀opt亦不警告
    let rd = getOptReader('w-dwload-dlp WDwloadDlp', opt, { keys: ['funProg'] })
    let funProg = rd('funProg', null, isfun, 'a function', 'none')

    //target, 於檢測後、任何等待之前登記, 使序號即調用之先後
    let target = enterTarget(fpAbs)
    try {
        return await dwloadToTarget(url, fpAbs, target, funProg)
    }
    finally {
        target.leave()
    }

}


//dwloadToTarget, 取得執行檔後於本次之工作夾內下載, 並就位至fp(絕對路徑)
async function dwloadToTarget(url, fp, target, funProg) {
    let errTemp = null

    //fpExeDlp, fpExeFfmpeg, 經ensureBins取得yt-dlp.exe與ffmpeg.exe(快取、鏡像或GitHub, 皆依清單校驗), 首次使用才下載, 離線與內網之用法見README〈外部執行檔〉
    // fpExeDlp = `"${fpExeDlp}"` //用雙引號包住避免路徑有空格 //execProcess預設使用spawn不須雙引號括住
    //ffmpeg.exe由w-ffmpeg取得(其清單與快取), 須經WFfmpeg.ensureBins呼叫, 不可把w-ffmpeg之src/ensureBins.mjs打包進來(其套件根會指到本套件)
    let fpExeDlp = ''
    let fpExeFfmpeg = ''
    try {
        let binsDlp = await ensureBins({ names: fnExeDlp })
        fpExeDlp = binsDlp[fnExeDlp]
        let binsFfmpeg = await WFfmpeg.ensureBins({ names: fnExeFfmpeg })
        fpExeFfmpeg = binsFfmpeg[fnExeFfmpeg]
    }
    catch (err) {
        errTemp = strExeNotReady('yt-dlp.exe or ffmpeg.exe', err)
        return Promise.reject(errTemp)
    }
    // console.log('fpExeDlp', fpExeDlp)
    // console.log('fpExeFfmpeg', fpExeFfmpeg)

    return runInWork((fdWork) => {
        return dwloadInWork(url, fp, target, funProg, fpExeDlp, fpExeFfmpeg, fdWork)
    })

}


//dwloadInWork, 於工作夾fdWork內執行yt-dlp下載, 並把結果檔就位至fp; 不負責建立與刪除工作夾
async function dwloadInWork(url, fp, target, funProg, fpExeDlp, fpExeFfmpeg, fdWork) {

    //emitProg, 回報進度: funProg(入口已限定為函數或null)拋出任何值或回傳之Promise被拒皆由evEmit攔下, 不影響下載與其後之回報(規則R9); 每次下載只印第1次之失敗, 所附之原錯誤經遮蔽(url整串與其查詢值)
    let diag = getDiag({ logDetail: true }, { secrets: () => getDiagSecrets({ urls: url }, { queryValues: 'all' }) })
    let told = false
    let funError = (err) => {
        if (!told) {
            told = true
            diag(MSG_PROG, undefined, () => err)
        }
    }
    let ev = evem()
    if (funProg !== null) {
        ev.on('prog', (...args) => funProg(...args))
    }
    let emitProg = (...args) => {
        evEmit(ev, 'prog', args, { funError })
    }

    let fmts = []
    // let mode = 'mp4' //default
    let dn = 0 //default
    let da = 1 //default
    // let bdl = false
    let nnPre = 0
    let progPre = 0 //前次回報之prog取整數
    let bFrag = false //是否已取得fragment資訊
    let nn = 0
    let nnTotal = 100 //default
    let naf = 0 //全部須下載fragment(ts)數量, 為已知各軌之和, 0代表尚未取得
    let nnf = 0 //當前已下載fragment(ts)數量, 為各軌之和
    let prog = 0

    //tracks, 各軌(影音分軌者為多軌)之fragment數, 依下載先後, 每項為{ dn: 所屬階段(0為尚無進度列), na: 該軌全部數量(0為尚未取得), nn: 該軌已下載數量 }; 軌數不逾階段數da
    let tracks = []
    let addTrack = (na) => {
        tracks.push({ dn: 0, na, nn: 0 })
    }

    let parseLine = (msg) => {
        // console.log('parseLine', msg)

        //s
        let s = sep(msg, ' ')
        // console.log('s', s)

        //stdout分不同frag之進度:
        // stdout [download]   4.0% of ~   6.17MiB at   99.52KiB/s ETA Unknown (frag 1/99)
        // stdout [download]   2.4% of ~  12.36MiB at  262.95KiB/s ETA Unknown (frag 1/99)
        // stdout [download]   1.0% of ~  29.18MiB at  262.95KiB/s ETA Unknown (frag 2/99)
        // stdout [download]   3.0% of ~   9.74MiB at  329.58KiB/s ETA Unknown (frag 2/99)
        // stdout [download]   3.1% of ~   9.77MiB at  329.58KiB/s ETA Unknown (frag 2/99)

        //stdout無frag之進度:
        // stdout [download]   0.0% of  153.09MiB at    1.43MiB/s ETA 01:49
        // stdout [download]   0.1% of  153.09MiB at    1.41MiB/s ETA 01:48
        // stdout [download]   0.2% of  153.09MiB at    1.75MiB/s ETA 01:27
        // stdout [download]   0.3% of  153.09MiB at    2.43MiB/s ETA 01:02
        // stdout [download]   0.7% of  153.09MiB at    2.75MiB/s ETA 00:55

        //fmts
        if (msg.indexOf('format(s):') >= 0) {
            let ss = sep(msg, 'format(s):')
            let ss1 = get(ss, 1, '')
            fmts = sep(ss1, '+')
            // console.log('fmts', fmts)
            da = Math.max(size(fmts), 1)
            // console.log('da', da, fmts, msg)
        }

        //自動更新fmts, 並將size(fmts)視為階段數
        if (size(fmts) > 0) {
            let _kfmt = -1
            // let _fmt = ''
            each(fmts, (fmt, kfmt) => {
                if (msg.indexOf(`.f${fmt}.`) >= 0) {
                    _kfmt = kfmt
                    // _fmt = fmt
                }
            })
            let _dn = _kfmt + 1
            if (dn < _dn) {
                dn = _dn
                // console.log('_kfmt', _kfmt, '_fmt', _fmt)
                // console.log('dn', dn, 'da', da)
            }
        }

        //自動更新tracks, 優先由hlsnative(m3u8)或dashsegments於每軌開始時所報之總片段數取得, 例如 [hlsnative] Total fragments: 37
        if (msg.indexOf('Total fragments:') >= 0 && tracks.length < da) {
            let ss = sep(msg, 'Total fragments:')
            let _naf = get(ss, 1, '')
            if (isnum(_naf)) {
                _naf = cint(_naf)
                if (_naf > 0) {
                    addTrack(_naf)
                }
            }
        }

        //nf, nfa, 由進度列取得當前fragment序號與該列所報之總fragment數, 例如 (frag 82/99)
        let nf = -1
        let nfa = 0
        if (msg.indexOf('(frag') >= 0) {
            let ss = sep(msg, '(frag')
            let ss1 = get(ss, 1, '')
            ss1 = ss1.replaceAll(')', '')
            let nnna = sep(ss1, '/')
            let _nf = get(nnna, 0, '')
            let _nfa = get(nnna, 1, '')
            if (isnum(_nf)) {
                nf = cint(_nf)
            }
            if (isnum(_nfa)) {
                _nfa = cint(_nfa)
                if (_nfa > 0) {
                    nfa = _nfa
                }
            }
        }

        //更新dn, 補救單一format時輸出檔名不帶.f<fmt>.標記致dn恆為0之情形,
        //單一format涵蓋m3u8走hlsnative(檔名如xxx.mp4)與直接下載mp4(檔名如xxx.mp4),
        //只要出現下載進度列(有ETA或有frag)即視為已進入第1階段
        if (dn === 0) {
            if (msg.indexOf(' ETA ') >= 0 || nf >= 0) {
                dn = 1
            }
        }

        //更新當前軌(最後1軌)之已下載數量, 取最大值使其單調遞增; 未報總片段數之軌由進度列認出: 尚無任何軌, 或階段已不同於當前軌者, 為新的1軌
        if (nf >= 0) {
            let t = tracks[tracks.length - 1]
            if (tracks.length < da && (!t || (t.dn > 0 && t.dn !== dn))) {
                addTrack(0)
                t = tracks[tracks.length - 1]
            }
            t.dn = dn
            if (t.na === 0) {
                t.na = nfa
            }
            if (nf > t.nn) {
                t.nn = nf
            }
        }

        //naf, nnf, 各軌累加
        naf = sumBy(tracks, 'na')
        nnf = sumBy(tracks, 'nn')

        //prog
        let _prog = 0
        if (nfa > 0) {

            //有frag資訊時直接以fragment比例為準, 不採該列所報之百分比,
            //因該百分比是當前單一fragment之估計值, 會出現59.1%後又降為54.4%之跳動,
            //以其為準會令進度瞬間衝頂而後續全被單調遞增檢核擋掉
            _prog = nf / nfa * 100

        }
        else {

            //無frag時取列首百分比, 例如 [download]  24.8% of  29.28MiB at 2.08MiB/s ETA 00:10
            //或階段完成列, 例如 [download] 100% of 45.39MiB in 00:00:06 at 6.54MiB/s
            let s1 = get(s, 1, '')
            if (strright(s1, 1) === '%') {
                _prog = cdbl(strdelright(s1, 1))
                // console.log('_prog(ori)', _prog)
            }

        }

        //依照階段重算_prog
        if (dn > 0) {

            //rDif, rPre
            let rDif = 1 / da
            let pPre = ((dn - 1) / da) * 100
            // console.log('dn', dn)
            // console.log('da', da)
            // console.log('pPre', pPre)
            // console.log('rDif', rDif)

            //計算分階段值
            _prog = rDif * _prog + pPre
            // console.log('_prog(stage)', _prog)

        }
        else {
            //尚未進入任何下載階段
            _prog = 0
        }

        //最高99%, 因可能還有轉檔(例如webm轉mp4或FixupM3u8), 故最後100%改由最後完成階段觸發
        _prog *= 0.99
        // console.log('_prog(99%)', _prog)

        //update nnTotal, 須於下方單調遞增檢核之前更新, 否則進度未推進時將停在預設值,
        //致結尾之funProg(100, nnTotal, nnTotal)回報錯誤的na
        if (naf > 0) {
            if (da > 1 && !bFrag) {
                //前1軌無fragment資訊(nn為百分比)而本軌起有, nn改為fragment數, 前值不再可比
                nnPre = 0
            }
            bFrag = true
            nnTotal = naf
        }

        //update
        if (prog < _prog) {
            prog = _prog
        }
        else {
            return
        }
        // console.log('prog(now)', prog)

        //update nn
        if (naf > 0) {
            //有fragment資訊時直接以各軌之fragment序號累加為已下載數量, 語義同JSDoc所述之已下載ts檔案數量
            nn = nnf
        }
        else {
            //無fragment資訊時以百分比換算
            nn = cint(prog / 100 * nnTotal)
        }
        // console.log('nn', nn, 'nnTotal', nnTotal)

        //check, 若nn沒有>nnPre則視為不需要觸發funProg, 減少切太細導致高頻觸發
        //多軌而有軌無fragment資訊者, 下載該軌時nn不變, 改以百分比之整數有增加為準, 否則該軌期間皆無回報
        let progInt = cint(prog)
        if (nn <= nnPre && !(da > 1 && naf > 0 && progInt > progPre)) {
            return
        }

        //emitProg
        // console.log('prog', nn, nnTotal, prog)
        emitProg(prog, nn, nnTotal)

        //update
        nnPre = nn
        progPre = progInt

    }

    //outLines, stdout以整列解析: 每次收到者可能為多列, 亦可能於列中或多位元組字元中切開(後者由execProcess接好)
    let outLines = mkLines(parseLine)

    //stderr, yt-dlp之ERROR與WARNING皆輸出於stderr, 收集供失敗時提取錯誤; 全部收齊後才由parseDlpError分列, 故不受切開之位置影響
    let stderr = ''
    let cbStderr = (msg) => {
        stderr += msg
    }

    //cmdDl
    //-o, 帶副檔名之範本使yt-dlp寫出之檔名反映其實際容器; --merge-output-format, 影音分軌者合併為mp4; --remux-video, 單一格式而非mp4者換為mp4(只換容器, 不重新編碼), 已為mp4者不動
    //--, 其後一律視為網址; url以-開頭時(例如'--version'、'--exec=...')若不隔開會被yt-dlp當成選項(選項注入), 故url須置於--之後
    let cmdDl = [...argsBase, '-o', `${fnAny}.%(ext)s`, '--merge-output-format', 'mp4', '--remux-video', 'mp4', '--ffmpeg-location', fpExeFfmpeg, '--', url] //execProcess預設使用spawn不須雙引號括住
    // console.log('cmdDl', cmdDl)

    //execProcess
    let raw = null
    await execProcess(fpExeDlp, cmdDl, { cwd: fdWork, cbStdout: outLines.put, cbStderr })
        .catch((err) => {
            raw = String(err)
        })
    outLines.end()

    //check, parseDlpError由stderr提取ERROR並分類, 不再回傳含大量進度列之完整輸出
    if (raw !== null) {
        return Promise.reject(parseDlpError(stderr, { raw, nnf, naf }))
    }

    //fnOut, 結果檔名
    let fnOut = findOutput(fdWork)
    if (fnOut === '') {
        return Promise.reject(`[outputNotFound] yt-dlp finished but the downloaded file can not be found, it may be removed during downloading\nexpected ${fnAny}.mp4 in the work folder of this call`)
    }

    //check, yt-dlp對圖片等不換容器而仍以離開碼0結束, 不可把非mp4之內容存為fp
    if (!isMp4Name(fnOut)) {
        return Promise.reject('[remuxFailed] the downloaded media can not be put into an mp4 container (only the container is changed, the media is not re-encoded)\nyt-dlp finished without changing the container')
    }

    //check, 緊接就位之前(其間無等待), 有較晚開始之同目標調用者不寫入
    if (!target.isLatest()) {
        return Promise.reject('[superseded] a later call of this process has the same fp, so the file of this call is not written')
    }

    //placeOutput
    let rc = placeOutput(path.join(fdWork, fnOut), fp)
    if (rc.error !== undefined) {
        return Promise.reject(`[copyFailed] can not copy the downloaded file to fp, check whether the folder exists and is writable\n${strFsError(rc.error)}`)
    }

    //emitProg
    emitProg(100, nnTotal, nnTotal)

    return 'ok'
}


//langsDef, opt.langs之預設值(沿用fetch-youtube-transcript技能之偏好序, 偏中文)
let langsDef = ['zh-TW', 'zh-Hant', 'zh', 'en']

//parseLangs, 讀取opt.langs, 種類為非空字串或非空字串之非空陣列(前後空白會去除, 去除後為空者視為非空字串以外); 未給、非預期之輸入或讀取拋錯者改用預設, 不改寫呼叫端之opt
//opt之讀取(只讀自有屬性、每鍵只讀1次)與opt.debug為true時之警告(每行程1次, 不含傳入之值)皆由getOptReader處理
function parseLangs(opt) {
    let langs = [...langsDef]

    //chkLangs, 陣列先複製, 檢測與取用皆為同一份副本, 通過才取代預設
    let chkLangs = (v) => {
        let vs = isArray(v) ? [...v] : [v]
        if (vs.length === 0 || !every(vs, isNonBlankStr)) {
            return false
        }
        langs = vs.map((s) => s.trim())
        return true
    }

    let rd = getOptReader('w-dwload-dlp dwloadSubtitle', opt, { keys: ['langs'] })
    rd('langs', null, chkLangs, 'a non-empty string or an array of non-empty strings', langsDef.join(','))

    return langs
}


//runDlp, 於工作夾cwd內執行yt-dlp, 成功回傳null, 失敗回傳parseDlpError分類後之錯誤訊息字串; execProcess不同步拋錯且reject皆為字串(含無法啟動子程序)
async function runDlp(fpExeDlp, args, cwd) {
    let errTemp = null

    //stderr, yt-dlp之ERROR與WARNING皆輸出於stderr, 收集供失敗時提取錯誤
    let stderr = ''
    let cbStderr = (msg) => {
        stderr += msg
    }

    //execProcess, 預設使用spawn不須雙引號括住; 不設逾時, 與WDwloadDlp相同(yt-dlp自有20秒之socket讀取逾時, 但對方持續少量送出資料時不會逾時, 見README〈下載字幕〉)
    await execProcess(fpExeDlp, args, { cwd, cbStderr })
        .catch((err) => {
            errTemp = parseDlpError(stderr, { raw: String(err) })
        })

    return errTemp
}


/**
 * 下載字幕(不下載影片)，核心調用yt-dlp，只能用於Windows作業系統，目前支援提供json3字幕軌之網站(YouTube)，不需瀏覽器與登入，也不需ffmpeg.exe
 *
 * 先取得影片資訊與字幕軌清單，依語言偏好挑選1軌後，再由yt-dlp下載該軌之json3字幕並解析；挑選規則見pickSubTrack：
 * 有手動字幕時只從手動字幕挑(任何語言之手動字幕皆優先於自動字幕)，否則從自動字幕挑，自動字幕中語言相符者先取非機器翻譯者
 *
 * yt-dlp.exe之取得、工作夾之建立與刪除皆與WDwloadDlp相同，併行調用互不影響；結果不寫檔，由呼叫端自行處理；
 * 與WDwloadDlp相同不設整體逾時：yt-dlp預設20秒無回應即放棄，但對方持續少量送出資料時可能無限等待，需要時請由呼叫端自行設定逾時；
 * YouTube對字幕下載會限流(HTTP 429，機器翻譯軌尤甚)，本函數不重試，reject為httpError，訊息含原文；要求登入以確認不是機器人者reject為botCheck
 *
 * @param {String} url 輸入單一影片之網址字串，播放清單或頻道頁網址將reject；以-開頭之字串亦視為網址，不會被當成yt-dlp選項
 * @param {Object} [opt={}] 輸入設定物件，須為一般物件，只讀其自有屬性，非一般物件視為未給，預設{}
 * @param {String|Array} [opt.langs=['zh-TW','zh-Hant','zh','en']] 輸入偏好語言，為非空字串或非空字串之非空陣列，逐一語言比對語言代碼(大小寫不分；每個語言先比完全相同，再比語言前綴，例如'zh'可中'zh-Hans'，皆不符才換下一個語言)，故前面語言之前綴相符優先於後面語言之完全相同，要讓'zh-Hant'優先於'zh'者須把'zh-Hant'放在前面；非預期之輸入改用預設
 * @param {Boolean} [opt.debug=false] 輸入是否於opt.langs為非預期之輸入時輸出警告，須為true才生效，警告不含傳入之值，同一行程只警告一次，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給則用console.warn，預設null
 * @returns {Promise} 回傳Promise，resolve回傳物件，含url、videoId、title、channel、uploadDate(YYYYMMDD)、durationString、description、language(所挑字幕軌之語言代碼)、languageName、kind('manual'為手動字幕，'asr'為自動字幕)、translated(是否為YouTube機器翻譯之布林值，無原文軌而無從判定者為false)、availableTracks(挑選範圍內之全部字幕軌，每項為{ languageCode, name, kind })、segments(字幕段落，每項為{ tMs, t, txt })、segmentsCount、plainText(各段落之txt以換行串接，不去除連續相同之行)、timestampedText；reject回傳錯誤訊息字串，首行固定為`[代碼] 說明與處置`，代碼可為osNotSupported、invalidUrl(非字串、空字串，或為播放清單、頻道頁)、exeNotReady、workFolderFailed、noSubtitle(無可用字幕軌)、outputNotFound、invalidOutput(輸出檔無法讀取、內容無法解析或無文字)，以及yt-dlp執行失敗時由parseDlpError分類者；次行起為細節，yt-dlp執行失敗時為其ERROR、WARNING原文，其餘只含固定詞彙與錯誤碼，不含路徑與檔案內容
 * @example
 * import fs from 'fs'
 * import WDwloadDlp from './src/WDwloadDlp.mjs'
 *
 * async function test() {
 *
 *     let url = `https://www.youtube.com/watch?v=TXcnAHNA0RU`
 *
 *     let r = await WDwloadDlp.dwloadSubtitle(url)
 *     console.log(r.language, r.kind, r.segmentsCount)
 *     console.log(r.segments[0])
 *
 *     fs.writeFileSync('./subtitle.json', JSON.stringify(r, null, 2), 'utf8')
 * }
 * test()
 *     .catch((err) => {
 *         console.log('catch', err)
 *     })
 * // zh-Hans manual 355
 * // { tMs: 133, t: '00:00', txt: '大家好，这里是最佳拍档，我是大飞' }
 *
 */
async function dwloadSubtitle(url, opt = {}) {

    //isWindows
    if (!isWindows()) {
        return Promise.reject('[osNotSupported] operating system is not windows')
    }

    //check, 只收原始字串(交給spawn), 且不得為空白
    if (!isNonBlankStr(url)) {
        return Promise.reject('[invalidUrl] url is not an effective string')
    }

    //langs
    let langs = parseLangs(opt)

    //fpExeDlp, 只下載字幕不須合併或轉檔, 故不取ffmpeg.exe
    let fpExeDlp = ''
    try {
        let binsDlp = await ensureBins({ names: fnExeDlp })
        fpExeDlp = binsDlp[fnExeDlp]
    }
    catch (err) {
        return Promise.reject(strExeNotReady('yt-dlp.exe', err))
    }

    return runInWork((fdWork) => {
        return dwloadSubtitleInWork(url, langs, fpExeDlp, fdWork)
    })

}


//dwloadSubtitleInWork, 於工作夾fdWork內執行yt-dlp取得影片資訊與字幕; 不負責建立與刪除工作夾
async function dwloadSubtitleInWork(url, langs, fpExeDlp, fdWork) {
    let errTemp = null

    //cmdCommon, 檔名皆為相對工作夾者(見fnAny)
    let cmdCommon = [...argsBase, '-o', fnAny, '--skip-download']

    //第1次執行, 取得影片資訊與字幕軌清單;
    //--flat-playlist使播放清單與頻道頁網址不逐一解析清單內之影片, --playlist-items 1再限制只列舉第1項(否則仍須逐頁列舉全部項目才得知是清單, 項目多者耗時), 兩者皆不影響單一影片;
    //--之後一律視為網址, 避免url以-開頭時被當成yt-dlp之選項
    errTemp = await runDlp(fpExeDlp, [...cmdCommon, '--write-info-json', '--flat-playlist', '--playlist-items', '1', '--', url], fdWork)
    if (errTemp) {
        return Promise.reject(errTemp)
    }

    //fpInfo
    let fnInfo = `${fnAny}.info.json`
    let fpInfo = path.join(fdWork, fnInfo)
    if (!fsIsFile(fpInfo)) {
        return Promise.reject('[outputNotFound] yt-dlp finished but the video information file can not be found')
    }

    //info, fsReadJson之錯誤為固定詞彙(加錯誤碼), 不含路徑與檔案內容; 有無失敗以error判定, 內容為null、0等時success照實
    let rInfo = fsReadJson(fpInfo)
    if (rInfo.error !== undefined) {
        return Promise.reject(`[invalidOutput] can not read or parse the video information file\n${getErrorMessage(rInfo.error)}`)
    }
    let info = rInfo.success
    if (!isPlainObject(info)) {
        return Promise.reject('[invalidOutput] the video information file is not an object')
    }

    //check playlist, 單一影片之_type為'video'(舊版可能無此欄); 播放清單為'playlist', 多影片頁面為'multi_video'
    let type = get(info, '_type')
    if (type !== undefined && type !== 'video') {
        return Promise.reject('[invalidUrl] url is a playlist or channel page, pass the url of a single video')
    }

    //pickSubTrack
    let picked = pickSubTrack(info, langs)
    if (picked === null) {
        return Promise.reject('[noSubtitle] video has no subtitle track in json3 format')
    }
    let { track, translated, tracks } = picked

    //第2次執行, 以已取得之影片資訊下載所挑之字幕軌(不重新解析影片); 字幕軌限定json3, 無json3之軌已於pickSubTrack排除(yt-dlp遇無json3者不報錯而改下載其他格式, 離開碼仍為0);
    //語言代碼已於pickSubTrack限定為英數字、底線與連字號, 作為--sub-langs之值(yt-dlp視為正規式)時只會精確比對該軌
    let flagWrite = track.kind === 'manual' ? '--write-subs' : '--write-auto-subs'
    errTemp = await runDlp(fpExeDlp, [...cmdCommon, '--load-info-json', fnInfo, flagWrite, '--sub-langs', track.languageCode, '--sub-format', 'json3'], fdWork)
    if (errTemp) {
        return Promise.reject(errTemp)
    }

    //fpSub
    let fpSub = path.join(fdWork, `${fnAny}.${track.languageCode}.json3`)
    if (!fsIsFile(fpSub)) {
        return Promise.reject('[outputNotFound] yt-dlp finished but the subtitle file can not be found')
    }

    //segments, fsReadText之錯誤同上
    let rSub = fsReadText(fpSub)
    if (rSub.error !== undefined) {
        return Promise.reject(`[invalidOutput] can not read the subtitle file\n${getErrorMessage(rSub.error)}`)
    }
    let segments = parseSubJson3(rSub.success)
    if (size(segments) === 0) {
        return Promise.reject('[invalidOutput] subtitle file can not be parsed or has no text')
    }

    return {
        url,
        videoId: get(info, 'id', ''),
        title: get(info, 'title', ''),
        channel: get(info, 'channel', ''),
        uploadDate: get(info, 'upload_date', ''),
        durationString: get(info, 'duration_string', ''),
        description: get(info, 'description', ''),
        language: track.languageCode,
        languageName: track.name,
        kind: track.kind,
        translated,
        availableTracks: tracks,
        segments,
        segmentsCount: segments.length,
        plainText: segments.map((s) => s.txt).join('\n'),
        timestampedText: segments.map((s) => `[${s.t}] ${s.txt}`).join('\n'),
    }
}


//ensureBins, 部署前預先取得yt-dlp.exe, 以靜態屬性掛於主函數(主檔為default匯出, 不加具名匯出); ffmpeg.exe由WFfmpeg.ensureBins取得
WDwloadDlp.ensureBins = ensureBins

//dwloadSubtitle, 下載字幕, 同上以靜態屬性掛於主函數
WDwloadDlp.dwloadSubtitle = dwloadSubtitle


export default WDwloadDlp
