# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 來源缺片段之判定(2027-01-02;規則 R14)

- **離開碼 0 不代表完整**:yt-dlp 2026.12.12 對 4xx 之片段重試 10 次後印 `fragment not found; Skipping fragment N ...` 即略過,離開碼 0;對 5xx 與內容短少者亦略過,但最後印 `ERROR` 並以離開碼 1 結束,且其間仍把其餘片段抓完.ffmpeg 下載之 HLS 則一律略過而為 0,連 5xx 與內容短少亦然.
- **不可用 `--abort-on-unavailable-fragments`**:DASH 只給編號規則與片長者,片段數由 yt-dlp 以整體片長推算,音軌比片長短一點,末段即 404 而內容其實完整;加該旗標則此類一律失敗.
- **資訊檔不記清單之寫法**:`InfoExtractor._parse_mpd_periods` 產出之片段只有網址(或路徑)與 `duration`,分不出來自 `SegmentTimeline` 或編號規則.可用者只有結果之形狀:推算者每段等長且網址為連號;不符任一項即為清單所列.等長且連號之清單與推算者之結果逐字相同,無法再分.
- **ffmpeg 對同一段印兩列,只認後一列**:`Failed to open segment N of playlist M` 為該次開啟失敗,`Segment N of playlist M failed too many times, skipping` 才是確定略過;編號為媒體序號而非第幾段.以真程式釘住字樣之測試放在 `dw_fragment`,換版而字樣改變時會紅.
- **`ERROR: ` 之後接的是 `\r`**:yt-dlp 於片段失敗時印 `ERROR: \r[download] Got error: …`.整理樣本時把 `\r` 也當換行切開,同一份樣本即由 `[httpError]` 變成 `[dlpFailed]`;樣本須保留列內之 `\r`.
- **兩串流之先後只在即時讀取時成立**:`stdout` 印出輸出檔名後才起該軌之 ffmpeg,故 `stderr` 之識別碼可對到剛印出之軌;把兩串流各自存成整段再依序餵入,軌號即錯.重播樣本須依原先後交錯.
- **本機伺服器量不出提早終止之效果**:回應不到 1 毫秒,終止 yt-dlp 所需之約 0.1 秒內其餘重試已全部發完,改前改後請求數相同.每個回應加上 50～200 毫秒延遲(接近真實網路)才看得到差別;驗[已提早終止]之測試則把後面之片段扣住不回.
- **終止 yt-dlp 者都要先改指 `TEMP`**:強制結束之 yt-dlp 會留下約 30.8 MB 之解壓夾(見下節);缺片段者也會終止它,故未給 `signal` 之呼叫亦須把 `TEMP` 指到工作夾.
- **變異檢查先窄後寬**:主函數之測試檔寫有 `this.timeout(180000)`,命令列之單案逾時無效,懸置之變異每項等到總時限(299 秒).改以 mocha `--require` 預載一個把 `timeout()` 壓在 30 秒之模組;先只跑與改動相關之案(不平行、遇紅即停),可殺者每項 1～6 秒,未殺者再以完整檔案組定案.
- **兩軌之樣本須有一軌與另一軌不同**:驗[取得該軌自己之片段資訊]時,若兩軌同為清單所列,取錯軌亦得同一結果而測不出;改為一軌清單所列、一軌推算,並各以兩種先後餵入.
- **多個 `Period` 之軌由 yt-dlp 依序串接**(`_merge_mpd_periods`):只有屬性相同(解析度、編碼、位元率等)之軌才串成一軌,屬性不同者成為不同格式而只取其一.造樣本時各 `Period` 之屬性須相同、片段檔名須不同,否則得到的不是多 `Period` 之軌,或兩段之網址相同而看不出取錯.資訊檔不記 `Period`,唯一之界線是各 `Period` 開頭那個沒有 `duration` 之初始化片段.
- **進度列 `(frag i/N)` 之分子是已完成之片段數,不是編號**:10 段略過第 5 段後收第 6 段,印出的仍是 `(frag 4/10)`;略過整軌最末段之後則不再印任何進度列.要判斷[略過之後又收到哪一段],只能靠略過列之編號加上[片段依序下載]:略過第 i 段後所收到者即第 i+1 段.
- **把既有缺口釘成預期之案**:先前有一案以[初始化片段之計數]為名,實際斷言第 2 個 `Period` 整個取不到仍為完整.改判定單位時,先列出會因此變紅之既有案,逐案看它斷言的是規則還是當時之結果,不直接改期望值.
- **遮蔽工具之對拍以結構產生輸入**:原文由[前文、網址、其後標點、後文]組成,理想輸出由結構直接得出,不用被測之正規式;另以 4 種錯誤之實作驗其有鑑別力.查詢值全為標點且路徑亦以標點結尾時,保留之標點會與路徑之標點湊成該值而一併被遮,屬多遮,不是洩漏.
- **測試閘之等待以分鐘計**:本輪兩次取鎖各等 16 分鐘.把樣本、行為表、對拍、全套測試寫成一支依序執行之腳本,一次取鎖做完;各項輸出各寫一檔,途中即可先看.

## 取消、辨軌與暫存夾長度(2026-12-31,dl1961,第 1961 項;規則 R3、R9～R11)

- **離線守門只管 node 行程**:以攔截 `net`、`dns` 之方式斷網跑全套時,`yt-dlp.exe` 自己之連線照樣出得去,`dw_mp4`、`dw_subtitle` 會真的連到 YouTube(本輪基準執行即誤連一次).要不連外,測試執行一律明列檔案而不含此二檔,不靠旗標.
- **強制終止 yt-dlp 之代價**(2026.12.12,真行程實測):yt-dlp.exe 為兩層行程(外層解壓、內層執行),加上 ffmpeg 皆會結束,自取消至落定約 0.1～0.9 秒(曾 3.2 秒);但外層來不及清除其解壓夾 `_MEI…`,每次在 `TEMP` 留下約 30.8 MB.把該行程之 `TEMP`、`TMP` 指到工作夾即隨之刪除.
- **剛終止之行程其檔案未必立即放開**:24 次中工作夾與解壓夾各有 1 次要約 0.75～1.2 秒才刪得掉,逾 `fsDeleteFolderSafe` 預設之 0.3 秒;一般完成者未見.故只有取消後才用較長之非阻塞重試.
- **`execProcess` 之終止也經 `cp.spawn`**(啟動 `taskkill.exe`):以替身攔截 `cp.spawn` 之夾具若把它一併換掉,行程實際沒被終止,測試卻只表現為逾時.
- **yt-dlp 對播放清單發兩次請求**:第 1 次只看標頭即放棄,第 2 次才讀內容.要讓它停在讀清單處,須停住第 2 次.
- **`TEMP` 之長度有三段**:170 字元以下正常;180 起 yt-dlp.exe 自身無法解壓;逾 223 時工作夾不能作為子行程之工作目錄.後兩者改前皆表現為 `[execFailed]`,只看代碼分不出來.
- **廣告片段之總數列不是純數字**(`Total fragments: 3 (not including 1 ad)`):以數字判定者會略過它,須由進度列之 `(frag i/n)` 補上.
- **`signal.reason` 可為任何值**:無原型之物件與 Symbol 交給 `String()` 或樣板字串會拋錯,故接到拒絕值後先看 `signal.aborted`,不先轉字串;測試之斷言訊息亦不可內插該值.
- **[取得剛完成]與[下一步之前]之空檔只有一個微任務**:另呼叫一次 `ensureBins()` 再數微任務之取消點會落在空檔之後,案子照綠而該檢查拿掉也不紅(變異檢查才發現).改為攔 `signal.removeEventListener`(取得完成時必先移除監聽),於該刻取消即準確命中.
- **變異檢查之耗時取決於判殺檔之先後與單案逾時**:測試檔內之 `this.timeout(180000)` 蓋過命令列之 `--timeout`,懸置之變異每項等 180 秒.以預載把 `Suite`、`Context` 之 `timeout()` 壓在 30 秒,並依被變異之行先跑最可能判殺之檔(集合不變),200 項由估計 2 小時降為 62 分.
- **等 100 毫秒 × 50 次之上限不以實等驗**:攔截 `fs.rmSync` 與 `setTimeout` 計次與間隔即可,每案由 5 秒降為數毫秒;另留一案以真的占用資料夾驗[等得到].
- **取消類之案,於改前版須逐案各起一個測試行程**:改前版不理會取消,前案留下之行程與工作夾使後案於取消之前之前置斷言即紅(`EPERM`、工作夾數不符),此種紅不是該案之證據.跑前清空測試夾,並看紅因是否為[取消後仍完成]或逾時.

## 結果檔、進度與設定檔(2026-12-30,dl1801,第 1801 項;規則 R3 規則 5、R8～R10)

- **以真程式重現外審之主張,結果常與所述不同**:外審稱單一 webm「寫出 dl.webm 而回 `[outputNotFound]`」;以真 yt-dlp 對本機伺服器實跑,舊引數(`-o` 不帶副檔名)寫出無副檔名之 `dl`,被原樣存成 `.mp4`——真正之缺陷是副檔名與內容不符而不報錯,比找不到檔更難察覺.
- **`-o` 之值會被展開三種東西**:輸出樣板 `%(欄位)s`、環境變數 `%名稱%`、`$名稱`(另有起首之 `~`).把 `%` 寫成 `%%` 仍漏 `$名稱`,`--paths` 兩種環境變數皆漏;七種上層夾名只有「`-o` 只給相對檔名、以子行程工作目錄指定夾」全數通過.代價是工作夾須由本套件先建立.
- **`yt-dlp.exe` 自己也展開暫存夾路徑**:其啟動程式解壓到 `TEMP` 時會展開 `%名稱%`,夾名含已存在之環境變數者根本無法啟動(`[execFailed]`).測特殊夾名時避開,否則紅的不是本套件.
- **wsemi `fsIsFile` 預設不跟進連結**:對符號連結一律回 false,要判斷「連結指向檔案」須 `{ followLink: true }`.本機無建立檔案符號連結之權限時以替身測,替身須連 `lstatSync`、`statSync` 一併模擬,才看得出這種差別(初次實作即因此把正常連結當成懸空).
- **原子取代之副作用**(新舊對照實測):目標被他行程開著時,直接覆寫可成功而改名得 `EPERM`;取代後檔案之建立時間會變;唯讀、資料夾、上層夾不存在、硬連結、junction 之結果與直接覆寫相同.
- **進度解析之切塊缺陷只在特定切點出現**:`format(s):` 列被切開才得到 `NaN`,一般切塊測不到;以 1、7、64 位元組逐一切並與一次送出者比對整串回報.
- **攔截 `readdirSync` 之測試**:工作夾刪除之走訪與本套件自己之列舉呼叫形式相同(皆不帶選項),只能以次數區分,不能以引數.
- **計數類程式碼之變異存活集中在 0 與 1**:每軌片段數為 1、第一段之前即失敗、百分比未滿 1% 或整數不變,這些輸入在一般樣本中都不出現;寫多軌累加之測試時先列這幾格.
- **檢測順序之單一參考**:「先檢測必給參數、再讀 opt」以同套件另一入口與同類下載套件為準;wsemi 內部兩種順序各半,不能當依據.

## reject 次行去原生訊息與入口檢測(2026-12-23,dl1499,第 1499 項;規則 R4 規則 7、R7)

- **`getErrorMessage` 不是「只取訊息」**(wsemi 1.9.123 實測):Error 之 `message` 讀取拋錯且帶可列舉欄位(`code`、`path`)者回欄位之 JSON;`message` 為物件者回該物件之 JSON;`message` 為空而有 `cause` 者回 cause 之訊息.三者皆可能帶出路徑.來源為 wsemi 檔案函數之 `error`(固定詞彙)時可用;來源不受本套件控制之值(`strExeNotReady` 之 `err`)只取 Error 之字串 `message`.
- **`fsReadJson` 與 `JSON.parse(readFileSync)` 之差**:去除檔首一個 BOM(放寬);`success` 可為 `null`、`0`,故失敗只能以 `error !== undefined` 判定.`fsReadText` 保留 BOM,與 `readFileSync(…, 'utf8')` 相同.
- **V8 之 JSON 解析訊息只帶檔首約 10 字之片段**:驗「不回顯內容」之夾具,標記須置於檔首 10 字內,否則修前亦綠.
- **`[execFailed]` 之次行可含執行檔路徑**:`execProcess` 無法啟動程式時之 reject 為 `spawn[ENOENT]` 加原生訊息,經 `parseDlpError` 之 `raw` 帶出;屬 yt-dlp 執行失敗之契約,帳本列為例外,不可寫成「一律不含路徑」.
- **入口檢測之無效 `fp` 案須配寫檔守門**:相對路徑或空白之 `fp`,在檢測被拿掉(修前版、變異)時會真的把輸出檔複製到工作目錄(套件根).`test/tools/fakeRun.mjs` 攔 `fs.copyFileSync`(wsemi 之 `fsCopyFile` 取同一個 `fs` 物件之屬性,故攔得到),目標不在該案夾內即記錄並拋錯.

## wsemi 1.9.90 刪除函數改同步(2026-11-30,dl765,第 765 項下游,Gitea #253、#255;規則 R3)

- **只升 wsemi 不改呼叫端的後果**:`await fsDeleteFolderSafe(fdWork).catch(() => {})` 之 `.catch` 對結果物件呼叫即拋 `TypeError`,在 `finally` 內蓋過本次結果——修前紅實跑(1.9.90＋舊呼叫)五個不連網測試檔 47 案紅、41 案綠,紅案為走到工作夾清理之呼叫(直接拋出該 `TypeError`,或使 reject 值成為物件而非字串).升套件前先 Grep 回傳值之 `.catch`／`.then`／`Promise.all` 用法.
- **量「同步等待可否接受」以實機獨占開檔**:子行程 `fs.openSync(fp, fs.constants.O_RDONLY | 0x10000000)`(libuv 之 `UV_FS_O_EXLOCK`,不共用刪除)可重現 Windows 占用(一般 `openSync` 帶共用刪除,重現不出);刪該夾得 `EPERM`.呼叫前排一個 0 ms 計時器,量其實際觸發時刻即阻塞時間.結果:舊版約 108 ms 後放棄(Node `rmSync` 內層等待,同步),新版持續占用約 322 ms、4 次嘗試,第 1 次重試時放開則約 102 ms 刪成;無占用時 3 個 1 MB 檔之工作夾刪除中位數新 1.26 ms、舊 1.16 ms.舊版只重試 `EBUSY`,對此實際情形從未重試.
- **相依之連帶範圍**:本次升版只有頂層 `wsemi` 變動;`w-ffmpeg` 之 `dist` 內嵌自己那份 wsemi(只 `require` Node 內建模組),`toolg/` 所用之 `w-package-tools` 各入口不匯入 wsemi.
- **變異用鏡像根**(`tmp/` 內,結束即清):只複製 `src`、`test`、`bin`、`package.json`、`README.md`,模組向上解析到本庫 `node_modules`;鏡像根內不可放殘缺之 `node_modules/wsemi`(會截斷解析),故讀 `node_modules/wsemi/package.json` 之相依下限案另用一個只放該檔之鏡像根.

## 測試取得 ffmpeg.exe 與樣本(2026-11-25,tdlp632,排程第 632 項;規則 R6)

- **`w-ffmpeg` 之公開 UMD 入口與頂層 wsemi 無關**:`w-ffmpeg` 1.0.60 之 `dist/w-ffmpeg.umd.js` 把 wsemi 打包進去(發布時之版本,無鎖),頂層 `node_modules/wsemi` 升到 1.9.75 對 `WFfmpeg.ensureBins` 與 `WDwloadDlp` 內部之取得**皆無作用**(`npm ls` 顯示 deduped 1.9.75 會讓人誤以為已套);深層入口 `w-ffmpeg/src/ensureBins.mjs` 才經頂層 wsemi(有鎖).實測兩程序同時對空快取取得:公開入口每分片取 2 次(共 10 次、約 27 秒、無等候),深層入口每分片 1 次(共 5 次、另一程序 `lock-wait`、約 10 秒).故 tdlp632 輪暫以深層入口作測試之共用取得點;**已解(2026-11-25 t633b)**:`w-ffmpeg` 1.0.61 之 `dist` 內嵌 wsemi 1.9.76(`lock-wait` 在 dist 內),取得點已改回公開入口 `WFfmpeg.ensureBins`.檢查法:`grep -c "E_LOCK_TIMEOUT" node_modules/w-ffmpeg/dist/*.umd.js`(0＝無鎖).
- **取得處之時限以函式庫之預算函式求得,不自寫算式**(2026-11-25 t633b 改;原 tdlp632 自寫算式並把 `totalMs` 收緊為 300000 使預算約 33 分):`fsEnsureBinsBudget('bin/manifest.json', { pkgRoot: <w-ffmpeg 套件根>, names: 'ffmpeg.exe' })`(wsemi ≥ 1.9.76,與鎖之上限同一算式,依清單與環境之 `W_BIN_MIRROR`、`W_BIN_OFFLINE`):預設 `totalMs` 600000、5 分片、無鏡像＝3665000 ms(約 61 分);並行時等候者最壞先等他方、他方失敗才自行取得,`before` 時限取**兩倍**(約 122 分).傳給下載函式之每檔上限不得短於其預設,故不傳 `totalMs`(收緊之取捨撤回:26 MB 分片於約 87 KB/s 以下即 `E_TIMEOUT_TOTAL`).`FFMPEG_PARTS` 仍寫在 `test/tools/ffmpegBins.mjs`,但只供 `ffmpegTrace` 判定空快取驗收須見到之下載次數,由 `unit-ffmpegBins` 對 `w-ffmpeg` 清單守住,預算不依賴它.
- **測「取得點呼叫公開入口」之法**:替換 `WFfmpeg.ensureBins` 為替身(呼叫時才取屬性,故可換),再讓提供者 `get()`,斷言替身被呼叫 1 次、只帶 `names`／`onTrace`;同時暫設 `W_BIN_OFFLINE=1`,使工具若改回深層入口(修前紅或變異)也只讀快取、不連網下載.深層匯入之靜態掃描只比對以 `import`／`export` 起頭之行與動態 `import(`,否則他檔(如 `unit-testNetworkGuard`)內之 `/from 'w-ffmpeg/` 正規式字面會誤報.`FFMPEG_BUDGET_MS` 之斷言用「≥ 兩倍之鎖實際記錄上限」(env 設鏡像時預算只會更大),精確值只對 `calcFfmpegLockLimitMs({ mirror: '', offline: false })` 比,以免測試隨環境變數漂移.
- **驗收之確定性替身**:本機網路快(122 MB 約 10~80 秒)時,舊版不會真的撞上 180 秒;以 `--timeout 5000` 配清空 `node_modules/w-ffmpeg/bin-cache` 可確定性重現逾時型紅(舊:`it` 內隱式取得 → `Timeout of 5000ms exceeded`,且下載於逾時後才完成,與事故同形;新:取得點之 `before` 自給時限 → 綠).
- **模擬外網斷線之法**:`HTTP_PROXY`／`HTTPS_PROXY` 指向不通之埠、`NO_PROXY=127.0.0.1,localhost`:yt-dlp(Python)遵守,Node 之 `fetch` 預設不遵守(故不影響 ffmpeg 之下載);`test/tools/sampleServer.mjs` 之 `isolateExternal()` 即此法,消費樣本之案據此與網路是否暢通無關.
- **樣本檔與 git 換行**:播放清單(146 位元組文字)若存檔,autocrlf 環境下檢出會變 CRLF 而雜湊改變,故以常數內建於服務(LF);二進位分段 `segment_000.ts` 存於 `test/fixtures/hls/`(依 dspec 測試隨包,312 KB,遠小於 10 MB 門檻).

## 字幕入口與選項注入(2026-11-04,wd72,Gitea #72)

- **yt-dlp 2026.10.26 字幕行為(皆實測)**:①字幕軌無 json3 時 `--sub-format json3` **不報錯**,印 `WARNING: No subtitle format found matching "json3" for language zh-Hant, using vtt` 後改下載 `dl.zh-Hant.vtt`,離開碼 0(`jfXg5ZslKg4` 之自動軌 `zh-Hant`〔僅 vtt〕;同片另有手動 `zh-Hant`〔有 json3〕);②自動軌第 1 筆格式常為無 `name` 之 vtt(`TXcnAHNA0RU` 之 `zh-Hans`:`[{ext:vtt},{ext:json3,name:…},…]`),`name` 要取 json3 該筆;③純自動字幕影片(`9bZkp7q19f0`)157 軌皆有 json3,第 1 筆為 `ab`(Abkhazian,機器翻譯),原文軌為 `ko-orig`;④`live_chat`(ext `json`)出現在**直播中**之影片(`mhJRzQsLZGg` 之 `--list-subs` 為 `live_chat json`),曾直播之回放(`was_live`,試 5 部)之 info.json 無此鍵——有則因無 json3 被排除;⑤有 CC 字幕之直播回放,自動軌名稱為 `<語言>-<手動軌代碼>`(如 `ab-en-uYU-mmqFLq8`),手動軌代碼本身為 `en-uYU-mmqFLq8`(非標準 BCP47),沒有 `-orig`.
- **`--sub-langs` 之值是正規式**(yt-dlp 以 `值$` 錨定比對,`-` 開頭者為排除):語言代碼取自 yt-dlp 回傳之字典,仍篩 `^[A-Za-z0-9][A-Za-z0-9_-]*$` 才列入,同時避免特殊字元進入輸出檔名.
- **頻道頁**(`@YouTube/videos`):不加 `--flat-playlist` 時 `--playlist-items 1:2` 要約 5.6 秒且逐一解析影片;加後約 2.6 秒;`--flat-playlist` 不限項目時列舉 199 項約 4.1 秒(列舉全部才得知是清單,項目多的頻道會更久),故再加 `--playlist-items 1`(仍 2.6 秒,`_type` 仍 `playlist`).`--write-info-json` 對播放清單寫出之 info.json 不含 `entries`(約 3 KB);`_type` 為 `playlist`;單一影片之 `_type` 為 `video`.
- **429**:連續呼叫後機器翻譯軌(`zh-Hant`、`ko`)下載字幕回 `ERROR: Unable to download video subtitles for 'zh-Hant': HTTP Error 429: Too Many Requests`(info 呼叫與原文軌通常不受影響);分類為 `[httpError]`.功能測試只把此型(`[httpError]` 且含 `HTTP Error 429`)標 pending,其餘錯誤照常失敗;預期值由 oracle(直接以 yt-dlp 取同一影片資訊)導出,不寫死特定軌,前提不成立以 `[fixture changed upstream]` 失敗,別於函數缺陷.
- **yt-dlp 逾時**(本機 127.0.0.1 伺服器實測,`tmp/` 腳本結束即清):伺服器接受連線不回應 → 約 23 秒 `ERROR: [generic] x: Unable to download webpage: … Read timed out. (read timeout=20.0)`;伺服器每 3 秒送 1 位元組(標頭永不結束)→ 80 秒仍不結束(per-read 逾時不觸發),可能無限等待.wsemi `execProcess` 有 `opt.timeout`(殺行程樹),本套件主控裁示不加.
- **真實 json3 之特性**(4 份樣本):`tStartMs` 皆有;手動軌無 `aAppend`;自動軌有 `aAppend:1` 之換行 event(`segs` 僅 `\n`)與 `acAsrConf`、`tOffsetMs`、`isSpeakerChange`;連續相同行 0 筆(故不去重,保持與 segments 一對一);滾動前綴(下一行以上一行為前綴)偶有.
- **測試夾具**:`test/tools/fakeDlp.mjs` 要求 url 為 `--` 之後唯一引數(否則離開碼 2),使「漏加 `--`」令全部主函數類測試轉紅(修前紅 9 案);選項注入另以真 yt-dlp.exe 驗(`test/api-optionInjection.test.mjs`,`--version`/`--help` 不連外網,修前回 `[outputNotFound]`).`createFakeRun` 一律攔截 `cp.spawn`,要用真 yt-dlp 之測試自建環境(本機鏡像＋`W_BIN_OFFLINE=1`＋只替換 `WFfmpeg.ensureBins`).
- **變異/修前紅腳本**(`tmp/wd72/`,結束即清):`mutate.mjs`(逐項取代 src 後跑相關測試,`--reporter json` 取失敗數,結束還原並比對 sha256)＋`redrun.mjs`(以 `git show HEAD:` 還原主檔並隱藏新模組,跑新測試).`src` 為 CRLF,Edit 工具會保留 CRLF,Write 新檔為 LF,收尾以腳本統一轉 CRLF(`.gitattributes` 雖未設 `text`,`core.autocrlf=true`).mocha `--no-parallel` 載入失敗之測試檔(`ERR_MODULE_NOT_FOUND`)會使整次執行中止而無 json 結果,修前紅要分檔跑.

## 併行呼叫與工作夾(2026-10-29,bin-dlp2)

- **根因**:`dw_mp4`、`dw_m3u8` 兩功能測試在 `mocha --parallel` 下各在一個 worker 行程,共用同一下載夾,且皆 `clean: true`(`fsCleanFolder` 整夾)→ 後開始者清掉先開始者下載中之檔 → `[outputNotFound] … it may be removed during downloading`.改造前下載夾在執行檔旁(同樣共用),屬既有缺陷;`clean` 之 JSDoc 自承「單一程序執行時」才可用,即**並行即互相破壞之設計**,不是時序偶發.修法是消除共用(每次呼叫自有工作夾)而非調 `clean` 或加鎖.
- **工作夾由 yt-dlp 寫檔時自動建立**(沿用 bin-dlp 輪之 `Downloads` 作法,功能測試實證可行),故不另 `mkdir`,也不新增錯誤碼;結束時 `finally` 整夾刪(`fsDeleteFolderSafe`:被占用時重試,失敗忽略).刪除失敗**不可**蓋過本次結果(`finally` 內拋錯會取代 `return`／rejection);原以 `.catch(() => {})` 達成,**wsemi 1.9.90 起改為直接呼叫**(該函數同步回結果物件而不拋錯,見上方 dl765 節).
- **殘留清理只看工作夾本身之修改時間**(`statSync(fd).mtimeMs`),不掃夾內檔案;名稱以 `reWork` 認(`^\d{14}-[0-9A-Za-z]{6}$`),與 `mkIdWork`(`now2strp()-genID(6)`)成對,有測試保證「呼叫所產生之名稱確為清除所認得」(逾時後的自己之殘留夾被清掉).`Dirent.isDirectory()` 對連結為 false,故不會跟進連結.
- **併行案不用 sleep**:假 yt-dlp(`test/tools/fakeDlp.mjs`)以環境變數 `FAKE_DLP_GATE` 為閘門——寫好 `.part` 後建立 `<gate>-<url 末段>.started`,等 `<gate>-<末段>` 檔出現才繼續;測試輪詢 `.started` 後才斷言,再逐個放行,故「A 先結束時 B 下載中之檔仍在」是確定性的.案例中途失敗時 `afterEach` 放行全部閘門並 `allSettled`,否則假行程與未處理 rejection 殘留到下一案.
- **`os.tmpdir()` 在 Windows 每次呼叫都讀 `process.env.TEMP`／`TMP`**(Node 24 實測),測試把兩者導到 `test/_tmp/workFolder/tmp` 即可隔離殘留清理案,不碰使用者暫存夾;並以 `assert(os.tmpdir() === 導向處)` 防導向失效.
- **刪除失敗之模擬**:攔截 `fs.rmSync`(只對工作夾路徑底下拋 `EPERM`,其餘透傳).wsemi 之 `fsDeleteFolder`／`fsDeleteFolderSafe` 皆經 default import 之 `fs` 於呼叫時查 `rmSync`,攔截有效(1.9.90 亦然,另可攔 `readdirSync` 模擬走訪中失敗);1.9.90 起 `EPERM` 屬可重試碼,`fsDeleteFolderSafe` 試 4 次(同步等待合計 0.3 s)才回 `{ error }`(舊版不重試而立即 reject).攔截前先暖機一次(快取就緒),使攔截只影響工作夾.
- **變異腳本**(`tmp/` 內,結束即清):以字串取代逐項改壞 `src/WDwloadDlp.mjs`,每項先 `node --check` 確認語法有效再跑相關三檔,以 mocha json reporter 取失敗標題判定 killed;`src` 為 CRLF,多行取代前須把 `\n` 轉 `\r\n`;結束(含中途失敗)必寫回基準檔並比對 sha256.
- **測試鎖會久等**:其他套件(如 wsemi 負載試驗)可獨占兩槽數十分鐘,`quiet-run --lock` 會排隊;排隊中之指令於取得鎖時才讀檔,等待期間不要改動它會跑的 `src/`、測試檔.先寫完測試與文件,鎖到手再一次跑完.

## 外部執行檔改制式規格(2026-10-29,bin-dlp)

- **主幹模式之行為(wsemi 1.9.27)**:連網呼叫每次先取一次主幹清單(`raw.githubusercontent.com/<repo>/master/<manifestPath>`),取不到/無效/非本套件之清單 → 基準清單(npm 包內 `bin/manifest.json`);離線不取主幹清單;清單雜湊不符時**不**重取清單、不退基準清單,直接 `E_HASH_MISMATCH`;快取夾之 `manifest-last.json` 只作紀錄.測試的做法:主幹清單載「小假檔」(300 KB 線性同餘位元組)的新版,基準清單用真 `bin/yt-dlp.exe`,可同時驗兩種來源而不重複搬 23 MB.
- **`w-ffmpeg` 不能以 `src/ensureBins.mjs` 打包進本套件 UMD**:其 `pkgRoot` 取自 `import.meta.url`(rollup 換成 dist 檔位置),打包後會指到本套件根而讀到本套件的清單.作法:`import WFfmpeg from 'w-ffmpeg'`(主檔為 UMD,`require` 即函數＋靜態屬性 `ensureBins`)、rollup external 列 `'w-ffmpeg'`;呼叫處用 `WFfmpeg.ensureBins(...)`(呼叫時才取屬性,測試才能替換).
- **主函數類入口之測試**:`child_process.spawn` 可直接替換 `cp.spawn = …`(wsemi `execProcess` 以 default import 的 `cp.spawn(...)` 呼叫,呼叫時才查屬性),假 spawn 記錄參數後改跑 `node test/tools/fakeDlp.mjs …` 以保留真實子行程語意;`w-ffmpeg` 之清單雜湊固定,無法以假檔經鏡像供檔,故替換靜態屬性 `WFfmpeg.ensureBins`(它在 w-ffmpeg 自己的測試涵蓋)。全域 `fetch` 攔截前先放一個「應被攔到」的對照案,否則攔截失效時其他案之「未連網」斷言恆真.
- **版本標示**:`yt-dlp.exe --version` 輸出即 tag(`2026.10.26`,約 1.5 秒),`genBinManifest.mjs` 以它寫入清單 `version`,不手填、不另留 `yt-dlp-ver.txt`.
- **`genBinManifest` 於主幹模式用 `fs.readdirSync('bin')` 列舉**:新換之 exe 尚未 `git add`,`git ls-files` 會列不到.
- **舊版失敗模式**(2026-10-29 以本機 404 伺服器實測):1.0.51 在無 exe 時先取 `yt-dlp/manifest.json` → `E_MANIFEST_HTTP`(HTTP 404,不留檔);1.0.41 等未校驗版以 `fsDownloadFile` 取 `yt-dlp/yt-dlp.exe` → 以字串 reject `failed to download url[…]: status[404]`.皆為明確錯誤、非靜默;`WDwloadDlp` 包成 `[exeNotReady]`.既有 `yt-dlp.exe` 之舊安裝直接採用,不受影響.
- 為測試而替換 `process.env.W_BIN_*`、`globalThis.fetch`、`cp.spawn`、`WFfmpeg.ensureBins` 者,一律於 `after` 還原;`--parallel` 下各檔在不同行程,互不影響.

## 下載驗證(2026-10-27;下載、校驗、快取已於 2026-10-29 改由 wsemi `fsEnsureBins` 實作,以下為當時累積之經驗,留作參考)

- **GitHub raw 快取**:`github.com/<owner>/<repo>/raw/refs/heads/<branch>/<path>` 回 302 至 `raw.githubusercontent.com/...`,**丟棄查詢字串**(加 `?t=` 無效);目標回 `Cache-Control: max-age=300`、`X-Cache`/`Source-Age`,即推送後最久約 5 分鐘內清單與 exe 可能不同步.
- **測試夾具不可設 `Connection: close`**:Node 24.22.1 之 undici 在伺服端回應後即關連線、用戶端因背壓暫停讀取時,會於 `Parser.finish` 拋未捕捉之 `AssertionError(assert(!this.paused))` 使整個行程結束(修前之 wsemi 下載同樣中).夾具保持 keep-alive,且 `reset()` 不要銷毀閒置連線(用戶端重用已被關掉的連線會偶發 ECONNRESET).
- **wsemi 1.9.21 之 `fsDownloadFile`** 已先寫 `<fp>.download` 再更名並核對 content-length(分塊傳輸不核對),故「連線被切斷」已不會在正式檔名留殘檔;未被擋住的是內容完整但雜湊不符、分塊乾淨結束但短少、清單與 exe 不同步.
- **`npm pack --dry-run --json`**:新版 npm 回傳以套件名為鍵之物件(非陣列),解析要兩種都接.
- **undici 錯誤形狀**:網路錯誤為 `TypeError('fetch failed' / 'terminated')`,原因在 `cause`(`ECONNREFUSED`、`UND_ERR_SOCKET`);系統層檔案錯誤才在頂層帶 `syscall`.`pipeline` 因他處錯誤銷毀寫入串流時,寫入串流也會對同一錯誤物件發 `error`,判斷是否為檔案錯誤要看 `syscall`,不能只看「寫入串流發過 error」.
- **時間界限要涵蓋寫入端**:`AbortSignal` 只傳給 `fetch` 時,本文讀完後等待寫出(`_final`)/關閉的階段不受約束;`pipeline(..., { signal })` 才會連寫入串流一併中止.整體時間用 `performance.now()`(單調),`Date.now()` 受系統校時影響.
- **暫存檔所有權**:以 `wx` 排他建立失敗(EEXIST)的同名檔不屬於本次下載,清理時不可刪(外審以固定亂數名實測會刪掉另一下載的檔);判斷「是否為檔案錯誤」看頂層錯誤的 `syscall`,是否為 EEXIST 看 `code`.
- **外審 sol 的收穫形狀**:找得到的多是「改壞實作而測試仍綠」的缺口(拿掉 `touch()`、每請求各給一份總時間、略過更名時的雜湊比對、忽略 content-encoding、刪掉 `.npmignore` 規則)——寫完測試後自己做變異(拿掉檢查再跑)最有效.
- **npm 包檢查之斷言口徑(2026-11-02,dspec〈自有套件之npm發布範圍〉)**:`sgud/`、`docs/`、`test/`、`toolg/`、`script.txt` 隨包,測試只可斷言「外部執行檔與壓縮檔、`bin/` 除清單外、`CLAUDE*.md`、`tmp/`、`test/_tmp/`、`.env` 不在」,並斷言 `sgud/`、`test/tools/` 在;誘餌檔要放在會入包之位置(如 `src/__x__.exe`)才證明得了斷言有效,放在 `bin/` 只證明 `.npmignore` 規則有效.`.npmignore` 首段依原則 3 須逐行等於 `.gitignore`(含註解);原先把 `test/_tmp`、`/bin-cache/` 放在第 1 條段而首段缺這兩行,生效結果相同但不合原則 3.
- **wsemi 1.9.64 起 `E_OFFLINE_MISSING` 訊息不帶值(V20)與本套件之字串包裝**(2026-11-18):`WDwloadDlp`／`dwloadSubtitle` 之 `[exeNotReady]` 次行原轉抄 `ensureBins` 之訊息(含 sha256、路徑);訊息改版後轉抄之內容已不含值,但其「見此錯誤之 missing 欄位」對字串使用者無意義,故改由 `strExeNotReady` 重組:離線缺檔時只列 `err.missing[].name` 與固定說明(離線準備請呼叫 `ensureBins()` 並讀 `err.missing[]`),其餘錯誤碼沿用原說明.測試以假 `WFfmpeg.ensureBins`(`fakeRun` 之 `ffMode: 'offline'`,訊息與 `missing` 帶逐筆相異之值)確認包裝只取檔名不轉抄訊息;變異(包裝還原為轉抄)使 5 案轉紅.
- **測試中 mocha 逾時**:`autoDownloadFiles()` 走預設重試(間隔 20/40/60 秒),測試要觸發失敗路徑時用確定性錯誤(如回 404)而非網路例外,否則測試要等 2 分鐘.
