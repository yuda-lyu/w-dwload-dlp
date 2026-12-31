# 規則帳本:下載結果與進度

本檔為 `rulebook.md` 之分冊,收 `WDwloadDlp` 之結果檔、進度回報、yt-dlp 引數、兩入口之取消與畫質上限之規則(R8～R12)與失敗訊息之遮罩(R13);R1～R7、破壞性變更紀錄與已知限制在 `rulebook.md`.R8～R10 為 2026-12-29 dl1801(排程第 1801 項;四件外審)所立,R11 為 2026-12-31 dl1961(排程第 1961 項)所立,R12 為同日加 `opt.maxRes` 時所立.

## R8 兩入口執行 yt-dlp 時皆不讀使用者之設定檔

- **為何**:yt-dlp 預設讀使用者設定檔,其內之 `--simulate` 使兩入口找不到輸出檔而失敗,`--no-progress` 使進度消失,`-o`、`-f`、`--exec` 等亦會改變行為;呼叫端無從得知.
- **規則**:
  1. 兩入口每次執行 yt-dlp 之引數皆以共用之 `argsBase` 起首(`--ignore-config --newline --no-playlist --encoding utf-8`),不各自列一份.
  2. 新增之 yt-dlp 執行站點同樣取 `argsBase`;測試內直接執行 yt-dlp 作 oracle 者亦加 `--ignore-config`(作為[設定檔確實生效]之對照者除外).
- **涵蓋範圍**(yt-dlp 2026.12.12 實測,不加旗標時逐一確認會被讀取):`%APPDATA%/yt-dlp/config`、`%APPDATA%/yt-dlp.conf`、使用者資料夾之 `yt-dlp.conf` 與 `.yt-dlp/config`、工作目錄之 `yt-dlp.conf`、執行檔旁之 `yt-dlp.conf`,加旗標後六處皆不讀.
- **盤點指令**:`git grep -n --untracked "\.\.\.argsBase" -- src`(應 2 處:`dwloadInWork` 之 `cmdDl`、`dwloadSubtitleInWork` 之 `cmdCommon`);`git grep -nE --untracked "execProcess\(" -- src`(應 2 處,引數皆由上列兩者組成).
- **站點全集**:執行 yt-dlp 3 次(影音 1、字幕 2),皆已套.
- **把關測試**:`test/api-output.test.mjs`〈running yt-dlp〉(引數,含字幕之兩次執行)、`test/dw_container.test.mjs`〈settings of the user〉(真 yt-dlp:暫存之 `APPDATA` 與執行檔旁之設定檔,附[不加旗標時確實生效]之對照).

## R9 進度回報:不影響下載、各軌累加、不因輸出切開之位置而異

- **規則**:
  1. **`funProg` 之失敗不影響下載**:一律經 `emitProg`(wsemi `evem`＋`evEmit`)呼叫,同步拋出任何值與回傳被拒之 Promise 皆接住;每次下載只印第 1 次之失敗(`console.log` 固定訊息 `MSG_PROG`,原錯誤經 `getDiag` 遮蔽,秘密為 `getDiagSecrets` 所取之 url 與其查詢值),其後之進度照常呼叫.檔案已就位者一律 resolve.不直接呼叫 `funProg`.
  2. **影音分軌之片段數逐軌累加**:`tracks` 每軌一項 `{ fn, na, nn }`,`na`、`nn` 回報各軌之和;完成回呼與失敗訊息之 `progress: nnf/naf` 同一來源.軌數不逾 `format(s):` 列所載之格式數.第 2 軌之總數於其開始時才知道,故 `na` 於該時增加,而百分比以階段計,不倒退(`prog` 單調遞增).
     - **以輸出檔名辨軌,不以總片段數之印出次數**(2026-12-31,dl1961;原依次數者,同一軌印兩次即佔掉下一軌之位置,4＋3 段之兩軌得 `(100, 8, 8)`).依據(yt-dlp 2026.12.12 實跑,本機伺服器):每軌開始依序印 `Total fragments: N`、`[download] Destination: <檔名>`、進度列;分軌者各軌檔名必不同(帶 `.f<format>.`),同一檔名再次出現即同一軌重來.總片段數先記為待歸屬,見檔名列(或進度列)才歸入該檔名之軌:已有該軌者以新值取代(不小於已下載數),沒有者新增,軌數已滿而檔名不同者不取其總片段數;檔名列出現時沒有待歸屬之總片段數者(沒有片段資訊之檔)不列為軌,不佔軌數.總片段數印出後、檔名印出前即失敗者:尚有未開始之軌且前面各軌皆已下載完,才視為下一軌而計入失敗訊息之總數,否則視為同一軌重來而不計.
     - 同一軌重印之自然成因於本版未能以本套件之固定引數造出:片段 500、截斷、404 之重試皆不重印,播放清單 503 直接失敗;只有同一網址給兩次且加 `--force-overwrites` 時見到同一檔名之兩列重印.故測試以該實跑之輸出形式為樣本.
     - **`nn` 與片段比例以總數為上限**(2026-12-31):分段 mp4 之初始化片段(`EXT-X-MAP`)計入 yt-dlp 之序號而不計入總數,末段之進度列為 `(frag 38/37)`(YouTube 實測).
  3. **某軌無片段資訊時仍回報**:多軌而部分軌無片段資訊者,該軌期間 `nn` 不變,改以百分比之整數有增加為回報條件.
  4. **stdout 以整列解析**:`cbStdout` 所收之一段可於任一處切開,經 `mkLines` 緩衝成整列才交 `parseLine`,行程結束後以 `end()` 交出未換行之末列.stderr 全部收齊後才由 `parseDlpError` 分列.多位元組字元由 `execProcess` 之串流解碼接好.
- **盤點指令**:`git grep -nE --untracked "funProg\(\.\.\.|emitProg\(|evEmit\(" -- src`(應 4 處:`ev.on` 內呼叫 1、`evEmit` 1、`emitProg` 呼叫 2);`git grep -nE --untracked "cbStdout" -- src`(應 1 處,`dwloadInWork` 之 `execProcess`,值為 `outLines.put`).
- **站點全集**:回報站點 2(下載中、完成),皆經 `emitProg`;收 stdout 者 1(`dwloadInWork`),已套;收 stderr 者 2(`dwloadInWork`、`runDlp`),收齊後才解析,刻意不逐列.
- **把關測試**:`test/api-progress.test.mjs`(拋錯與拒絕 × 下載中與完成、印出次數與遮蔽、多軌累加與不倒退、總數只在進度列者、有無片段資訊混合、只有 1 段之軌、第一段之前即失敗、同一軌於進度列之前或之後重印總數〔兩軌段數相同與相異、單軌、三軌、總數變更、無片段資訊〕、沒有片段資訊之檔不佔軌數、未滿 1% 與同一整數百分比不重複回報、輸出以 1、7、64 位元組切塊與一次送出者相同);`test/dw_container.test.mjs`(真 yt-dlp 之影音分軌 HLS,完成回呼為 `(100, 7, 7)`).
- **取捨**:`funProg` 原可藉拋錯中止下載(實為未捕捉之例外或錯誤型態不符之 reject),不保留;需要中止者給 `opt.signal`(R11),`funProg` 內亦可呼叫 `abort()`.

## R10 結果檔:一律 mp4,原子就位,同一位置以較晚之呼叫為準

- **規則**:
  1. **一律為 mp4**:`--merge-output-format mp4`(影音分軌)加 `--remux-video mp4`(單一格式而非 mp4 者;只換容器、不重新編碼,已為 mp4 者位元不變).無法換者以 `[remuxFailed]` reject:yt-dlp 失敗時由 `parseDlpError` 分類(`ERROR: Postprocessing: `),yt-dlp 正常結束而仍非 mp4(圖片等)時由 `dwloadInWork` 判定.不得把非 mp4 之內容存為 `fp`.
  2. **`-o` 帶 `.%(ext)s`**:檔名反映實際容器,才判得出是否為 mp4.結果檔以 `findOutput` 尋找:檔名前綴 `dl.` 且其後只有一個副檔名(分軌檔 `dl.f137.mp4`、下載中 `dl.mp4.part`、轉檔中 `dl.temp.mp4` 皆不符),有 mp4 者取 mp4;不以固定之兩個名稱尋找.
  3. **就位為原子取代**:以 wsemi `fsCopyFileSafe`(同夾暫存檔寫完再改名),失敗或中斷時既有之 `fp` 不變、不留暫存檔;暫存檔正被他程式占用而刪不掉者(`leftovers`)於 `[copyFailed]` 加第 3 行告知(固定詞彙與錯誤碼,不含路徑與檔名),檔名樣式載於 README 供使用端自行刪除.不用 `fsCopyFile`、`copyFileSync` 直接覆寫 `fp`.
  4. **`fp` 為符號連結**:指向檔案者寫入其實際位置,連結不變(維持改前之行為;`fsCopyFileSafe` 不寫入連結,故於登記時先取實際位置,就位前以 `fsIsFile` 確認所指之檔仍在);懸空連結、所指之檔於下載期間被刪者不建立其目標,回 `[copyFailed]`.
  5. **`fp` 於入口即轉為絕對路徑**,下載期間切換工作目錄不影響落點.
  6. **同一行程內同一位置以最後開始之呼叫為準**:入口檢測通過後、任何等待之前以 `enterTarget(fp)` 登記序號,鍵為 `fsRealPath`(取不到者用絕對路徑)之小寫;就位之前(其間無等待)`isLatest()` 為 false 者以 `[superseded]` reject 而不寫入.較晚之呼叫即使失敗,較早者亦不寫入(主控 2026-12-29 裁定之字面:已有較晚開始者即不寫入;結果只取決於開始之先後,不取決於快慢).**就位位置(`place`,`getPlace` 所得)亦於登記時定案**(2026-12-31,dl1961):判定先後之位置與寫入之位置須為同一處;原於就位時才依 `fp` 解析,下載期間上層連結改指他處時,較早之呼叫會寫到改指後之位置而蓋掉較晚呼叫之結果.上層資料夾取實際位置,檔名照 `fp` 所給(既有檔之大小寫隨之更新,同改前);`fp` 於下載期間才被換成連結者,`fsCopyFileSafe` 不寫入連結而回 `[copyFailed]`.呼叫結束即 `leave()`,該位置已無呼叫者時移除紀錄.不同行程之間不協調.
- **盤點指令**:`git grep -nE --untracked "fsCopyFile\b|copyFileSync|renameSync|writeFileSync" -- src`(應只有 `dwloadSubtitle` 之 JSDoc 範例 1 列);`git grep -nE --untracked "fsCopyFileSafe\(|placeOutput\(path" -- src`(各 1 處);`git grep -nE --untracked "enterTarget\(fpAbs|target\.leave\(|target\.isLatest\(" -- src`(應 3 處:登記、註銷、就位前確認各 1).
- **站點全集**:寫入使用端路徑之站點 1(`placeOutput`),已套;`dwloadSubtitle` 不寫檔,不適用.
- **把關測試**:`test/api-output.test.mjs`(寫到一半失敗、唯讀、資料夾、符號連結、懸空連結、junction、切換工作目錄、較早者先完成與後完成、大小寫與相對路徑與 junction 之同一位置、下載期間上層 junction 改指他處〔有無較晚之呼叫〕、下載期間 `fp` 被換成連結與連結所指之檔被刪、暫存檔刪不掉之說明、磁碟不存在而取不到實際位置、不同位置互不影響、較晚者失敗、紀錄移除、檢測未過者不算)、`test/dw_container.test.mjs`(真 yt-dlp＋ffmpeg:webm 換為 mp4 且軌道編碼不變、mp4 位元不變、網址無副檔名、vp8 為 `[remuxFailed]` 且舊檔不變).本機無建立檔案符號連結之權限者,該案以替身重現.
- **執行指令**:`node node_modules/mocha/bin/mocha.js --no-parallel test/api-output.test.mjs test/api-progress.test.mjs --timeout 180000`(約 10 秒,不連網);`node node_modules/mocha/bin/mocha.js --no-parallel test/dw_container.test.mjs --timeout 180000`(需 `ffmpeg.exe` 快取或首次下載,樣本由本機產生).

## R11 取消:兩入口之 `opt.signal`

- **為何**:兩入口不設整體逾時,對方持續少量送出資料時可能無限等待;呼叫端逾時後原只能放任該次下載繼續佔用網路、行程與工作夾.
- **規則**(兩入口相同;標明者除外):
  1. **讀取**:只經 `readSignal(rd)`(`getOptReader` 之 `strict`、wsemi `isAbortSignal`).未給、`undefined`、`null` 為不可取消;給了而非 `AbortSignal`,或讀取拋錯者以 `[invalidSignal]` reject,不比照其餘選項視為未給——呼叫端會以為可取消而實際不能.於必給參數檢測之後、任何等待與寫檔之前.
  2. **拒絕值一律為 `signal.reason` 原值**:不包裝、不轉字串、不經 `parseDlpError`;呼叫端以 `signal.aborted` 判斷是否為取消.
  3. **呼叫時已取消者什麼都不做**:不取執行檔、不建工作夾、不起子行程;`WDwloadDlp` 於 `enterTarget` 之前即 reject,故不使同一 `fp` 較早之呼叫成為 `[superseded]`.登記後才取消者不撤回登記(R10 規則 6 只取決於開始之先後).
  4. **凡等待之後,於起子行程、建夾、寫入、回報之前須以 `isAborted(signal)` 查一次**;其後至下一個等待之間不必再查(同步程式期間不會改變,惟 `funProg` 內可呼叫 `abort()`,故 `outLines.end()` 之後才查).就位後不再查,一律 resolve.
  5. **取得執行檔經 `untilAbort`**:取消即 reject;取得工作由各呼叫共用,照常做完,其失敗已接住.
  6. **執行 yt-dlp 時把 `signal` 交給 `execProcess`**:由其終止整棵行程樹(含 ffmpeg)並待其結束才拒絕,故刪夾在行程結束之後.
  7. **取消後不再呼叫 `funProg`**:於 `emitProg` 一處查.
  8. **給了 `signal` 者,yt-dlp 之 `TEMP`、`TMP` 指到工作夾**(`getOptAbort`),使其被終止時遺留之解壓夾隨工作夾刪除;工作夾路徑逾 150 字元(`LEN_TEMP_MAX`)者不改,否則 yt-dlp.exe 無法啟動.未給 `signal` 者不改環境(正常結束時由其自行清除).
  9. **落定後 `signal` 上不留監聽**:`untilAbort` 於落定前移除,`execProcess` 由 wsemi 移除.
  10. **未給 `signal` 者不增加等待次數**:`untilAbort` 直接回傳原 Promise,`getOptAbort` 回空物件.
- **盤點指令**(改到任一入口之流程時重跑,逐一對照下表):
  - 等待處:`git grep -nE --untracked "^[^*]*\bawait\b" -- src/WDwloadDlp.mjs`(應 11 處).
  - 查 `signal` 處:`git grep -nE --untracked "isAborted\(signal\)" -- src`(應 12 處,含定義 1);`git grep -nE --untracked "(untilAbort|getOptAbort)\(" -- src`(應 7 處,含定義 2).
  - 寫入處:`git grep -nE --untracked "fsCreateFolder\(|placeOutput\(path|emitProg\(|enterTarget\(fpAbs|execProcess\(" -- src`(應 7 處).
- **站點全集**:

| 站點 | 判定 |
|---|---|
| 登記輸出位置(`enterTarget`) | 已套:其前查 |
| 取得執行檔之等待 3 處(`WDwloadDlp` 之 yt-dlp 與 ffmpeg、`dwloadSubtitle` 之 yt-dlp) | 已套:`untilAbort`;失敗處先查 `signal` 才組 `[exeNotReady]` |
| 建立工作夾(`runInWork`,2 個呼叫端) | 已套:兩呼叫端皆於其前查 |
| 執行 yt-dlp 之等待 2 處(`dwloadInWork`、`runDlp`) | 已套:交 `signal`,結束後先查才分類錯誤 |
| 字幕第 2 次執行之前 | 已套:`runDlp` 結束後查,取消者以拒絕離開 |
| 回報進度(`emitProg`,2 個呼叫點) | 已套:函數內查 |
| 就位(`placeOutput`) | 已套:與最後一次查之間無等待 |
| 刪除工作夾之等待(`deleteWorkAborted`) | 刻意不套:已取消,等待有上限 |
| 轉手之等待(`return await fun(fdWork)`、`return await dwloadToTarget(…)`、`dwloadSubtitleInWork` 之 `await runDlp`) | 刻意不套:內層已查 |
| 就位之後、字幕第 2 次執行之後之讀檔與解析 | 刻意不套:皆無等待,不會於其間取消 |
| 殘留清理(`cleanStaleWork`) | 刻意不套:同步 |
| `WDwloadDlp.ensureBins` | 刻意不套:其選項由 wsemi 定,且取得工作由各呼叫共用 |

- **把關測試**:`test/api-signal.test.mjs`(假 yt-dlp,兩入口同一組案:未給、無效值、各時機、七種 `reason`、逐一微任務之取消點、執行檔剛取得之當下、監聽數、共用同一 `signal`、`AbortSignal.timeout`、`TEMP` 之改指與長度界線、刪不掉之工作夾;只屬一入口者:`funProg` 內取消、同一 `fp` 之先後、字幕第 2 次執行)、`test/dw_signal.test.mjs`(真 yt-dlp＋ffmpeg 對本機伺服器:下載片段中、交由 ffmpeg 下載中、讀影片資訊中取消後,行程與子孫皆已結束、工作夾與解壓夾已刪、`fp` 原檔不變;未取消者正常完成)、`test/unit-readme.test.mjs`(README 之限時範例照抄可執行).
- **執行指令**:`node node_modules/mocha/bin/mocha.js --no-parallel test/api-signal.test.mjs --timeout 180000`(約 1 分,不連網);`node node_modules/mocha/bin/mocha.js --no-parallel test/dw_signal.test.mjs --timeout 180000`(需 `ffmpeg.exe` 快取或首次下載,樣本由本機產生).

## R12 畫質上限:`WDwloadDlp` 之 `opt.maxRes`

- **為何**:未限制者取最高畫質,長片可達數 GB;只為擷取畫面或快速檢視者不需要.
- **規則**:
  1. **讀取**:經 `getOptReader`,以 wsemi `iseint(v, { min: 1 })` 判定,非正整數、`Infinity`、逾安全整數者視為未給(`opt.debug` 為 `true` 時警告一次);不用 `ispint`,其視 `Infinity` 為整數.
  2. **引數**:給了才於 `--` 之前加 `-S res:N`.`res` 為畫面短邊,故直式影片之 720 指寬 720;為排序而非篩選,全部格式皆逾 N 者取最低者,不因此失敗.不用 `-f` 之高度篩選(直式影片會取到過低之畫質,無相符者即失敗).
  3. 未給者引數與加此選項前相同.
- **盤點指令**:`git grep -n --untracked "maxRes" -- src`(讀取 1 處、使用 1 處,其餘為傳遞與說明).
- **把關測試**:`test/api-mainInputs.test.mjs`〈opt.maxRes〉(假 yt-dlp:引數與有效、無效值)、`test/dw_container.test.mjs`〈highest resolution to download〉(真 yt-dlp:橫式 3 種、直式 2 種畫質之本機樣本,以結果檔之實際尺寸判定).

## R13 失敗訊息內 yt-dlp 原文之網址遮罩

- **為何**:原文常帶完整網址(`Unsupported URL: …`)或查詢值(`[youtube] <id>: …`),其查詢參數多為權杖、簽章;呼叫端通常把失敗訊息寫入記錄或顯示於畫面.跨套件規格為主控〈診斷輸出與遮罩〉.
- **規則**:
  1. 只遮原文(ERROR、WARNING、無 ERROR 時之備援列),單一實作為 `src/parseDlpError.mjs` 之 `maskUrl`;首行之代碼與說明、`progress:` 行為固定詞彙,不經遮罩.**分類先於遮罩**:查詢值恰為分類所用之詞者不影響代碼.
  2. 文字內之 http(s) 網址去除 `?` 或 `#` 起之部分,來源與路徑保留;不限於輸入之 `url`(播放清單、轉址所得者亦同).`https://github.com/yt-dlp/yt-dlp/` 之說明頁原樣保留(其 `#` 片段指向說明之段落).
  3. `url` 之查詢值(4 字元以上)與帳密之各種編碼形式單獨出現者以 `***` 取代(wsemi `getDiagSecrets` 取 `queryValues: 'all'`,簽章之參數名無從列舉).影片代碼因此亦被取代,不另設例外.
  4. **主機不得被遮**:`getDiagSecrets` 把沒有帳密之網址之主機與整串皆列為秘密,故查詢參數改接於固定之短主機後才給(`getUrlSecrets`).
  5. 兩入口皆須傳 `url`.
- **盤點指令**:`git grep -n --untracked "parseDlpError(stderr" -- src`(應 3 處:定義 1、呼叫 2,呼叫皆含 `url`).
- **已知限制**:轉址或播放清單所得網址之查詢值,不以網址形式而單獨出現者(如 `with url: /a?k=…`)未遮,只有輸入之 `url` 有此保護;內建之憑證樣式(`token=…`、帳密)仍適用.
- **把關測試**:`test/unit-parseDlpError.test.mjs`〈masks the credentials of urls in the original text〉、`test/api-progress.test.mjs`(下載入口)、`test/api-dwloadSubtitle.test.mjs`(字幕入口之兩次執行).
