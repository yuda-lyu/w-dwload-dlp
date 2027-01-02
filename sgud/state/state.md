# w-dwload-dlp 狀態

## 外部執行檔(2026-10-29 起依制式規格,主幹模式)

規格:主控規格〈外部執行檔之存放下載校驗與離線〉;本套件為 A 類、主幹模式(主控帳本 G10 登記).規則見 `sgud/rule/rulebook.md` R1~R3(測試取得外部資源見 R6;下載結果、進度、取消與缺片段見 `rulebook_download.md` R8~R14).

| 項目 | 現況 |
|---|---|
| `bin/yt-dlp.exe` | yt-dlp stable **2026.12.12**(brotli **1.2.1**),入 git、**不入 npm 包** |
| `bin/manifest.json` | 制式清單 schema 1:`mode: "floating"`、`repo: yuda-lyu/w-dwload-dlp`、不帶 `commit`、`version`(yt-dlp 版本,取自 `bin/yt-dlp.exe --version`)、`files: [{ name, path, sha256, size }]`;由 `toolg/genBinManifest.mjs` 產生;入 git 且入 npm 包(取不到主幹清單時之基準清單) |
| `src/ensureBins.mjs` | 轉呼叫 wsemi `fsEnsureBins('bin/manifest.json', { pkgRoot, callerOpt: opt })`(使用端之 opt 由 wsemi 檢測);`pkgRoot` 以本檔位置推得(`src/`、`dist/` 皆為套件根下一層);不轉傳 `floatingManifestUrl` |
| `src/WDwloadDlp.mjs` | `await ensureBins({ names: 'yt-dlp.exe' })` 取 yt-dlp.exe、`await WFfmpeg.ensureBins({ names: 'ffmpeg.exe' })` 取 ffmpeg.exe(`import WFfmpeg from 'w-ffmpeg'`,rollup external);失敗以字串 reject `[exeNotReady] …\n<錯誤碼> <說明>`(離線缺檔 `E_OFFLINE_MISSING` 時次行為 `offline: <缺之檔名> not in the cache or the mirror; to prepare offline, call ensureBins() … and read err.missing[] …`,檔名取自 `err.missing[].name`,不帶 sha256、路徑、網址、大小;由 `strExeNotReady` 組,`WDwloadDlp` 與 `dwloadSubtitle` 共用;2026-11-18 起,wsemi 1.9.64 之 V20;`err` 非 Error 或無字串訊息者次行只有錯誤碼,晚於 1.0.121);`ensureBins()` 之 `E_OFFLINE_MISSING` 訊息不帶值,sha256、大小、`cachePath`/`mirrorPath` 在 `err.missing[]`;`WDwloadDlp.ensureBins = ensureBins`(靜態屬性,主檔只有 default 匯出);不再 `process.chdir` |
| 工作夾(2026-10-29,bin-dlp2;規則 R3) | **每次呼叫用自己之工作夾** `os.tmpdir()/w-dwload-dlp/<now2strp()>-<genID(6)>/`(下載、合併、轉檔之中介檔皆在其內;由 `runInWork` 先建立並作為 yt-dlp 之工作目錄,`-o` 只給相對檔名,晚於 1.0.124),`finally` 以 `fsDeleteFolderSafe` 整夾刪除(成功與失敗皆然;2026-11-30 dl765 起依 wsemi 1.9.90 之同步結果物件契約直接呼叫、不檢查結果;占用類重試 `retries` 3〔預設〕,同步等待合計至多 0.3 s,仍刪不掉則忽略;取消者改以不阻塞之等待重試,見〈取消〉);**建立失敗者不進入刪除**,`TEMP` 逾 223 字元者於建夾之前即以 `[workFolderFailed]` 回報(晚於 1.0.125);結果檔以原子取代放到呼叫端之 `fp`(R10);**`opt.clean` 已移除**(不留別名);每次呼叫在 `ensureBins` 成功後先刪 `w-dwload-dlp/` 下命名符合 `reWork`、為資料夾、修改時間逾 `msStaleWork`(24 小時,單一常數)者(失敗忽略);主函數拆為 `WDwloadDlp`(前置檢查、取執行檔)、`runInWork`(工作夾生命週期,2026-11-04 起與 `dwloadSubtitle` 共用)與 `dwloadInWork`(於工作夾內下載並交付) |
| 取得順序 | 快取(`bin-cache/<sha256>/yt-dlp.exe` 或 `W_BIN_CACHE`)→ 鏡像(`W_BIN_MIRROR`)→ GitHub master(`https://raw.githubusercontent.com/yuda-lyu/w-dwload-dlp/master/bin/yt-dlp.exe`);連網呼叫先取 master 之 `bin/manifest.json`(取不到/無效 → 基準清單),離線不取主幹清單;任何來源皆以清單校驗 |
| 忽略規則 | `.npmignore`(2026-11-02 依 dspec〈自有套件之npm發布範圍〉原則 3 重排):首段完整抄錄 `.gitignore`(含 `test/_tmp`、`/bin-cache/`),其後只有第 1 條排除項 `/bin/*`、`!/bin/manifest.json`;`sgud/`、`docs/`、`test/`、`toolg/` 隨包(`npm pack --dry-run` 75 檔,其中 `sgud/` 3 檔);`.gitignore`:`/bin-cache/`;`.gitattributes`:`bin/** binary` |
| rollup UMD | `toolg/gDistRollup.mjs` external／globals 含 `os`、`url`、`crypto`、`stream`、`stream/promises`、`w-ffmpeg`(2026-10-29 暫存夾實建一次,`dist` 內無 `import.meta`,`require("w-ffmpeg")`,`ensureBins` 靜態屬性可用,套件根為 `dist/` 之上一層) |
| 相依 | `package.json`:`wsemi` ^1.9.90(1.9.90 起刪除 Safe 2 函數同步回結果物件,工作夾清理依賴之,見 R3;1.9.75 之 `fsEnsureBins` 具跨程序鎖、1.9.76 起有 `fsEnsureBinsBudget`,測試端取 `ffmpeg.exe` 與求時限依賴之,見 R6)、`w-ffmpeg` ^1.0.72(1.0.61 起 `dist` 內嵌 wsemi 1.9.76 以上而具鎖,測試端經其公開入口取得;其 `dist` 內嵌 wsemi,頂層升版對其無作用);無 `postinstall`;相依下限斷言:`unit-binManifest` 為 wsemi 1.9.27、w-ffmpeg 1.0.29(首個含 `fsEnsureBins` 之版本),`unit-ffmpegBins` 為 wsemi ≥ 1.9.76、w-ffmpeg ≥ 1.0.61 且其 `dist` 含鎖之程式碼,`unit-workFolder` 為 wsemi ≥ 1.9.90 |
| 已移除 | `src/autoDownloadFiles.mjs`、`downloadFiles.mjs`、`ensureDlpExe.mjs`、`parseDlpManifest.mjs`、`scripts/install.mjs`、`toolg/genManifest.mjs`、`yt-dlp/` 目錄、`test/tools/dlpServer.mjs` 及其三支測試(`unit-downloadFiles`、`unit-ensureDlpExe`、`unit-dlpManifest`;下載核心之測試已在 wsemi) |

## 下載結果、進度、取消與缺片段(晚於 1.0.124;規則 R8~R14,`rulebook_download.md`)

| 項目 | 現況 |
|---|---|
| 結果檔之容器 | 已做:一律 mp4(`--merge-output-format mp4` 加 `--remux-video mp4`,只換容器);無法換者 `[remuxFailed]` |
| 結果檔之就位 | 已做:原子取代(`fsCopyFileSafe`),失敗時既有 `fp` 不變;符號連結寫入其指向之檔;同一行程內同一位置以最後開始之呼叫為準,較早者 `[superseded]`;跨行程不協調(已知限制).晚於 1.0.125:就位位置於呼叫當時定案,下載期間上層連結改指他處者仍寫入原位置;就位之暫存檔刪不掉者於 `[copyFailed]` 第 3 行告知 |
| 進度回報 | 已做:`funProg` 拋錯或拒絕不影響下載、只印一次;影音分軌之片段數逐軌累加,以輸出檔名辨軌(同一軌重印總數者不佔下一軌,晚於 1.0.125);輸出以整列解析 |
| 取消(兩入口之 `opt.signal`,晚於 1.0.125;R11) | 已做:先於其餘選項判定,遭拒之呼叫不印其餘選項之警告(晚於 1.0.126);中止時終止 yt-dlp 與子孫、刪工作夾、以 `signal.reason` 原值 reject;呼叫時已中止者什麼都不做;就位後才中止者照常完成;非 `AbortSignal` 者 `[invalidSignal]`;落定後不留監聽.刪夾被占用時以不阻塞之等待重試至多約 5 秒,其他錯誤不重試(晚於 1.0.126) |
| 畫質上限(`WDwloadDlp` 之 `opt.maxRes`,晚於 1.0.125;R12) | 已做:以 `-S res:N` 取短邊不逾 N 之最高畫質,皆逾者取最低者;未給或非正整數者不加該引數,為最高畫質 |
| 失敗訊息之網址遮罩(晚於 1.0.125;R13) | 已做:原文內之網址只留來源與路徑及其後緊接之標點(標點晚於 1.0.126),`url` 之查詢值、密碼、相連之帳號與密碼單獨出現者以 `***` 取代,單獨之帳號不取代(wsemi 之設計),主機與首行不變;轉址所得網址之查詢值單獨出現者未遮(已知限制) |
| 來源缺片段(`[fragmentMissing]`、`opt.skipMissingFragments`,晚於 1.0.126;R14) | 已做:清單所列之片段(HLS;DASH 之 `SegmentTimeline`、`SegmentList`)缺任一段即失敗;由片長推算者(DASH 之編號加片長)只有某一軌於其 `Period` 之最末連續數段 404 視為該軌於該 `Period` 到此為止,多個 `Period` 者逐一判定;確定不完整時即終止 yt-dlp;涵蓋改由 ffmpeg 下載之 HLS;`skipMissingFragments: true` 者照原樣存檔.已知限制:等長且連號之 `SegmentTimeline`、`SegmentList` 分不出而依推算;多個 `Period` 而清單未給初始化片段者分不出界線,整軌視為一個 `Period`;未宣告長度之單一檔無從得知短少;直播未實測 |
| yt-dlp 設定檔 | 已做:兩入口皆 `--ignore-config`;不涵蓋外掛夾(已知限制) |
| 錯誤代碼 | 新增 `workFolderFailed`、`remuxFailed`、`superseded`、`botCheck`、`invalidSignal`;README 代碼表與 `src` 之一致由 `unit-readme` 守住 |
| 待辦／缺口 | 無(`dw_mp4` 之檔案大小預期值已於 2026-12-31 以真實 YouTube 重驗相符) |

## 下載字幕與 url 隔開(2026-11-04,wd72,Gitea #72;規則 R4、R5)

| 項目 | 現況 |
|---|---|
| `WDwloadDlp.dwloadSubtitle(url, opt)` | 已做:靜態屬性(主檔仍只有 default 匯出);只取 `yt-dlp.exe`、不取 `ffmpeg.exe`、套件不自行連網;第 1 次 `--write-info-json --flat-playlist --playlist-items 1 -- <url>` 取影片資訊,第 2 次 `--load-info-json`＋`--write-subs`／`--write-auto-subs`＋`--sub-langs <軌>`＋`--sub-format json3` 下載所挑之軌;工作夾與殘留清理與 `WDwloadDlp` 共用 `runInWork`;resolve 結構化資料(`segments`、`plainText`、`timestampedText` 等),reject 為字串首行 `[代碼] …`;`opt.langs` 預設 `['zh-TW','zh-Hant','zh','en']`(README 明載)、`opt.debug`／`opt.funLog`(經 wsemi `getOptReader`,晚於 1.0.121) |
| `src/pickSubTrack.mjs`、`src/parseSubJson3.mjs` | 已做:挑軌(手動優先、依 langs、自動軌先取非機器翻譯者、語言代碼格式篩選)與 json3 解析(缺漏/損壞容錯、不去重) |
| url 隔開 `--`(選項注入修正,資安) | 已做:`WDwloadDlp`(`dwloadInWork`)與 `dwloadSubtitle` 之 url 皆在 `--` 之後;修前 `WDwloadDlp('--version', fp)` 回 `[outputNotFound]`,修後 `[dlpFailed] … is not a valid URL` |
| 429／逾時 | 429 不重試不另立分類(主控裁示);要求確認不是機器人者為 `[botCheck]`,同樣不重試(晚於 1.0.124);不設整體逾時(與主函數一致),yt-dlp 對持續少量送資料之連線不逾時,需要限時者給 `opt.signal`(R11) |
| 入口檢測與 reject 次行(晚於 1.0.121;規則 R4 規則 7、R7) | 已做:兩入口之 `url` 收拒一致(純空白即拒);`WDwloadDlp` 之 `fp` 於下載前檢測(`[invalidFp]`;晚於 1.0.124 起以絕對路徑含 Windows 保留名之檢測,且檢測通過後才讀 opt);`funProg`、`langs` 經 `getOptReader` 只讀一般物件之自有屬性,兩入口皆有 `opt.debug`／`opt.funLog`;reject 次行除 yt-dlp 執行失敗之原文外只含固定詞彙與錯誤碼 |
| 字幕時間之判定 | 結案不做:`src/parseSubJson3.mjs` 之 `toMs` 不改用 wsemi `isenum`(主控 2026-12-23 裁定:會改變字幕時間之收拒範圍而效益低) |
| 待辦／缺口 | 純自動且無原文軌之影片、會員/年齡限制影片未實測;`live_chat` 僅以假資料與直播中影片之 `--list-subs` 驗證 |

## 測試

| 檔 | 內容 |
|---|---|
| `test/unit-subtitle.test.mjs` | R4:`pickSubTrack`(手動優先、langs 順序、大小寫、前綴邊界、機器翻譯、原文軌、json3 限定、代碼格式篩選、任意形狀 info 回 null)、`parseSubJson3`(時戳邊界、空白合併、缺漏/非預期項目、損壞/截斷、不去重、不重排)、匯出 |
| `test/api-dwloadSubtitle.test.mjs`、`test/tools/fakeDlpSub.mjs` | R4:假 yt-dlp 起真子行程、不連網:欄位、引數(兩次呼叫共用工作夾、`--`、`--playlist-items 1`)、dash 開頭 url、不取 ffmpeg 不連網、自動軌與 translated、langs(陣列/字串/大小寫/空白)、opt 檢測(K3/V9/V11/debug 警告一次不回顯)、noSubtitle(無字幕/僅 vtt/僅 live_chat)、playlist/multi_video、yt-dlp 失敗分類(含 429 不重試、無 `ERROR` 者以離開碼與末列說明)、outputNotFound(含靜默改下載 vtt)、invalidOutput(含檔案讀不到)、工作夾於成功與各失敗路徑皆刪、併行、殘留 25h 刪/23h 留、重複行保留、奇異 event、url 檢測(非字串/空白/包裝字串/空字元)、exeNotReady、osNotSupported |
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
| `test/api-signal.test.mjs`、`test/tools/holdDir.mjs` | R11:兩入口同一組案(各時機之取消、無效值、監聽數、共用 `signal`、逾時、`TEMP` 之改指、刪不掉之工作夾),另有只屬一入口者(假 yt-dlp,不連網);`holdDir` 為占用資料夾之子行程 |
| `test/dw_signal.test.mjs` | R11:真 yt-dlp＋ffmpeg 對本機伺服器,執行中取消後行程與子孫皆已結束、工作夾已刪、`fp` 原檔不變(不連網,`ffmpeg.exe` 首次須下載) |
| `test/unit-watchFragments.test.mjs`、`test/tools/dlpFragmentSamples.json` | R14:判定之純函數,以真 yt-dlp 與 ffmpeg 之輸出樣本(33 種情形,含兩個與三個 `Period`)與組出之輸出驗證 |
| `test/api-fragment.test.mjs` | R14:`WDwloadDlp` 之接線:兩串流之列與片段資訊檔確實交到判定處(假 yt-dlp 重播上列樣本,不連網) |
| `test/dw_fragment.test.mjs` | R14:真 yt-dlp＋ffmpeg 對本機伺服器之各情形、ffmpeg 之字樣、提早終止(不連網,`ffmpeg.exe` 首次須下載) |
| `test/unit-readme.test.mjs`、`test/tools/readmeChild.mjs` | README 之範例以子行程實際執行(下載以替身)、錯誤代碼表與 `src` 一致 |
| `test/unit-ytLimited.test.mjs`、`test/tools/ytLimited.mjs` | R6:真實網路案標 pending 之判定(只限 429 與 `botCheck`) |
| `test/tools/tmpEnv.mjs` | 測試期間改指 `TEMP`／`TMP` 並還原 |
| `test/dw_mp4.test.mjs`、`test/dw_m3u8.test.mjs` | 功能測試(R6,2026-11-25 tdlp632 改):`yt-dlp.exe` 以本機鏡像供檔(`test/tools/dwMirror.mjs`);`ffmpeg.exe` 於 `before` 經共用取得點 `ensureFfmpeg()`(`test/tools/ffmpegBins.mjs`)取得,`this.timeout(FFMPEG_BUDGET_MS)`(`fsEnsureBinsBudget` 以 `concurrent: true` 求得,約 122 分)對齊下載預算,經 `w-ffmpeg` 公開入口取得,跨程序只下載一次(wsemi 1.9.75 起之鎖);`dw_mp4` 仍下載 YouTube 真實影片(**需外網**,網路不穩會紅,刻意不略過);`dw_m3u8` 之 m3u8 樣本由本機 HTTP 服務供應(`test/tools/sampleServer.mjs`,樣本 `test/fixtures/hls/`),且測試期間 `yt-dlp.exe` 之對外請求一律經不通之代理(只截斷 `yt-dlp.exe`,Node 自身之 `fetch` 不受影響) |
| `test/unit-ffmpegBins.test.mjs` | R6(t633b 改):`w-ffmpeg` 清單之分片數對照(供事件彙總)、`FFMPEG_BUDGET_MS` 為 `concurrent: true` 之值、`calcFfmpegLockLimitMs`(呼叫 `fsEnsureBinsBudget`)隨鏡像與 `totalMs` 變動且每分片不低於預設每檔上限、經**公開入口** `WFfmpeg.ensureBins` 以停住之 `fetch` 讀鎖 `owner.json` 之 `limitMs` 黑箱對照、wsemi ≥ 1.9.76／`w-ffmpeg` ≥ 1.0.61 且其 `dist` 含 `E_LOCK_TIMEOUT` 與 `lock-wait`、取得點呼叫公開入口(替換 `WFfmpeg.ensureBins` 為證)且只傳 `names`／`onTrace`(不傳 `totalMs`)、全部測試檔與工具無 `w-ffmpeg/` 深層匯入之掃描、取得點行為(共用同一次取得、失敗不記住)、`W_DLP_TEST_TRACE` 事件紀錄(白名單欄位)與 `test/tools/ffmpegTrace.mjs` 彙總 |
| `test/api-sampleServer.test.mjs` | R6:本機樣本服務(只綁 127.0.0.1、播放清單與分段逐位元同 w-demores 原檔〔sha256 釘住〕、Range、404／405 並記錄、關閉釋放埠)與 `isolateExternal()`(對外請求經不通之代理、還原原值) |
| `test/unit-testNetworkGuard.test.mjs` | R6:靜態接線掃描——真跑主函數之檔恰 5 個(含 `dw_signal`、`dw_fragment`)且 `before` 依序「`this.timeout(FFMPEG_BUDGET_MS)` → `ensureFfmpeg()` → `setupMirror`」、`it` 內不取、不直引 `w-ffmpeg`;測試與工具不含 CDN 網域;樣本消費者用本機服務與 `isolateExternal`;YouTube 案保留並於 README／rulebook 註明需外網 |

最近一次驗證(2027-01-02,含同日續作;來源缺片段之判定、多個 `Period`、外審採納之 4 條;晚於 1.0.126,wsemi 1.9.138,yt-dlp 2026.12.12;規則 R14、R11、R13,連帶 R9、R10):
- 全套(平行,離線;不含會連 YouTube 之 `dw_mp4`、`dw_subtitle`,共 24 檔)連跑 2 次皆 **614 passing、0 failing**;`dw_m3u8` 以斷網守門另跑通過;`dw_fragment`、`api-fragment`、`api-signal` 合跑 10 次無偶發.**發布前須連外補跑 `dw_mp4`、`dw_subtitle`**.
- 修前紅:第一段 40 紅(對 1.0.126),續作 51 紅(對第一段之定稿);改前即綠者為完整者照存、維持既有代碼、`skipMissingFragments: true`、ffmpeg 字樣、單獨之帳號照留、占用類重試至上限等保護性案.
- 變異(主控之機械變異工具,未抽樣):第一段三檔改動行 601 項;續作 547 項(`src/watchFragments.mjs` 整檔 490 項,其餘兩檔之改動行 57 項),首輪殺 487,其餘 60 項中 1 項補案後被殺,57 項為等價,2 項為無窮迴圈(皆附可重跑之證據).
- 新舊對拍:下載入口 129 筆(假 yt-dlp),對 1.0.126 之結果改變者皆為來源缺片段,`skipMissingFragments: true` 者與 1.0.126 無差異;遮蔽 120,000 筆,查詢值、片段值、密碼出現於輸出者 0.真 yt-dlp＋ffmpeg 對本機伺服器 43 種情形皆合於 R14.
- eslint `src test` 0 錯誤;JSDoc 實跑成功;暫存夾實建 UMD 之外部依賴與匯出形狀同改前、無 `import.meta`(379 KB → 384 KB).
- 該輪請示之裁定(主控):多個 `Period` 之 DASH 以各 `Period` 為片長推算之單位,不設網站或張數之例外(已實作,R14 規則 1、3).

前一次驗證(2026-12-31,dl1961 輪;排程第 1961 項〔`opt.signal` 與外審 6 條〕;基準 1.0.125,wsemi 1.9.132,yt-dlp 2026.12.12;規則 R3、R9～R11):
- 全套(平行,離線;不含會連 YouTube 之 `dw_mp4`、`dw_subtitle`,共 22 檔)**383 passing、0 pending、0 failing**;`api-signal`(62 案)、`dw_signal`(4 案)單獨各連跑 20 次無偶發.
- 修前紅:改前之 `src/` 與 README 配最終之測試,本輪各條之重現案皆紅;改前即綠者為[與改前相同][就位後才取消照常完成][字幕語言先後](以改寫法變異證明)等保護性案.
- 變異(主控之機械變異工具,改動行之 358 項抽樣 200、106 行皆涵蓋):首輪殺 188、存活 12;4 項補案後重跑全殺,8 項為等價(附可重跑之證據).
- 新舊對拍(不給 `signal`):替身 3,700 組,相異者皆屬本輪刻意之改變(同一軌重印之總數、`TEMP` 逾 223 字元、暫存檔殘留之說明、上層連結改指).
- eslint `src test` 0 錯誤;JSDoc 實跑成功;暫存夾實建 UMD 之外部依賴與匯出形狀同改前、無 `import.meta`(354 KB → 356 KB).
- 同日主控續作(R9 規則 2 之上限、R12、R13;wsemi 1.9.133):全套含真實 YouTube **416 passing、1 pending、0 failing**;自擬變異 16 項全殺;eslint 0 錯誤.前一次全套之 `dw_mp4` 曾因 YouTube 對音軌回 403 而紅,單獨重跑即過,屬對方當下之限制.
- 該輪兩項請示之裁定(主控,皆維持現狀):未給 `signal` 者 yt-dlp 之解壓夾仍在 `TEMP`;`TEMP` 為 180～223 字元者仍回 `[execFailed]`.

較早之歷輪驗證 9 段已移至 `sgud/state/state_rounds_20261223.md`(只搬移、未改寫;需要某輪之細節時以代號或日期 Grep 該檔).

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
