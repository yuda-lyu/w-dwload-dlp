# w-dwload-dlp
A download tool for video.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-dwload-dlp.svg?style=flat)](https://npmjs.org/package/w-dwload-dlp) 
[![license](https://img.shields.io/npm/l/w-dwload-dlp.svg?style=flat)](https://npmjs.org/package/w-dwload-dlp) 
[![npm download](https://img.shields.io/npm/dt/w-dwload-dlp.svg)](https://npmjs.org/package/w-dwload-dlp) 
[![npm download](https://img.shields.io/npm/dm/w-dwload-dlp.svg)](https://npmjs.org/package/w-dwload-dlp) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-dwload-dlp.svg)](https://www.jsdelivr.com/package/npm/w-dwload-dlp)

## 定位

以yt-dlp下載影音串流與YouTube字幕之Windows工具

## 何時用 / 不適用

- 適用:依網址下載單一影音(`yt-dlp` 支援之網站與 HLS 串流)至指定檔案,影音分軌者合併為 mp4,並以回呼回報進度
- 適用:只取 YouTube 字幕(`WDwloadDlp.dwloadSubtitle`),不下載影片,不需瀏覽器與登入
- 適用:內網或離線部署:以快取或鏡像取得 `yt-dlp.exe` 與 `ffmpeg.exe`(見〈外部執行檔〉)
- 不適用:Windows 以外之作業系統
- 不適用:一般檔案之 HTTP 下載,請用 w-dwload-file
- 不適用:整個播放清單或頻道之批次下載(請傳單一影片之網址)
- 不適用:只需下載 Facebook Reel 且不想取得外部執行檔,請用 w-dwload-reel

## API 一覽
<!-- wpt:api:start files=WDwloadDlp.mjs,ensureBins.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDwloadDlp | url, fp, [opt], [opt.funProg], [opt.maxRes], [opt.skipMissingFragments], [opt.signal], [opt.debug], [opt.funLog] | 下載video檔案，存為mp4，核心調用yt-dlp，只能用於Windows作業系統 |
| ensureBins | [opt] | 取得本套件之外部執行檔yt-dlp.exe: 首次使用時自GitHub主幹(master)下載(或自鏡像取得)，以清單之SHA-256與大小校驗，之後自快取取得(亦校驗) |

<!-- wpt:api:end -->

## Core
> `w-dwload-dlp` is basing on `yt-dlp`, and should run in `Windows`.

> `yt-dlp.exe` and `ffmpeg.exe` are not bundled in the npm package. They are obtained, verified against a manifest (SHA-256 and size), cached and used on first execution; nothing is downloaded when the package is installed. See [外部執行檔](#外部執行檔).

## Installation

### Using npm(ES6 module):
```alias
npm i w-dwload-dlp
```

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-dwload-dlp/blob/master/g.mjs)]
```alias
import fs from 'fs'
// import WDwloadDlp from 'w-dwload-dlp'
import WDwloadDlp from 'w-dwload-dlp/src/WDwloadDlp.mjs'

async function test() {

    //url
    let url = `https://www.youtube.com/watch?v=jfXg5ZslKg4&list=RDjfXg5ZslKg4&start_radio=1` //youtube mp4
    // let url = `https://www.youtube.com/watch?v=fTk0mc946dk` //youtube webm
    // let url = `https://www.youtube.com/watch?v=lKoCiBVKQaQ` //youtube webm
    // let url = `https://www.bilibili.com/video/BV1JZ421x7q8/?spm_id_from=333.1073.channel.secondary_floor_video.click` //bilibili
    // let url = `https://ooo.mp4` //直接提供mp4檔
    // let url = `https://cdn.jsdelivr.net/npm/w-demores/res/video/aigen_hls/playlist.m3u8`

    //fp
    let fp = './test.mp4'

    //funProg
    let funProg = (prog, nn, na) => {
        console.log('prog', `${prog.toFixed(2)}%`, nn, na)
    }

    //WDwloadDlp
    await WDwloadDlp(url, fp, {
        funProg,
    })

    //len
    let len = fs.statSync(fp).size
    console.log('len', len)

    console.log('done:', fp)
}
test()
    .catch((err) => {
        console.log('catch', err)
    })
// prog 0.49% 1 99
// prog 5.05% 4 99
// ...
// prog 99.00% 98 99
// prog 100.00% 99 99
// len 22394508
// done: ./test.mp4
```

## 用法


前置條件:Windows、可連網;首次執行會自動取得 `yt-dlp.exe` 與 `ffmpeg.exe`(見〈外部執行檔〉).改寫自 `g.mjs` 與〈下載字幕〉之範例:

```js
import WDwloadDlp from 'w-dwload-dlp/src/WDwloadDlp.mjs'

async function test() {

    //下載影音存為mp4
    await WDwloadDlp('https://www.youtube.com/watch?v=jfXg5ZslKg4', './test.mp4', {
        funProg: (prog, nn, na) => console.log('prog', `${prog.toFixed(2)}%`, nn, na),
    })

    //只取字幕, 不下載影片
    let r = await WDwloadDlp.dwloadSubtitle('https://www.youtube.com/watch?v=TXcnAHNA0RU', { langs: ['zh-TW', 'en'] })
    console.log(r.title, r.language, r.segmentsCount)

}
test()
    .catch((err) => {
        console.log('catch', err) //reject字串首行為「[代碼] 說明與處置」
    })
```

## 下載影音

`WDwloadDlp(url, fp, opt)` 下載單一影音並存為 `fp`,成功時 resolve `'ok'`.

- **`url`**:非空白字串;以 `-` 開頭者亦視為網址.
- **`fp`**:儲存之檔案路徑,於下載前檢測:不得為空白、含空字元、以 `/` 或 `\` 結尾、為根或磁碟根,檔名不得為 Windows 保留名(如 `nul`)或含其不允許之字元,各層資料夾名(以絕對路徑計)不得為 Windows 保留名或以點、空白結尾.不檢查資料夾是否存在(不存在時自動建立)與權限.
- **結果檔**:一律為 mp4.來源為其他容器(如 webm)者只換容器、不重新編碼;無法換者以 `[remuxFailed]` reject,不會把非 mp4 之內容存為 `fp`.就位時先寫入 `fp` 同夾之暫存檔再改名取代,失敗或中斷時既有之 `fp` 不變;`fp` 正被其他程式開著者無法取代而回 `[copyFailed]`.`fp` 為指向檔案之符號連結者,寫入其指向之檔案,連結不變.`fp` 之實際位置於呼叫當時定案:下載期間其上層資料夾之連結(或 `fp` 本身之連結)改指他處時,仍寫入呼叫當時之位置.
  - 暫存檔之檔名為 `<fp 之檔名>.<行程識別碼>-<時間>-<亂數>.tmp`(檔名過長者截短前段).就位失敗而該檔又被其他程式占用時會留下,此時 `[copyFailed]` 另有一行說明;本套件之後不再清除它,請依此樣式自行刪除.
- **同一 `fp` 之多次呼叫**:同一行程內有較晚開始而 `fp` 為同一位置之呼叫時(例如逾時後重試),較早之呼叫不寫入 `fp`,以 `[superseded]` reject,不論較晚之呼叫是否成功;故較舊之結果不會蓋掉較新者.較早之下載不會因此提早中止,要中止者給 `opt.signal`.不同行程之間不協調,請由呼叫端避免同時寫入同一 `fp`.
- **`opt.funProg`**:進度函數 `(prog, nn, na) => {}`,`prog` 為百分比(不倒退)、`nn` 為已下載片段數、`na` 為片段總數(無片段資訊時 `nn` 為百分比、`na` 為 100);影音分軌者 `nn` 與 `na` 為已開始下載之各軌之和,故 `na` 可能於下一軌開始時增加;完成時以 `prog` 為 100、`nn` 與 `na` 皆為全部軌之總數呼叫一次.
  - 進度函數不影響下載:拋錯或回傳之 Promise 被拒時,下載與其後之回報照常,每次下載只以 `console.log` 印出第 1 次之失敗(固定訊息,附遮蔽後之原錯誤).故不能以拋錯中止下載,要中止者用 `opt.signal`.
- **`opt.maxRes`**:畫質上限(正整數,單位 px),即一般所稱 720p 之 720,為畫面短邊之像素數(直式影片為寬).取不逾此值之最高畫質;全部格式皆逾此值者取其中最低者,不會因此失敗;來源未提供畫質資訊者不受影響.未給或非正整數者取最高畫質,長片可達數 GB.例:`await WDwloadDlp(url, './test.mp4', { maxRes: 720 })`.
- **`opt.skipMissingFragments`**:來源缺片段時是否仍存下其餘片段(布林,預設 `false`).以分段供應之來源(HLS、DASH)有片段重試後仍取不到時:
  - 預設即終止下載並以 `[fragmentMissing]` reject,既有之 `fp` 不變,不把缺片段之檔案當成完整者存下.
  - 給 `true` 者不判定,略過取不到之片段,把其餘存為 `fp` 並 resolve `'ok'`;檔案於缺片段處少一段畫面或聲音,且不另行告知缺哪幾段.
  - **清單列出各片段者**(HLS 之播放清單,DASH 之 `SegmentTimeline`、`SegmentList`):缺任一段即為不完整.
  - **清單只給編號規則與片長者**(DASH):片段數由片長推算,而各軌之實際長度常不相同,故某一軌最末連續數段回 404 者視為該軌到此為止,照常完成;缺中間之片段、取不到而狀態不是 404、某一軌之第 1 段即取不到者,為不完整.分為多個 `Period`(例如正片中插有廣告)者,片段數依各 `Period` 之片長推算,故以[某一軌於某一 `Period`]為單位,逐一依前述判定.
  - 已知限制:DASH 以 `SegmentTimeline`、`SegmentList` 列出,而各段等長且以連號命名者,`yt-dlp` 所給之資訊與只給編號規則者相同,無從分辨,依後者處置:其最末連續數段為 404 時會視為該軌到此為止.
  - 已知限制:DASH 分為多個 `Period` 而清單未給初始化片段(`initialization`)者,`yt-dlp` 所給之資訊看不出各 `Period` 之界線,整軌視為一個 `Period`,故非最後一個 `Period` 之軌尾若本就不存在(404),會視為缺中間之片段而失敗;確認內容完整者可給 `true`.
- **`opt.signal`**:取消用之 `AbortSignal`,見〈取消與限時〉.
- **`opt.debug`、`opt.funLog`**:`opt` 須為一般物件且只讀其自有屬性,非預期之輸入視為未給、不報錯(`opt.signal` 除外);`debug: true` 時另輸出一次警告(出口為 `funLog(msg, { fn, reason, key })` 或 `console.warn`,不含傳入之值).
- **錯誤**:除因 `opt.signal` 取消者外,皆 reject 字串,首行為 `[代碼] 說明與處置`,請以代碼判斷錯誤類型:

| 代碼 | 情形 | 次行起 |
|---|---|---|
| `osNotSupported` | 不是 Windows | 無 |
| `invalidUrl` | `url` 不是字串或為空白 | 無 |
| `invalidFp` | `fp` 不是可寫入之檔案路徑(尚未下載) | 無 |
| `invalidSignal` | 給了 `opt.signal` 而不是 `AbortSignal`,或讀取時拋錯(尚未下載) | 無 |
| `exeNotReady` | 取不到 `yt-dlp.exe` 或 `ffmpeg.exe`(見〈外部執行檔〉) | 錯誤碼與說明 |
| `workFolderFailed` | 無法在系統暫存夾(環境變數 `TEMP`)下建立工作夾,或 `TEMP` 之路徑過長(逾 223 字元)(尚未下載) | 固定說明加錯誤碼;路徑過長者為長度上限 |
| `fragmentMissing` | 來源缺片段,檔案不完整而未存下;請稍後重試,或給 `opt.skipMissingFragments: true` 存下其餘 | 下載進度(有片段資訊時),其後每軌 1 行:所缺片段之編號與 HTTP 狀態,如 `track 1: fragments are listed by the source, missing 2-4 (HTTP 403) of 4`;DASH 分為多個 `Period` 者,每個不完整之 `Period` 各 1 行,如 `track 1 period 2: fragments are counted from the duration, missing 7 (HTTP 404) of 10`(編號與總數為整軌者) |
| `outputNotFound` | yt-dlp 正常結束而找不到下載之檔案 | 固定說明 |
| `remuxFailed` | 下載之內容無法放進 mp4 容器(例如 vp8 之 webm、圖片),或影音合併失敗 | yt-dlp 之 ERROR、WARNING 原文,或固定說明 |
| `superseded` | 同一行程內有較晚開始而 `fp` 相同之呼叫,本次結果未寫入 | 無 |
| `copyFailed` | 無法把下載之檔案複製到 `fp`(既有之 `fp` 不變) | 固定說明加錯誤碼,如 `operation failed (code EBUSY)`;`fp` 同夾留有刪不掉之暫存檔者再加一行說明與錯誤碼 |
| `botCheck` | 網站要求登入以確認不是機器人,多因同一網路之請求過多;請稍後再試或改由其他網路 | 同下列 |
| `unsupportedUrl`、`unavailable`、`sslFailed`、`dnsFailed`、`connectFailed`、`http403`、`http404`、`httpError`、`dlpFailed`、`execFailed` | yt-dlp 執行失敗 | 下載進度(有片段資訊時)與 yt-dlp 之 ERROR、WARNING 原文;`execFailed`(無 ERROR)為行程之結束原因與輸出末段 |

除 yt-dlp 執行失敗者外,訊息不含路徑與檔案內容.yt-dlp 原文所帶之網址只保留來源與路徑,查詢參數、`#` 片段與帳密皆不出現;`url` 之查詢參數值與密碼(皆為 4 字元以上)、以冒號相連之帳號與密碼,單獨出現於原文者以 `***` 取代.單獨出現之帳號不取代(帳號多為常見之詞,取代會使訊息無法閱讀),帳號本身即為權杖者請勿直接記錄訊息.影片代碼位於查詢參數者(如 `watch?v=…`)亦被取代,需要時由呼叫端自行記錄所下載之網址.

## 下載字幕

`WDwloadDlp.dwloadSubtitle(url, opt)` 只下載字幕、不下載影片,不需瀏覽器、登入與 `ffmpeg.exe`(只取 `yt-dlp.exe`);目前支援提供 json3 字幕軌之網站(YouTube).結果以物件回傳,不寫檔.

```alias
import WDwloadDlp from 'w-dwload-dlp/src/WDwloadDlp.mjs'

async function test() {

    let r = await WDwloadDlp.dwloadSubtitle('https://www.youtube.com/watch?v=TXcnAHNA0RU')

    console.log(r.title, r.channel, r.uploadDate, r.durationString)
    console.log(r.language, r.kind, r.translated, r.segmentsCount)
    console.log(r.segments[0])
}
test()
    .catch((err) => {
        console.log('catch', err)
    })
// zh-Hans manual false 355
// { tMs: 133, t: '00:00', txt: '大家好，这里是最佳拍档，我是大飞' }
```

- **選項 `opt.langs`**:偏好語言,非空字串或非空字串之非空陣列,**逐一語言**比對(大小寫不分):每個語言先比完全相同,再比語言前綴(例如 `'zh'` 可中 `'zh-Hans'`,`'zh-TW'` 可中 `'zh'`),皆不符才換下一個語言;**預設 `['zh-TW', 'zh-Hant', 'zh', 'en']`(偏中文)**,要別的語言請自行傳入.故前面語言之前綴相符優先於後面語言之完全相同:影片同時有 `zh` 與 `zh-Hant` 時,預設取 `zh`(第 1 個語言 `zh-TW` 之前綴即相符);要讓 `zh-Hant` 優先於 `zh`,請把 `'zh-Hant'` 放在前面,例如 `['zh-Hant', 'zh-TW', 'zh', 'en']`.非預期之輸入(空字串、空陣列、含非字串之陣列等)視為未給而改用預設,不報錯;`opt` 須為一般物件且只讀其自有屬性;`opt.debug: true` 時另輸出一次警告(出口為 `opt.funLog` 或 `console.warn`,不含傳入之值).
- **選項 `opt.signal`**:取消用之 `AbortSignal`,見〈取消與限時〉.
- **挑選字幕軌**:只考慮有 json3 格式者(`live_chat` 等無 json3 者不列).**有手動字幕時只從手動字幕挑(任何語言之手動字幕皆優先於自動字幕,即使偏好語言只有自動字幕)**,否則從自動字幕挑;皆不符 `opt.langs` 時取原文軌(自動字幕之 `-orig`),無原文軌時取清單第 1 筆.
- **機器翻譯**:自動字幕常含 YouTube 由原文機器翻譯之百餘種語言.語言相符者先取非機器翻譯者(原文軌與原文語言),只有機器翻譯相符時才取之,並回傳 `translated: true`(無原文軌而無從判定者為 `false`).要原文請把原文語言列入 `opt.langs`.
- **回傳**:`url`、`videoId`、`title`、`channel`、`uploadDate`(YYYYMMDD)、`durationString`、`description`、`language`、`languageName`、`kind`(`manual` 手動/`asr` 自動)、`translated`、`availableTracks`(挑選範圍內之全部字幕軌)、`segments`(每項 `{ tMs, t, txt }`,依 YouTube 所給之順序)、`segmentsCount`、`plainText`(各段 `txt` 以換行串接,一段一行;**連續相同之行不去除**,其為字幕本身)、`timestampedText`(`[mm:ss] 文字`,逾 1 小時為 `[hh:mm:ss]`).
- **錯誤**:除因 `opt.signal` 取消者外,皆 reject 字串,首行為 `[代碼] 說明與處置`:`osNotSupported`、`invalidUrl`(非字串或空白,或為播放清單、頻道頁)、`invalidSignal`、`exeNotReady`、`workFolderFailed`、`noSubtitle`(無可用字幕軌)、`outputNotFound`、`invalidOutput`(輸出檔無法讀取、解析或無文字),以及 yt-dlp 執行失敗時之分類(同 `WDwloadDlp`,如 `unavailable`、`http403`、`httpError`、`dlpFailed`).次行起為細節:yt-dlp 執行失敗時為其 ERROR、WARNING 原文,其餘只含固定詞彙與錯誤碼(如 `operation failed (code EACCES)`),不含路徑與檔案內容.
- **限流**:YouTube 對字幕下載會限流(`HTTP Error 429`,機器翻譯軌尤甚),此時 reject 為 `[httpError] …`,訊息含 `HTTP Error 429` 原文;本函數**不重試、不另立分類**,請呼叫端自行延後重試.要求登入以確認不是機器人者 reject 為 `[botCheck] …`,處置相同.
- **逾時**:與 `WDwloadDlp` 相同,不設整體逾時.yt-dlp 預設對無回應之連線 20 秒後放棄(實測),但對方若持續少量送出資料(標頭送不完),yt-dlp 不會逾時而可能無限等待;需要限時者給 `signal: AbortSignal.timeout(毫秒)`,見〈取消與限時〉.
- 網址以 `-` 開頭者(如 `--version`)視為網址,不會被當成 yt-dlp 之選項(`WDwloadDlp` 亦同);只下載單一影片,`list` 參數會被忽略.
- `yt-dlp.exe` 之取得與工作夾之建立、刪除皆與 `WDwloadDlp` 相同(見〈外部執行檔〉),併行呼叫互不影響.

## 取消與限時

`WDwloadDlp` 與 `WDwloadDlp.dwloadSubtitle` 皆不設整體逾時,兩者皆收 `opt.signal`(`AbortSignal`),可隨時取消.限時用 `AbortSignal.timeout(毫秒)`:

```js
//最多等10分鐘
let signal = AbortSignal.timeout(10 * 60 * 1000)
await WDwloadDlp('https://www.youtube.com/watch?v=jfXg5ZslKg4', './test.mp4', { signal })
    .catch((err) => {
        if (signal.aborted) {
            console.log('time is up')
        }
        else {
            console.log('catch', err)
        }
    })
```

由使用者取消者改用 `let ac = new AbortController()`,傳入 `ac.signal`,要取消時呼叫 `ac.abort()`.

- **判斷是否為取消**:取消時以 `signal.reason` 之原值 reject(`AbortSignal.timeout` 者為名稱 `TimeoutError` 之錯誤物件,`ac.abort()` 者為名稱 `AbortError` 之錯誤物件,`ac.abort(值)` 者為該值,可為任何型別),不是 `[代碼]` 字串.請以 `signal.aborted` 判斷,不要以型別或訊息判斷.
- **取消之時機**:

| 時機 | 結果 |
|---|---|
| 呼叫時已中止 | reject;不取執行檔、不建立工作夾、不執行 yt-dlp,也不影響同一 `fp` 較早之呼叫 |
| 取得執行檔期間 | 立即 reject;取得之工作由各呼叫共用,會繼續做完,供之後之呼叫使用 |
| yt-dlp 執行期間 | 終止 yt-dlp 與其子孫行程(含 `ffmpeg.exe`),待其結束並刪除工作夾後 reject;`fp` 原有之檔不變 |
| `dwloadSubtitle` 取得影片資訊之後 | reject;不再下載字幕 |
| 檔案已存為 `fp` 之後(含最後一次 `opt.funProg` 之內) | 照常 resolve `'ok'` |

- 取消後不再呼叫 `opt.funProg`;在 `opt.funProg` 之內取消亦可.
- 同一 `signal` 可供多次呼叫共用,結束後不在其上留下監聽.
- 未給、`undefined` 或 `null` 為不可取消.給了而不是 `AbortSignal`(例如誤傳 `AbortController`)者以 `[invalidSignal]` reject,不視為未給.
- 同一 `fp` 較晚之呼叫開始下載後才取消者,較早之呼叫仍以 `[superseded]` reject.
- 取消至 reject 通常在 1 秒內;工作夾仍被占用時最多再等約 5 秒,因其他原因刪不掉者不等待;仍刪不掉者留待之後之呼叫清除(見〈外部執行檔〉).
- `yt-dlp.exe` 每次執行先在暫存夾解壓約 30 MB 之 `_MEI…` 資料夾,被強制終止時不會自行刪除.故可能終止 yt-dlp 時(給了 `opt.signal`,或 `WDwloadDlp` 未給 `opt.skipMissingFragments: true`),yt-dlp 之 `TEMP`、`TMP` 改指到工作夾,使其隨工作夾刪除.已知限制:`TEMP` 逾 115 字元者不改(路徑過長會使 yt-dlp 無法啟動),取消或因缺片段而終止時會在 `TEMP` 留下該資料夾.

## 外部執行檔

本套件執行時需要下列外部執行檔,不含於 npm 包:

| 檔名 | 用途 | 來源 |
|---|---|---|
| yt-dlp.exe | 下載影音串流 | 本套件 GitHub repo 之 `bin/yt-dlp.exe`(自主幹 master 取得,見下) |
| ffmpeg.exe | 合併、轉檔 | 由 `w-ffmpeg` 取得(其 `bin/` 之切割 zip,釘選提交),清單與快取皆屬 `w-ffmpeg` |

- 首次使用 `WDwloadDlp` 時自動取得(或預先呼叫 `WDwloadDlp.ensureBins()` 取得 `yt-dlp.exe`、`WFfmpeg.ensureBins()` 取得 `ffmpeg.exe`),以清單所載之 SHA-256 與大小校驗後存於 `<套件根>/bin-cache/<sha256>/yt-dlp.exe`;之後自快取取得(亦校驗).安裝時不下載(無 `postinstall`).
- **主幹模式**:`yt-dlp` 須隨 YouTube 變動即時更新,故本套件的清單 `bin/manifest.json`(`mode: "floating"`)採主幹模式:連網呼叫時先取 GitHub master 之 `bin/manifest.json`,所載之 `yt-dlp.exe` 版本即為取用版本——**更新 yt-dlp 只須推上 GitHub,不須發布 npm 包**.npm 包內之同名檔為基準清單:取不到主幹清單(離線、被擋、格式不符、非本套件之清單)時改用它,此時只對已在快取或鏡像之檔有效.主幹清單之信任錨為 GitHub master(已接受之風險);快取內之 `manifest-last.json` 僅作紀錄,不作為退路.
- 連網呼叫每次都會取一次主幹清單(數百位元組);已快取之 `yt-dlp.exe` 不會重複下載.離線(`W_BIN_OFFLINE=1`)時不取主幹清單,直接用基準清單.
- 環境變數:
  - `W_BIN_CACHE=<資料夾>`:快取改放 `<資料夾>/w-dwload-dlp/`(套件所在之 `node_modules` 唯讀時使用,多套件可共用同一資料夾;`ffmpeg.exe` 則放在 `<資料夾>/w-ffmpeg/`).
  - `W_BIN_MIRROR=<資料夾或 http(s) 網址>`:內網鏡像,先找鏡像再連 GitHub;結構為 `<鏡像>/w-dwload-dlp/<sha256>/yt-dlp.exe`(`ffmpeg.exe` 為 `<鏡像>/w-ffmpeg/<sha256>/…`).鏡像之檔同樣以清單校驗,不符即不用.
  - `W_BIN_OFFLINE=1`:不連 GitHub,只用快取與鏡像(鏡像為網址時仍會連到該鏡像);缺檔時 `ensureBins()` 以 `E_OFFLINE_MISSING` reject:錯誤訊息只列缺哪些檔之檔名與準備方法(不帶 sha256 與路徑),缺檔之 sha256、大小與應放之位置(`cachePath` 為快取內之路徑、設了鏡像時 `mirrorPath` 為鏡像內之路徑)、來源網址在錯誤物件之 `err.missing[]`,讀取方式見下.
- 離線部署:
  1. 在可連網之電腦設 `W_BIN_CACHE=<空資料夾>`,呼叫 `WDwloadDlp.ensureBins()` 與 `WFfmpeg.ensureBins()` 各一次(或使用到 `WDwloadDlp` 一次).
  2. 把該資料夾整個帶到內網電腦,設 `W_BIN_MIRROR=<該資料夾>`(全離線時另設 `W_BIN_OFFLINE=1`).
  3. 注意主幹模式的限制:離線時不取主幹清單,用的是 npm 包內之基準清單所載版本,鏡像或快取須含**該版本**之檔(`bin/manifest.json` 之 `sha256`).步驟 1 若取得了較新的主幹版本(鏡像內是新版、基準清單是舊版),離線機會判為缺檔;此時 `ensureBins()` 之 `err.missing[]` 會列出應放之 sha256 與完整路徑(`cachePath`／`mirrorPath`),或升級本套件使基準清單追上新版.
- 離線缺檔時之放置位置:自 `err.missing[]` 讀取(每項有 `name`、`sha256`、`size`、`cachePath`、`mirrorPath`〔未設鏡像為 `null`〕、`url`),把該檔放到 `cachePath` 或 `mirrorPath` 即可(`ffmpeg.exe` 同理,呼叫 `WFfmpeg.ensureBins()`):

```alias
try {
    await WDwloadDlp.ensureBins()
}
catch (err) {
    if (err.code === 'E_OFFLINE_MISSING') {
        console.log(err.missing) //[ { name, sha256, size, cachePath, mirrorPath, url, ... } ]
    }
}
```

- 取不到 `yt-dlp.exe` 或 `ffmpeg.exe` 時,`WDwloadDlp` 以字串 reject(維持既有型態),首行為 `[exeNotReady] …`,次行為 `錯誤碼 說明`(如 `E_OFFLINE_MISSING`、`E_HASH_MISMATCH`;取不到說明時只有錯誤碼);離線缺檔(`E_OFFLINE_MISSING`)之次行只含缺哪些檔之檔名與固定說明(離線準備請呼叫 `ensureBins()` 並讀 `err.missing[]` 取得放置位置),不帶 sha256、路徑與網址;`WDwloadDlp.ensureBins()` 則 reject 帶 `code` 與 `missing` 之 Error.
- **不讀使用者之 yt-dlp 設定檔**:兩個入口皆以 `--ignore-config` 執行 `yt-dlp.exe`,`%APPDATA%`、使用者資料夾、工作目錄與執行檔旁之設定檔皆不採用,使結果只由本套件之參數決定(行為改變見〈Breaking changes〉).
- 每次呼叫 `WDwloadDlp` 都在自己的工作夾內作業:`os.tmpdir()` 下之 `w-dwload-dlp/<14 位時間>-<6 碼 id>/`,下載、合併、轉檔之中介檔皆在其內,結束時(成功、失敗或取消)即整夾刪除,結果檔複製到呼叫端指定之 `fp`.故 `fp` 不同之多個呼叫可同時進行,互不影響(`fp` 相同者見〈下載影音〉);不寫執行檔所在夾,也不切換行程工作路徑(`process.chdir`),工作夾只作為 `yt-dlp.exe` 子行程之工作目錄.
- 行程崩潰或被強制結束時工作夾會殘留:每次呼叫開始時,自動刪除 `w-dwload-dlp/` 下修改時間逾 24 小時之工作夾(只認上述命名之資料夾,其他東西不動;刪除失敗則忽略,不影響本次呼叫).已知限制:單一呼叫若持續超過 24 小時(例如錄製直播),其工作夾在他呼叫開始時會被視為殘留而嘗試刪除,本套件不支援此用法.
- 系統暫存夾(環境變數 `TEMP`)路徑之長度:逾 223 字元者以 `[workFolderFailed]` reject;未逾而較長者(`yt-dlp.exe` 2026.12.12 約為逾 173 字元),`yt-dlp.exe` 自身無法解壓而以 `[execFailed]` reject,次行起為其原文(`Failed to extract …`).兩者皆請把 `TEMP` 改為較短之路徑.
- 維護者更新 `yt-dlp.exe` 見 [yt-dlp.md](yt-dlp.md).

## 測試之網路需求

`npm test`(`mocha --parallel`)之網路需求如下,其餘測試(假 yt-dlp、本機伺服器、本機鏡像)皆不連外網:

| 測試 | 需要 | 說明 |
|---|---|---|
| `dw_mp4`、`dw_m3u8`、`dw_container`、`dw_fragment`、`dw_signal` | `ffmpeg.exe`(約 122 MB) | 真跑 `WDwloadDlp` 需要真 `ffmpeg.exe`.一律經共用取得點 `test/tools/ffmpegBins.mjs`(`ensureFfmpeg()`)於 `before` 取得,時限依 `wsemi`(1.9.76 起)之 `fsEnsureBinsBudget` 依 `w-ffmpeg` 之清單求得(鎖等候上限約 61 分;並行時最壞要先等他方、他方失敗才自行取得,故 `before` 取其 `concurrent: true` 之值約 122 分;不沿用全域 180 秒,每檔下載上限取 `fsEnsureBins` 之預設).快取在 `node_modules/w-ffmpeg/bin-cache`,`w-ffmpeg` 升版即清空,故升版後之首次跟跑會重新下載.取得走 `w-ffmpeg`(1.0.61 起)之公開入口 `WFfmpeg.ensureBins`,平行執行時由 `wsemi`(1.9.75 起)之 `fsEnsureBins` 跨程序鎖保證只下載一次(一個程序下載,其餘等候後讀快取).`W_DLP_TEST_TRACE=<檔案>` 時逐行記錄取得事件,`node test/tools/ffmpegTrace.mjs <檔案>` 彙總各分片之下載次數與等候鎖之程序 |
| `dw_container` | 無需外網(`ffmpeg.exe` 之取得見上一列) | 以真 `yt-dlp.exe` 與真 `ffmpeg.exe` 驗各容器換為 mp4、影音分軌之合併、不讀使用者設定檔、暫存夾名稱含特殊字元.樣本於測試開始時由 `ffmpeg.exe` 產生,由只綁 `127.0.0.1` 之服務(`test/tools/mediaServer.mjs`)供應;備妥 `ffmpeg.exe` 後設 `W_BIN_OFFLINE=1`,故不取 GitHub 主幹清單 |
| `dw_fragment` | 無需外網(`ffmpeg.exe` 之取得見第 1 列) | 以真 `yt-dlp.exe` 與真 `ffmpeg.exe` 驗來源缺片段時之結果(HLS、DASH、由 `ffmpeg.exe` 下載者),並釘住所依據之 `ffmpeg.exe` 輸出字樣.樣本與服務同 `dw_container` |
| `dw_signal` | 無需外網(`ffmpeg.exe` 之取得見第 1 列) | 以真 `yt-dlp.exe` 與真 `ffmpeg.exe` 驗下載中取消:行程與其子孫皆已結束、工作夾已刪、`fp` 原檔不變.樣本與服務同 `dw_container` |
| `dw_m3u8`、`dw_subtitle`(`[noSubtitle]` 案) | 樣本無需外網 | m3u8 樣本(`w-demores` 之 `aigen_hls`)由本機 HTTP 服務(`test/tools/sampleServer.mjs`,只綁 `127.0.0.1`,樣本分段在 `test/fixtures/hls/`)供應,不連 CDN;測試期間 `yt-dlp.exe` 之對外請求一律經不通之代理(只有 `127.0.0.1` 直連),與網路是否暢通無關.限制:該代理只截斷 `yt-dlp.exe`;Node 自身之 `fetch` 不受影響,故 `WDwloadDlp` 仍會取 GitHub 主幹清單(取不到時退回基準清單),`dw_m3u8` 之 `ffmpeg.exe` 取得見第 1 列 |
| `dw_mp4`、`dw_subtitle`(YouTube 之 6 案:手動軌、短網址與 `list` 參數、原文自動軌、機器翻譯、頻道頁、不存在之影片) | **外網**(YouTube) | 本套件核心功能之整合測試,下載 YouTube 真實影片與字幕,**須外網;網路不穩或影片變動時會紅**,不改為預設略過.只有 YouTube 當下之限制(`HTTP Error 429` 限流與 `[botCheck]`)標 pending |

## Breaking changes
(依自有套件原則:不保留舊版相容層,下游連帶修正)

- 移除 `src/autoDownloadFiles.mjs`:改用 `WDwloadDlp.ensureBins()`(或深層匯入 `w-dwload-dlp/src/ensureBins.mjs`)取得 `yt-dlp.exe`,回傳 `{ 'yt-dlp.exe': 絕對路徑 }`;`ffmpeg.exe` 改用 `w-ffmpeg` 1.0.29 以上之 `WFfmpeg.ensureBins()`,回傳 `{ 'ffmpeg.exe': 絕對路徑 }`.舊回傳之 `{ fpExeDlp, fpExeFfmpeg }` 不再提供.
- 移除 `src/downloadFiles.mjs`、`src/ensureDlpExe.mjs`、`src/parseDlpManifest.mjs`、`scripts/install.mjs`(`postinstall`)與 `toolg/genManifest.mjs`:下載、快取、校驗改由 `wsemi` 之 `fsEnsureBins` 統一實作.
- `yt-dlp.exe` 不再位於套件內 `yt-dlp/yt-dlp.exe`(亦不在 `node_modules/w-dwload-dlp/yt-dlp/`),改在快取 `bin-cache/<sha256>/yt-dlp.exe`(或 `W_BIN_CACHE` 指定處).依舊路徑查找者請改用 `ensureBins`.
- `yt-dlp/manifest.json`(自訂單檔格式)與 `yt-dlp/yt-dlp-ver.txt` 改為制式清單 `bin/manifest.json`(版本記於其 `version` 欄,由 `bin/yt-dlp.exe --version` 產生);master 上已無 `yt-dlp/` 目錄,故**舊版套件(≤1.0.51)在無 `yt-dlp.exe` 時自 master 取清單或檔案將得 404**(明確的 `E_MANIFEST_HTTP`／`E_HTTP`／`[exeNotReady]` 錯誤);已存在 `yt-dlp.exe` 之舊安裝不受影響(舊版直接採用既有檔).請升級到本版.
- 下載暫存夾由 `<yt-dlp.exe 所在夾>/Downloads`(各呼叫共用)改為每次呼叫專用之 `os.tmpdir()` 下之 `w-dwload-dlp/<14 位時間>-<6 碼 id>/`,結束時(成功或失敗)整夾刪除;`WDwloadDlp` 不再 `process.chdir`.
- 移除選項 `opt.clean`:共用下載夾時預先清除會把併行呼叫下載中之檔清掉(`[outputNotFound]`),改為各呼叫自有工作夾後已無共用之暫存檔可清.傳入 `clean` 不再有作用(不保留別名);崩潰殘留之舊工作夾改由每次呼叫開始時自動清除逾 24 小時者.
- 新增相依 `wsemi` ≥ 1.9.27、`w-ffmpeg` ≥ 1.0.29;`ffmpeg.exe` 不再位於 `node_modules/w-ffmpeg/src/`.
- `WDwloadDlp(url, fp, opt)` 把 `url` 置於 yt-dlp 引數 `--` 之後(修正選項注入):以 `-` 開頭之 `url`(例如 `--version`)改視為網址,由 yt-dlp 回 `[dlpFailed] … is not a valid URL`;原先會被當成 yt-dlp 選項執行(`--version` 令 yt-dlp 印出版本並以離開碼 0 結束,回 `[outputNotFound]`).呼叫端若以未經驗證之字串當 `url`,不再能夾帶選項.
- 晚於 1.0.121 之版本:
  - reject 字串之次行改為固定詞彙加錯誤碼(`[invalidOutput]`、`[copyFailed]`、`[outputNotFound]`、`[exeNotReady]`),不再含系統之原生訊息、路徑、`fp` 與檔案內容片段;首行與代碼不變,yt-dlp 執行失敗者照舊帶其原文.以次行之原生訊息比對者,請改以首行之代碼判斷.
  - `WDwloadDlp` 於下載前檢測 `fp`,無效者(未給、空白、含空字元、以 `/` 或 `\` 結尾、磁碟根、Windows 保留名、具名管道等)以新代碼 `[invalidFp]` reject;原先要等整部影片下載完才失敗.
  - `WDwloadDlp` 之 `url` 為純空白者改以 `[invalidUrl]` reject,與 `dwloadSubtitle` 一致;原先交由 yt-dlp 處理.
  - `opt` 須為一般物件且只讀其自有屬性:`funProg`、`langs` 在原型鏈上,或 `opt` 為類別實例、函數、陣列者,視為未給.讀取 `funProg` 拋錯時亦視為未給,不再使整個呼叫失敗.
  - `dwloadSubtitle` 之 `opt.funLog` 所收第 2 引數由 `{ fn: 'dwloadSubtitle', key: 'opt.langs' }` 改為 `{ fn: 'w-dwload-dlp dwloadSubtitle', key: 'langs' }`(`reason` 於讀取拋錯時為 `'unreadable'`,原先不警告);訊息文字不變.
- 晚於 1.0.124 之版本:
  - `opt.funProg` 拋錯或回傳被拒之 Promise 不再影響下載:原先會使行程以未捕捉之例外中斷,或於檔案已寫入 `fp` 後仍 reject 一個 Error 物件;現在只以 `console.log` 印出第 1 次之失敗,下載成功者一律 resolve.以拋錯中止下載者不再有效.
  - 結果檔一律為 mp4:原先單一格式而非 mp4 者(如 webm)以原內容存為 `fp`;現在換容器後存為 mp4,無法換者以新代碼 `[remuxFailed]` reject.影音合併等後處理之失敗亦由 `[dlpFailed]` 改為 `[remuxFailed]`.
  - 影音分軌者 `opt.funProg` 之 `nn`、`na` 與失敗訊息之 `progress: …` 改為各軌之和;原先 `na` 只有第 1 軌之片段數.
  - `fp` 之各層資料夾名為 Windows 保留名或以點、空白結尾者,改於下載前以 `[invalidFp]` reject;原先下載完才以 `[copyFailed]` 失敗.`fp` 為相對路徑者以呼叫當時之工作目錄為準,下載期間切換工作目錄不再影響.
  - `url` 或 `fp` 無效之呼叫不再讀取 `opt`,故不輸出 `opt.debug` 之警告(與 `dwloadSubtitle` 一致).
  - `fp` 改為先寫同夾之暫存檔再改名取代:複製失敗時既有之 `fp` 不變(原先可能留下不完整之檔).`fp` 正被其他程式開著者改以 `[copyFailed]` reject 而舊檔不變(原先可能直接覆寫);取代後檔案之建立時間為本次之時間.
  - 同一行程內對同一 `fp` 之多次呼叫,較早開始者以新代碼 `[superseded]` reject 而不寫入;原先較晚完成者蓋掉先完成者.
  - 兩個入口皆不再讀使用者之 yt-dlp 設定檔(`--ignore-config`),含目前工作目錄之 `yt-dlp.conf`.原先靠設定檔給 cookies、代理等者不再生效;代理可改用環境變數 `HTTP_PROXY`、`HTTPS_PROXY`.
  - 新增代碼 `[workFolderFailed]`(無法建立工作夾)與 `[botCheck]`(要求登入以確認不是機器人,原先為 `[dlpFailed]`).
  - `[outputNotFound]` 之次行改為 `expected dl.mp4 in the work folder of this call`.
- 晚於 1.0.125 之版本:
  - 失敗訊息內 yt-dlp 之原文不再含網址之查詢參數、`#` 片段與帳密(見〈錯誤〉說明);原先照原文輸出.首行之代碼與說明不變.
  - 以分段 mp4 供應之影片(如 YouTube 部分畫質),`opt.funProg` 之 `nn` 與失敗訊息之已下載片段數不再超過總數(原先末段會回報 `38, 37`).
  - `WDwloadDlp` 新增 `opt.maxRes`(畫質上限);未給者畫質與先前相同.
  - 兩個入口新增 `opt.signal`(見〈取消與限時〉)與代碼 `[invalidSignal]`.原先傳入 `signal` 無作用;現在會據以取消,且傳入非 `AbortSignal` 者(`undefined`、`null` 除外)以 `[invalidSignal]` reject.
  - `opt.funProg` 之 `nn`、`na` 與失敗訊息之 `progress: …`:影音分軌而 yt-dlp 對同一軌印出 2 次總片段數時,原先第 2 次被當成下一軌,使下一軌之片段數未計入;現在以輸出檔名辨別各軌.例如兩軌為 4 與 3 個片段而第 1 軌印 2 次者,完成時由 `(100, 8, 8)` 改為 `(100, 7, 7)`.
  - `fp` 之實際位置改於呼叫當時定案:下載期間其上層資料夾之連結改指他處時,原先寫入改指後之位置(可能蓋掉較晚開始之呼叫的結果),現在寫入呼叫當時之位置.下載期間 `fp` 本身才被換成符號連結者,原先寫入其所指之檔案,現在以 `[copyFailed]` reject.
  - `TEMP` 路徑逾 223 字元者改於建立工作夾之前以 `[workFolderFailed]` reject;原先一律以 `[execFailed]` reject(yt-dlp 無法啟動).
  - 就位失敗且同夾之暫存檔刪不掉者,`[copyFailed]` 多一行說明與錯誤碼;首行與次行不變.
- 晚於 1.0.126 之版本:
  - 來源缺片段者(HLS、DASH,判定見〈下載影音〉之 `opt.skipMissingFragments`)改以新代碼 `[fragmentMissing]` reject,既有之 `fp` 不變;原先略過所缺者,存下其餘並 resolve `'ok'`.要維持原先之行為者給 `opt.skipMissingFragments: true`.
  - HLS 之全部片段皆取不到者,由 `[dlpFailed]` 改為 `[fragmentMissing]`.
  - 未給 `opt.signal` 之 `WDwloadDlp` 呼叫,yt-dlp 之 `TEMP`、`TMP` 亦改指到工作夾(原先只在給了 `opt.signal` 時);給 `opt.skipMissingFragments: true` 而未給 `opt.signal` 者不變.
  - 因 `opt.signal` 而遭拒之呼叫(無效,或呼叫時已中止)不再讀取其餘選項,故不輸出 `opt.funProg`、`opt.maxRes`、`opt.langs` 等之 `opt.debug` 警告,亦不用掉其每行程一次之額度;reject 之值不變.
  - 失敗訊息內 yt-dlp 之原文去除網址之查詢參數與 `#` 片段時,保留網址後緊接之標點(至多 3 個,如 `),`);原先一併去除.查詢參數值與帳密仍不出現.
  - 取消後工作夾因占用以外之原因刪不掉者,立即以取消之原因 reject;原先亦重試約 5 秒.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-dwload-dlp/global.html).
