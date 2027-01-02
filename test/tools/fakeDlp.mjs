//假yt-dlp: 供主函數類測試(api-ensureBins、api-workFolder)取代真正之yt-dlp.exe(攔截child_process.spawn後改以node執行本檔)
//行為: 依yt-dlp之引數慣例解析-o(範本之%(ext)s代為副檔名, 相對路徑以工作目錄為準),先寫出下載中之.mp4.part檔,結束時改寫成.mp4假影片檔(另留一個中介檔,模擬合併前之分軌檔),並輸出數列進度到stdout,離開碼0
//模式(由url路徑末段決定): fail→留下.part與中介檔,於stderr輸出ERROR並以離開碼1結束; nofile→刪除.part且不寫輸出檔,離開碼0(模擬下載中被他人刪檔); image→輸出檔為.jpg而離開碼0(模擬yt-dlp對圖片不換容器); both→.jpg與.mp4皆有; 其餘→正常
//腳本: 環境變數FAKE_DLP_SCRIPT為JSON檔路徑時,依其{ out, err, code }輸出stdout、stderr與離開碼(code為0時照寫假影片檔),供測試給定任意之yt-dlp輸出; 另有hold為true者, 輸出後停在末段為end之閘門, 供測試令其不自行結束; 另有print(字串)者, 先寫入引數--print-to-file所指之檔(未給該引數者不寫)
//閘門: 環境變數FAKE_DLP_GATE有值時,寫完.part後建立`${FAKE_DLP_GATE}-<末段>.started`,待`${FAKE_DLP_GATE}-<末段>`出現才繼續(供測試令併行之呼叫確定同時在跑)
//字幕: 引數含--write-info-json或--load-info-json者為dwloadSubtitle之呼叫, 閘門之末段依序為sub1、sub2, 其後交test/tools/fakeDlpSub.mjs處理
//用法: node test/tools/fakeDlp.mjs -o <輸出檔名範本> ... -- <url>
//url須在--之後(規則R5: url以-開頭時不得被yt-dlp當成選項), 沒有--者視為呼叫端有選項注入之缺陷, 以離開碼2結束
import fs from 'fs'
import path from 'path'
import runFakeSub from './fakeDlpSub.mjs'


//waitGate, 有閘門時建立`<閘門>-<末段>.started`(內容為本行程之pid)並等待`<閘門>-<末段>`出現
async function waitGate(name) {
    if (!process.env.FAKE_DLP_GATE) {
        return
    }
    let fpGate = `${process.env.FAKE_DLP_GATE}-${name}`
    fs.writeFileSync(`${fpGate}.started`, String(process.pid))
    let tEnd = Date.now() + 60000
    while (!fs.existsSync(fpGate)) {
        if (Date.now() > tEnd) {
            console.error('ERROR: fake yt-dlp waited for the gate too long')
            process.exit(3)
        }
        await new Promise((resolve) => setTimeout(resolve, 20))
    }
}


let args = process.argv.slice(2)
if (args.includes('--write-info-json') || args.includes('--load-info-json')) {
    await waitGate(args.includes('--write-info-json') ? 'sub1' : 'sub2')
    runFakeSub(args)
    process.exit(0)
}
let iSep = args.indexOf('--')
if (iSep < 0 || iSep !== args.length - 2) {
    console.error('ERROR: [fake] url must be the only argument after "--"')
    process.exit(2)
}
let url = args[iSep + 1]
let i = args.indexOf('-o')
let fpBase = args[i + 1].replace('.%(ext)s', '')
let fpOut = `${fpBase}.mp4`
let mode = url.split('/').pop()

//下載中之檔
fs.mkdirSync(path.dirname(fpOut), { recursive: true })
fs.writeFileSync(`${fpOut}.part`, 'FAKE-PART')

//閘門
await waitGate(mode)

//中介檔, yt-dlp正常會自行刪除, 此處刻意留下以驗證呼叫結束時是整個工作夾被刪, 而非只刪輸出檔
fs.writeFileSync(`${fpBase}.f137.mp4`, 'FAKE-STREAM')

if (mode === 'fail') {
    console.error('ERROR: [fake] intentional failure of the fake yt-dlp')
    process.exit(1)
}
fs.rmSync(`${fpOut}.part`, { force: true })
if (process.env.FAKE_DLP_SCRIPT) {
    let sc = JSON.parse(fs.readFileSync(process.env.FAKE_DLP_SCRIPT, 'utf8'))
    let iPrint = args.indexOf('--print-to-file')
    if (typeof sc.print === 'string' && iPrint >= 0) {
        fs.writeFileSync(args[iPrint + 2], sc.print)
    }
    if (sc.code === 0) {
        fs.writeFileSync(fpOut, `FAKE-MP4 ${url}`)
    }
    await new Promise((resolve) => process.stderr.write(sc.err, resolve))
    await new Promise((resolve) => process.stdout.write(sc.out, resolve))
    if (sc.hold === true) {
        await waitGate('end')
    }
    process.exit(sc.code)
}
if (mode === 'image' || mode === 'both') {
    fs.writeFileSync(`${fpBase}.jpg`, 'FAKE-JPG')
}
if (mode !== 'image' && mode !== 'nofile') {
    fs.writeFileSync(fpOut, `FAKE-MP4 ${url}`)
}
console.log('[download]  50.0% of   10.00MiB at    1.00MiB/s ETA 00:05')
console.log('[download] 100% of   10.00MiB in 00:00:10 at 1.00MiB/s')
