# w-dwload-dlp 狀態

## 外部執行檔(2026-10-29 起依制式規格,主幹模式)

規格:主控規格〈外部執行檔之存放下載校驗與離線〉;本套件為 A 類、主幹模式(主控帳本 G10 登記).規則見 `sgud/rule/rulebook.md` R1~R3(測試取得外部資源見 R6;下載結果與進度見 `rulebook_download.md` R8~R10).

| 項目 | 現況 |
|---|---|
| `bin/yt-dlp.exe` | yt-dlp stable **2026.12.12**(brotli **1.2.1**),入 git、**不入 npm 包** |
| `bin/manifest.json` | 制式清單 schema 1:`mode: "floating"`、`repo: yuda-lyu/w-dwload-dlp`、不帶 `commit`、`version`(yt-dlp 版本,取自 `bin/yt-dlp.exe --version`)、`files: [{ name, path, sha256, size }]`;由 `toolg/genBinManifest.mjs` 產生;入 git 且入 npm 包(取不到主幹清單時之基準清單) |
| `src/ensureBins.mjs` | 轉呼叫 wsemi `fsEnsureBins('bin/manifest.json', { pkgRoot, callerOpt: opt })`(使用端之 opt 由 wsemi 檢測);`pkgRoot` 以本檔位置推得(`src/`、`dist/` 皆為套件根下一層);不轉傳 `floatingManifestUrl` |
| `src/WDwloadDlp.mjs` | `await ensureBins({ names: 'yt-dlp.exe' })` 取 yt-dlp.exe、`await WFfmpeg.ensureBins({ names: 'ffmpeg.exe' })` 取 ffmpeg.exe(`import WFfmpeg from 'w-ffmpeg'`,rollup external);失敗以字串 reject `[exeNotReady] …\n<錯誤碼> <說明>`(離線缺檔 `E_OFFLINE_MISSING` 時次行為 `offline: <缺之檔名> not in the cache or the mirror; to prepare offline, call ensureBins() … and read err.missing[] …`,檔名取自 `err.missing[].name`,不帶 sha256、路徑、網址、大小;由 `strExeNotReady` 組,`WDwloadDlp` 與 `dwloadSubtitle` 共用;2026-11-18 起,wsemi 1.9.64 之 V20;`err` 非 Error 或無字串訊息者次行只有錯誤碼,晚於 1.0.121);`ensureBins()` 之 `E_OFFLINE_MISSING` 訊息不帶值,sha256、大小、`cachePath`/`mirrorPath` 在 `err.missing[]`;`WDwloadDlp.ensureBins = ensureBins`(靜態屬性,主檔只有 default 匯出);不再 `process.chdir` |
| 工作夾(2026-10-29,bin-dlp2;規則 R3) | **每次呼叫用自己之工作夾** `os.tmpdir()/w-dwload-dlp/<now2strp()>-<genID(6)>/`(下載、合併、轉檔之中介檔皆在其內;由 `runInWork` 先建立並作為 yt-dlp 之工作目錄,`-o` 只給相對檔名,晚於 1.0.124),`finally` 以 `fsDeleteFolderSafe` 整夾刪除(成功與失敗皆然;2026-11-30 dl765 起依 wsemi 1.9.90 之同步結果物件契約直接呼叫、不檢查結果;占用類重試 `retries` 3〔預設〕,同步等待合計至多 0.3 s,仍刪不掉則忽略);結果檔以原子取代放到呼叫端之 `fp`(R10);**`opt.clean` 已移除**(不留別名);每次呼叫在 `ensureBins` 成功後先刪 `w-dwload-dlp/` 下命名符合 `reWork`、為資料夾、修改時間逾 `msStaleWork`(24 小時,單一常數)者(失敗忽略);主函數拆為 `WDwloadDlp`(前置檢查、取執行檔)、`runInWork`(工作夾生命週期,2026-11-04 起與 `dwloadSubtitle` 共用)與 `dwloadInWork`(於工作夾內下載並交付) |
| 取得順序 | 快取(`bin-cache/<sha256>/yt-dlp.exe` 或 `W_BIN_CACHE`)→ 鏡像(`W_BIN_MIRROR`)→ GitHub master(`https://raw.githubusercontent.com/yuda-lyu/w-dwload-dlp/master/bin/yt-dlp.exe`);連網呼叫先取 master 之 `bin/manifest.json`(取不到/無效 → 基準清單),離線不取主幹清單;任何來源皆以清單校驗 |
| 忽略規則 | `.npmignore`(2026-11-02 依 dspec〈自有套件之npm發布範圍〉原則 3 重排):首段完整抄錄 `.gitignore`(含 `test/_tmp`、`/bin-cache/`),其後只有第 1 條排除項 `/bin/*`、`!/bin/manifest.json`;`sgud/`、`docs/`、`test/`、`toolg/` 隨包(`npm pack --dry-run` 75 檔,其中 `sgud/` 3 檔);`.gitignore`:`/bin-cache/`;`.gitattributes`:`bin/** binary` |
| rollup UMD | `toolg/gDistRollup.mjs` external／globals 含 `os`、`url`、`crypto`、`stream`、`stream/promises`、`w-ffmpeg`(2026-10-29 暫存夾實建一次,`dist` 內無 `import.meta`,`require("w-ffmpeg")`,`ensureBins` 靜態屬性可用,套件根為 `dist/` 之上一層) |
| 相依 | `package.json`:`wsemi` ^1.9.90(1.9.90 起刪除 Safe 2 函數同步回結果物件,工作夾清理依賴之,見 R3;1.9.75 之 `fsEnsureBins` 具跨程序鎖、1.9.76 起有 `fsEnsureBinsBudget`,測試端取 `ffmpeg.exe` 與求時限依賴之,見 R6)、`w-ffmpeg` ^1.0.72(1.0.61 起 `dist` 內嵌 wsemi 1.9.76 以上而具鎖,測試端經其公開入口取得;其 `dist` 內嵌 wsemi,頂層升版對其無作用);無 `postinstall`;相依下限斷言:`unit-binManifest` 為 wsemi 1.9.27、w-ffmpeg 1.0.29(首個含 `fsEnsureBins` 之版本),`unit-ffmpegBins` 為 wsemi ≥ 1.9.76、w-ffmpeg ≥ 1.0.61 且其 `dist` 含鎖之程式碼,`unit-workFolder` 為 wsemi ≥ 1.9.90 |
| 已移除 | `src/autoDownloadFiles.mjs`、`downloadFiles.mjs`、`ensureDlpExe.mjs`、`parseDlpManifest.mjs`、`scripts/install.mjs`、`toolg/genManifest.mjs`、`yt-dlp/` 目錄、`test/tools/dlpServer.mjs` 及其三支測試(`unit-downloadFiles`、`unit-ensureDlpExe`、`unit-dlpManifest`;下載核心之測試已在 wsemi) |

## 下載結果與進度(晚於 1.0.124;規則 R8~R10,`rulebook_download.md`)

| 項目 | 現況 |
|---|---|
| 結果檔之容器 | 已做:一律 mp4(`--merge-output-format mp4` 加 `--remux-video mp4`,只換容器);無法換者 `[remuxFailed]` |
| 結果檔之就位 | 已做:原子取代(`fsCopyFileSafe`),失敗時既有 `fp` 不變;符號連結寫入其指向之檔;同一行程內同一位置以最後開始之呼叫為準,較早者 `[superseded]`;跨行程不協調(已知限制) |
| 進度回報 | 已做:`funProg` 拋錯或拒絕不影響下載、只印一次;影音分軌之片段數逐軌累加;輸出以整列解析 |
| yt-dlp 設定檔 | 已做:兩入口皆 `--ignore-config`;不涵蓋外掛夾(已知限制) |
| 錯誤代碼 | 新增 `workFolderFailed`、`remuxFailed`、`superseded`、`botCheck`;README 代碼表與 `src` 之一致由 `unit-readme` 守住 |
| 待辦／缺口 | `dw_mp4`(真實 YouTube)之檔案大小預期值未於加入 `--remux-video` 後重驗(該輪不連網);替代證據為 `dw_container` 之影音分軌案與 mp4 位元不變案 |

## 下載字幕與 url 隔開(2026-11-04,wd72,Gitea #72;規則 R4、R5)

| 項目 | 現況 |
|---|---|
| `WDwloadDlp.dwloadSubtitle(url, opt)` | 已做:靜態屬性(主檔仍只有 default 匯出);只取 `yt-dlp.exe`、不取 `ffmpeg.exe`、套件不自行連網;第 1 次 `--write-info-json --flat-playlist --playlist-items 1 -- <url>` 取影片資訊,第 2 次 `--load-info-json`＋`--write-subs`／`--write-auto-subs`＋`--sub-langs <軌>`＋`--sub-format json3` 下載所挑之軌;工作夾與殘留清理與 `WDwloadDlp` 共用 `runInWork`;resolve 結構化資料(`segments`、`plainText`、`timestampedText` 等),reject 為字串首行 `[代碼] …`;`opt.langs` 預設 `['zh-TW','zh-Hant','zh','en']`(README 明載)、`opt.debug`／`opt.funLog`(經 wsemi `getOptReader`,晚於 1.0.121) |
| `src/pickSubTrack.mjs`、`src/parseSubJson3.mjs` | 已做:挑軌(手動優先、依 langs、自動軌先取非機器翻譯者、語言代碼格式篩選)與 json3 解析(缺漏/損壞容錯、不去重) |
| url 隔開 `--`(選項注入修正,資安) | 已做:`WDwloadDlp`(`dwloadInWork`)與 `dwloadSubtitle` 之 url 皆在 `--` 之後;修前 `WDwloadDlp('--version', fp)` 回 `[outputNotFound]`,修後 `[dlpFailed] … is not a valid URL` |
| 429／逾時 | 429 不重試不另立分類(主控裁示);要求確認不是機器人者為 `[botCheck]`,同樣不重試(晚於 1.0.124);不設整體逾時(與主函數一致),yt-dlp 對持續少量送資料之連線不逾時,見規則帳本已知限制 |
| 入口檢測與 reject 次行(晚於 1.0.121;規則 R4 規則 7、R7) | 已做:兩入口之 `url` 收拒一致(純空白即拒);`WDwloadDlp` 之 `fp` 於下載前檢測(`[invalidFp]`;晚於 1.0.124 起以絕對路徑含 Windows 保留名之檢測,且檢測通過後才讀 opt);`funProg`、`langs` 經 `getOptReader` 只讀一般物件之自有屬性,兩入口皆有 `opt.debug`／`opt.funLog`;reject 次行除 yt-dlp 執行失敗之原文外只含固定詞彙與錯誤碼 |
| 字幕時間之判定 | 結案不做:`src/parseSubJson3.mjs` 之 `toMs` 不改用 wsemi `isenum`(主控 2026-12-23 裁定:會改變字幕時間之收拒範圍而效益低) |
| 待辦／缺口 | 純自動且無原文軌之影片、會員/年齡限制影片未實測;`live_chat` 僅以假資料與直播中影片之 `--list-subs` 驗證 |

## 測試

| 檔 | 內容 |
|---|---|
| `test/unit-subtitle.test.mjs` | R4:`pickSubTrack`(手動優先、langs 順序、大小寫、前綴邊界、機器翻譯、原文軌、json3 限定、代碼格式篩選、任意形狀 info 回 null)、`parseSubJson3`(時戳邊界、空白合併、缺漏/非預期項目、損壞/截斷、不去重、不重排)、匯出 |
| `test/api-dwloadSubtitle.test.mjs`、`test/tools/fakeDlpSub.mjs` | R4:假 yt-dlp 起真子行程、不連網:欄位、引數(兩次呼叫共用工作夾、`--`、`--playlist-items 1`)、dash 開頭 url、不取 ffmpeg 不連網、自動軌與 translated、langs(陣列/字串/大小寫/空白)、opt 檢測(K3/V9/V11/debug 警告一次不回顯)、noSubtitle(無字幕/僅 vtt/僅 live_chat)、playlist/multi_video、yt-dlp 失敗分類(含 429 不重試)、outputNotFound(含靜默改下載 vtt)、invalidOutput(含檔案讀不到)、工作夾於成功與各失敗路徑皆刪、併行、殘留 25h 刪/23h 留、重複行保留、奇異 event、url 檢測(非字串/空白/包裝字串/空字元)、exeNotReady、osNotSupported |
| `test/api-mainInputs.test.mjs` | R7、R4 規則 7:`WDwloadDlp` 之 `url`／`fp` 收拒與檢測順序(無效時不取執行檔、不起行程、不建夾)、`funProg` 之採用與不採用(一般物件、無原型物件、繼承、類別實例、函數、陣列、讀取拋錯、已撤銷之 Proxy)、`debug` 警告一次、每鍵只讀一次、`[exeNotReady]`／`[outputNotFound]`／`[copyFailed]` 之次行;不連網,並攔下寫到測試夾外之複製 |
| `test/api-optionInjection.test.mjs` | R5:真 yt-dlp.exe(本機鏡像)、不連外網:`--version`、`--help` 於兩入口皆回 `[dlpFailed]`…`is not a valid URL` |
| `test/dw_subtitle.test.mjs` | R4:真 YouTube 功能測試(**需外網**,R6):預期值由 oracle 導出;限流(`[httpError]`＋`HTTP Error 429`)與 `[botCheck]` 標 pending;手動軌、短網址與帶 list 參數、原文自動軌、機器翻譯軌、頻道頁 invalidUrl、不存在影片 unavailable、本次工作夾已刪;m3u8 noSubtitle 案之樣本改由本機服務供應(不連 jsDelivr,R6) |
| `test/unit-binManifest.test.mjs` | 清單形態、與 `bin/` 實檔一致、版本與 `yt-dlp.exe --version` 一致、清單即 `genBinManifest` 所產、README 節、`.gitignore`／`.gitattributes`、T1(含誘餌檔之 `npm pack`:①不得入包只列外部執行檔與壓縮檔、`bin/` 除清單外、`CLAUDE*.md`、`tmp/`、`test/_tmp/`、`.env`;②`sgud/` 與 `test/tools/` 隨包;2026-11-02 依 dspec 原則 2〈套件測試之 npm 包檢查〉)、src 無自寫下載、無 postinstall、相依版本、rollup external、主檔匯出形態 |
| `test/api-ensureBins.test.mjs` | T3~T8(本機 HTTP 伺服器扮 `raw.githubusercontent.com`、本地資料夾扮鏡像與快取,不連外網)、環境變數、套件根與 cwd 無關(子行程 `test/tools/ensureBinsChild.mjs`)、不轉傳 `floatingManifestUrl`;主函數類入口(攔截全域 `fetch`、攔截 `child_process.spawn` 改跑假 yt-dlp `test/tools/fakeDlp.mjs`、以假檔取代 `WFfmpeg.ensureBins`) |
| `test/api-workFolder.test.mjs` | 規則 R3(假 yt-dlp 起真子行程、`TEMP`/`TMP` 導向 `test/_tmp/workFolder/tmp`,不連外網):兩併行呼叫之工作夾互不相同且先結束者不動後結束者下載中之檔、yt-dlp 失敗／無輸出檔／複製失敗皆刪夾、早退(`invalidUrl`／`exeNotReady`)不建夾、殘留夾 25h 刪／23h 留／命名不符與同名檔案不動、`clean` 無作用、刪除失敗忽略並由之後呼叫清、被占用(EBUSY)重試、清理失敗(持續 `EPERM`／`EIO`／走訪中拋非 Error 值)不蓋過兩入口成功與失敗之結果(15 案,dl765) |
| `test/unit-workFolder.test.mjs` | src 無 `clean`／`Downloads`／`fsCleanFolder`、24 小時常數單一、README 與功能測試不含 `clean` 選項、`wsemi` 相依下限 1.9.90 |
| `test/tools/fakeRun.mjs`、`test/tools/fakeDlp.mjs` | 主函數類測試共用夾具:攔截全域 `fetch` 與 `child_process.spawn`、假 `WFfmpeg.ensureBins`;假 yt-dlp 依 url(須為 `--` 之後唯一引數,否則離開碼 2)末段分 `fail`／`nofile`／正常,`FAKE_DLP_GATE` 為閘門令併行呼叫確定同時在跑;攔截 `fs.copyFileSync`,目標在該案夾外者不寫入而記錄;引數含 `--write-info-json`／`--load-info-json` 者交 `fakeDlpSub.mjs` |
| `test/unit-parseDlpError.test.mjs` | yt-dlp 錯誤分類(含 `botCheck`、`remuxFailed`) |
| `test/api-output.test.mjs` | R3 規則 5、R8、R10:就位、同一 `fp` 之多次呼叫、yt-dlp 之引數與工作目錄、`workFolderFailed`(假 yt-dlp,不連網) |
| `test/api-progress.test.mjs` | R9:`funProg` 失敗、多軌累加、輸出切塊(假 yt-dlp 依腳本輸出,不連網) |
| `test/dw_container.test.mjs`、`test/tools/mediaServer.mjs` | R3、R8~R10:真 yt-dlp＋ffmpeg 對本機伺服器(樣本由 `ffmpeg.exe` 當場產生;不連網,`ffmpeg.exe` 首次須下載) |
| `test/unit-readme.test.mjs`、`test/tools/readmeChild.mjs` | README 之範例以子行程實際執行(下載以替身)、錯誤代碼表與 `src` 一致 |
| `test/unit-ytLimited.test.mjs`、`test/tools/ytLimited.mjs` | R6:真實網路案標 pending 之判定(只限 429 與 `botCheck`) |
| `test/tools/tmpEnv.mjs` | 測試期間改指 `TEMP`／`TMP` 並還原 |
| `test/dw_mp4.test.mjs`、`test/dw_m3u8.test.mjs` | 功能測試(R6,2026-11-25 tdlp632 改):`yt-dlp.exe` 以本機鏡像供檔(`test/tools/dwMirror.mjs`);`ffmpeg.exe` 於 `before` 經共用取得點 `ensureFfmpeg()`(`test/tools/ffmpegBins.mjs`)取得,`this.timeout(FFMPEG_BUDGET_MS)`(`fsEnsureBinsBudget` 以 `concurrent: true` 求得,約 122 分)對齊下載預算,經 `w-ffmpeg` 公開入口取得,跨程序只下載一次(wsemi 1.9.75 起之鎖);`dw_mp4` 仍下載 YouTube 真實影片(**需外網**,網路不穩會紅,刻意不略過);`dw_m3u8` 之 m3u8 樣本由本機 HTTP 服務供應(`test/tools/sampleServer.mjs`,樣本 `test/fixtures/hls/`),且測試期間 `yt-dlp.exe` 之對外請求一律經不通之代理(只截斷 `yt-dlp.exe`,Node 自身之 `fetch` 不受影響) |
| `test/unit-ffmpegBins.test.mjs` | R6(t633b 改):`w-ffmpeg` 清單之分片數對照(供事件彙總)、`FFMPEG_BUDGET_MS` 為 `concurrent: true` 之值、`calcFfmpegLockLimitMs`(呼叫 `fsEnsureBinsBudget`)隨鏡像與 `totalMs` 變動且每分片不低於預設每檔上限、經**公開入口** `WFfmpeg.ensureBins` 以停住之 `fetch` 讀鎖 `owner.json` 之 `limitMs` 黑箱對照、wsemi ≥ 1.9.76／`w-ffmpeg` ≥ 1.0.61 且其 `dist` 含 `E_LOCK_TIMEOUT` 與 `lock-wait`、取得點呼叫公開入口(替換 `WFfmpeg.ensureBins` 為證)且只傳 `names`／`onTrace`(不傳 `totalMs`)、全部測試檔與工具無 `w-ffmpeg/` 深層匯入之掃描、取得點行為(共用同一次取得、失敗不記住)、`W_DLP_TEST_TRACE` 事件紀錄(白名單欄位)與 `test/tools/ffmpegTrace.mjs` 彙總 |
| `test/api-sampleServer.test.mjs` | R6:本機樣本服務(只綁 127.0.0.1、播放清單與分段逐位元同 w-demores 原檔〔sha256 釘住〕、Range、404／405 並記錄、關閉釋放埠)與 `isolateExternal()`(對外請求經不通之代理、還原原值) |
| `test/unit-testNetworkGuard.test.mjs` | R6:靜態接線掃描——真跑主函數之檔恰 3 個且 `before` 依序「`this.timeout(FFMPEG_BUDGET_MS)` → `ensureFfmpeg()` → `setupMirror`」、`it` 內不取、不直引 `w-ffmpeg`;測試與工具不含 CDN 網域;樣本消費者用本機服務與 `isolateExternal`;YouTube 案保留並於 README／rulebook 註明需外網 |

最近一次驗證(2026-12-30,dl1801 輪;排程第 1801 項〔四件外審 20 條〕、第 1031 項、第 645 項;基準 1.0.124,yt-dlp 2026.12.12;規則 R3、R4、R6～R10):
- 全套 `npm test`(平行,離線)**298 passing、0 pending、0 failing**;另以連網補跑 `dw_mp4`、`dw_subtitle`:7 passing、1 pending(機器翻譯字幕一案遇 YouTube 限流),`dw_mp4` 所釘之檔案大小於加入 `--remux-video mp4` 後不變.
- 發布前相依提升至 wsemi ^1.9.130(w-ffmpeg ^1.0.97 不變)後重跑全套.以固定種子之隨機輸出 460 組(單軌、多軌,有無片段數)驗進度回報:整段送出與任意切開之結果相同、不倒退、片段總數正確;同一 `fp` 併發 46 組皆恰一個成功且檔案為其內容.
- 修前紅:改前之 `src/` 與 README 配最終之測試(10 檔)80 紅,其中 49 為本輪各條之重現,29 為量測方式改變(工作夾改由子行程之工作目錄取得),2 為符號連結案(替身所致).逐項改回 32 項,全數轉紅.
- 變異(主控之機械變異工具,改動行之 367 項抽樣 200、104 行皆涵蓋):首輪殺 162、存活 38;28 項補案後重跑全殺,10 項為等價(以差分驗證與窮舉佐證).
- 新舊對拍:替身 254 案差 2、真 yt-dlp 對本機伺服器 5 案差 2,皆為刻意之改變或替身所致.
- eslint `src test` 0 錯誤;JSDoc 實跑成功;暫存夾實建 UMD 之外部依賴與匯出形狀同改前、無 `import.meta`(體積 257 KB → 346 KB,來自 wsemi 之原子複製與遮蔽函數).

較早之歷輪驗證 8 段已移至 `sgud/state/state_rounds_20261223.md`(只搬移、未改寫;需要某輪之細節時以代號或日期 Grep 該檔).

## 更新 yt-dlp.exe

見 `yt-dlp.md`:替換 `bin/yt-dlp.exe` → `node toolg/genBinManifest.mjs` → `npm test` → exe 與清單同一提交推 GitHub master.管控端 `update-ytdlp.mjs`／`watch-ytdlp.mjs` 之路徑須改(見 2026-10-29 bin-dlp 報告).

## 已知缺口與待辦

- **含本次改造之 npm 版本發布前,`bin/yt-dlp.exe`、`bin/manifest.json`、`.gitattributes` 須已推上 GitHub master**,否則新版安裝取不到 `bin/yt-dlp.exe`(主幹清單 404 → 基準清單 → `bin/yt-dlp.exe` 404 → `E_HTTP`).
- 主幹模式依 wsemi 1.9.27 之限制:離線不取主幹清單,只用基準清單;鏡像 `manifest-last.json` 退路與雜湊不符重取主幹清單待 wsemi-run05.
- 舊版套件(≤1.0.51)在無 `yt-dlp.exe` 時依 `yt-dlp/manifest.json`(或 `yt-dlp/yt-dlp.exe`)自 master 取,master 移除 `yt-dlp/` 後得 404(明確錯誤);既有 `yt-dlp.exe` 之舊安裝不受影響.
- 行程被強制結束時 `bin-cache/<sha256>/` 內暫存檔之清理由 wsemi 處理;`os.tmpdir()/w-dwload-dlp/` 內之工作夾殘留則由之後任一次呼叫刪除逾 24 小時者(規則 R3).
- 單一呼叫持續逾 24 小時(如錄製直播)者,其工作夾於他呼叫開始時會被視為殘留而嘗試刪除(殘留判定只看工作夾本身之修改時間);本套件定位為下載檔案,不支援,README 已載明.- Node 24.22.1 之 undici 缺陷(與本套件程式無關):伺服端回應後關閉連線(`Connection: close`)且用戶端因背壓暫停讀取時,於 `Parser.finish` 拋未捕捉之 `AssertionError(assert(!this.paused))` 使行程結束;GitHub raw 為 keep-alive 故未見;測試夾具刻意不設 `Connection: close`.

## 外部執行檔之取得 `ensureBins`

- 現況(2026-12-15,wsemi 1.9.114;未發布): `src/ensureBins.mjs` 只把使用端之 `opt` 以 `callerOpt` 交給 wsemi `fsEnsureBins`,由 wsemi 一處檢測(非一般物件或不可讀即以 `E_ARG` 拒收,只取自有屬性、每鍵讀一次,不收 `pkgRoot`、`floatingManifestUrl`),本套件不自行解構.測試 `test/unit-ensureBinsOpt.test.mjs`(4 案).
