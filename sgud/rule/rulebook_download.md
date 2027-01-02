# 規則帳本:下載結果與進度

本檔為 `rulebook.md` 之分冊,收 `WDwloadDlp` 之結果檔、進度回報、yt-dlp 引數、兩入口之取消與畫質上限之規則(R8～R12)、失敗訊息之遮罩(R13)與來源缺片段之判定(R14);R1～R7、破壞性變更紀錄與已知限制在 `rulebook.md`.R8～R10 為 2026-12-29 dl1801(排程第 1801 項;四件外審)所立,R11 為 2026-12-31 dl1961(排程第 1961 項)所立,R12 為同日加 `opt.maxRes` 時所立,R14 為 2027-01-02 所立.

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
  4. **stdout 以整列解析**:`cbStdout` 所收之一段可於任一處切開,經 `mkLines` 緩衝成整列才交 `parseLine`,行程結束後以 `end()` 交出未換行之末列.stderr 全部收齊後才由 `parseDlpError` 分列;`dwloadInWork` 另以 `mkLines` 逐列交 `watchFragments`(R14).`\r` 亦視為換行(ffmpeg 之進度列以其結尾,其後之訊息接在同一列).多位元組字元由 `execProcess` 之串流解碼接好.
- **盤點指令**:`git grep -nE --untracked "funProg\(\.\.\.|emitProg\(|evEmit\(" -- src`(應 4 處:`ev.on` 內呼叫 1、`evEmit` 1、`emitProg` 呼叫 2);`git grep -nE --untracked "cbStdout" -- src`(應 1 處,`dwloadInWork` 之 `execProcess`,值為 `outLines.put`).
- **站點全集**:回報站點 2(下載中、完成),皆經 `emitProg`;收 stdout 者 1(`dwloadInWork`),已套;收 stderr 者 2(`dwloadInWork`、`runDlp`),錯誤分類皆於收齊後才做,刻意不逐列.
- **把關測試**:`test/api-progress.test.mjs`(拋錯與拒絕 × 下載中與完成、印出次數與遮蔽、多軌累加與不倒退、總數只在進度列者、有無片段資訊混合、只有 1 段之軌、第一段之前即失敗、同一軌於進度列之前或之後重印總數〔兩軌段數相同與相異、單軌、三軌、總數變更、無片段資訊〕、沒有片段資訊之檔不佔軌數、未滿 1% 與同一整數百分比不重複回報、輸出以 1、7、64 位元組切塊與一次送出者相同);`test/dw_container.test.mjs`(真 yt-dlp 之影音分軌 HLS,完成回呼為 `(100, 7, 7)`).
- **取捨**:`funProg` 原可藉拋錯中止下載(實為未捕捉之例外或錯誤型態不符之 reject),不保留;需要中止者給 `opt.signal`(R11),`funProg` 內亦可呼叫 `abort()`.

## R10 結果檔:一律 mp4,原子就位,同一位置以較晚之呼叫為準

- **規則**:
  1. **一律為 mp4**:`--merge-output-format mp4`(影音分軌)加 `--remux-video mp4`(單一格式而非 mp4 者;只換容器、不重新編碼,已為 mp4 者位元不變).無法換者以 `[remuxFailed]` reject:yt-dlp 失敗時由 `parseDlpError` 分類(`ERROR: Postprocessing: `),yt-dlp 正常結束而仍非 mp4(圖片等)時由 `dwloadInWork` 判定.不得把非 mp4 之內容存為 `fp`.來源缺片段者同樣不得存為 `fp`(R14).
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
  1. **讀取**:只經 `readSignal(rd)`(`getOptReader` 之 `strict`、wsemi `isAbortSignal`).未給、`undefined`、`null` 為不可取消;給了而非 `AbortSignal`,或讀取拋錯者以 `[invalidSignal]` reject,不比照其餘選項視為未給——呼叫端會以為可取消而實際不能.於必給參數檢測之後、任何等待與寫檔之前;**並先於其餘選項讀取與判定**(無效或已中止者即拒絕),使遭拒之呼叫不印其餘選項之警告,不用掉其每行程一次之額度(同 R7 規則 1 對必給參數之處置).
  2. **拒絕值一律為 `signal.reason` 原值**:不包裝、不轉字串、不經 `parseDlpError`;呼叫端以 `signal.aborted` 判斷是否為取消.
  3. **呼叫時已取消者什麼都不做**:不取執行檔、不建工作夾、不起子行程;`WDwloadDlp` 於 `enterTarget` 之前即 reject,故不使同一 `fp` 較早之呼叫成為 `[superseded]`.登記後才取消者不撤回登記(R10 規則 6 只取決於開始之先後).
  4. **凡等待之後,於起子行程、建夾、寫入、回報之前須以 `isAborted(signal)` 查一次**;其後至下一個等待之間不必再查(同步程式期間不會改變,惟 `funProg` 內可呼叫 `abort()`,故 `outLines.end()` 之後才查).就位後不再查,一律 resolve.
  5. **取得執行檔經 `untilAbort`**:取消即 reject;取得工作由各呼叫共用,照常做完,其失敗已接住.
  6. **執行 yt-dlp 時把 `signal` 交給 `execProcess`**:由其終止整棵行程樹(含 ffmpeg)並待其結束才拒絕,故刪夾在行程結束之後.
  7. **取消後不再呼叫 `funProg`**:於 `emitProg` 一處查.
  8. **給了 `signal` 者,yt-dlp 之 `TEMP`、`TMP` 指到工作夾**(`getOptAbort`),使其被終止時遺留之解壓夾隨工作夾刪除;`WDwloadDlp` 可能因缺片段自行終止 yt-dlp(R14),故未給 `signal` 者亦同,`opt.skipMissingFragments: true` 者除外;工作夾路徑逾 150 字元(`LEN_TEMP_MAX`)者不改,否則 yt-dlp.exe 無法啟動.兩者皆不會終止 yt-dlp 者不改環境(正常結束時由其自行清除).
  9. **落定後 `signal` 上不留監聽**:`untilAbort` 於落定前移除,`linkAbort` 所加者於 `finally` 移除,`execProcess` 由 wsemi 移除.
  10. **未給 `signal` 者不增加等待次數**:`untilAbort` 直接回傳原 Promise;`dwloadSubtitle` 與 `opt.skipMissingFragments: true` 之 `WDwloadDlp`,`getOptAbort` 回空物件.
  11. **`WDwloadDlp` 之工作夾內以 `linkAbort` 之 `signal` 代使用者之 `signal`**(R14 規則 4):使用者之中止轉入其中,故規則 4、6、7 之查法不變;離開工作夾時若使用者已取消,以使用者之 `signal.reason` 為準.
  12. **取消後刪除工作夾之重試只對占用類錯誤**(`CODES_DEL_BUSY`:`EBUSY`、`EPERM`、`EACCES`、`ENOTEMPTY`,即 `fsDeleteFolderSafe` 自己所重試者):其他錯誤稍後再刪亦不會成功,立即結束而以取消之原因 reject.
- **盤點指令**(改到任一入口之流程時重跑,逐一對照下表):
  - 等待處:`git grep -nE --untracked "^[^*]*\bawait\b" -- src/WDwloadDlp.mjs`(應 12 處).
  - 查 `signal` 處:`git grep -nE --untracked "isAborted\(signal\)" -- src`(應 15 處,含定義 1);`git grep -nE --untracked "(untilAbort|getOptAbort)\(" -- src`(應 7 處,含定義 2).
  - 寫入處:`git grep -nE --untracked "fsCreateFolder\(|placeOutput\(path|emitProg\(|enterTarget\(fpAbs|execProcess\(" -- src`(應 7 處).
- **站點全集**:

| 站點 | 判定 |
|---|---|
| 讀取其餘選項(`WDwloadDlp` 之 `funProg` 等 3 鍵、`dwloadSubtitle` 之 `parseLangs`) | 已套:其前查 |
| 登記輸出位置(`enterTarget`) | 已套:其前查 |
| 取得執行檔之等待 3 處(`WDwloadDlp` 之 yt-dlp 與 ffmpeg、`dwloadSubtitle` 之 yt-dlp) | 已套:`untilAbort`;失敗處先查 `signal` 才組 `[exeNotReady]` |
| 建立工作夾(`runInWork`,2 個呼叫端) | 已套:兩呼叫端皆於其前查 |
| 執行 yt-dlp 之等待 2 處(`dwloadInWork`、`runDlp`) | 已套:交 `signal`,結束後先查才分類錯誤 |
| 字幕第 2 次執行之前 | 已套:`runDlp` 結束後查,取消者以拒絕離開 |
| 回報進度(`emitProg`,2 個呼叫點) | 已套:函數內查 |
| 就位(`placeOutput`) | 已套:與最後一次查之間無等待 |
| 刪除工作夾之等待(`deleteWorkAborted`) | 刻意不套:已取消,等待有上限 |
| 轉手之等待(`return await fun(fdWork)`、`return await dwloadToTarget(…)`、`dwloadSubtitleInWork` 之 `await runDlp`) | 刻意不套:內層已查 |
| 轉手之等待(`dwloadToTarget` 之 `return await runInWork(link.signal, …)`) | 已套:失敗者查使用者之 `signal`,已取消者以其 `reason` reject |
| 缺片段之判定(`watchLine`) | 已套:已中止者不再判定 |
| 就位之後、字幕第 2 次執行之後之讀檔與解析 | 刻意不套:皆無等待,不會於其間取消 |
| 殘留清理(`cleanStaleWork`) | 刻意不套:同步 |
| `WDwloadDlp.ensureBins` | 刻意不套:其選項由 wsemi 定,且取得工作由各呼叫共用 |

- **把關測試**:`test/api-signal.test.mjs`(假 yt-dlp,兩入口同一組案:未給、無效值、各時機、七種 `reason`、逐一微任務之取消點、執行檔剛取得之當下、監聽數、共用同一 `signal`、`AbortSignal.timeout`、`TEMP` 之改指與長度界線、遭拒之呼叫不印其餘選項之警告、刪不掉之工作夾〔四種占用碼重試至上限、其他錯誤不重試、中途刪成即止〕;只屬一入口者:`funProg` 內取消、同一 `fp` 之先後、字幕第 2 次執行)、`test/dw_signal.test.mjs`(真 yt-dlp＋ffmpeg 對本機伺服器:下載片段中、交由 ffmpeg 下載中、讀影片資訊中取消後,行程與子孫皆已結束、工作夾與解壓夾已刪、`fp` 原檔不變;未取消者正常完成)、`test/unit-readme.test.mjs`(README 之限時範例照抄可執行).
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
  2. 文字內之 http(s) 網址去除其查詢與片段(`?` 或 `#` 起,至空白、引號或角括號止),來源、路徑與其後緊接之標點保留;不限於輸入之 `url`(播放清單、轉址所得者亦同).
     - **保留之標點至多 3 字元**(`rePunct`:`)`、`]`、`}`、`,`、`.`、`;`、`:`、`!`):標點亦可為查詢值之一部分而分不出,以少於須遮蔽之查詢值(4 字元以上)為限,使任何查詢值皆不會因此完整出現.`https://github.com/yt-dlp/yt-dlp/` 之說明頁原樣保留(其 `#` 片段指向說明之段落).
  3. `url` 之查詢值與密碼(皆為 4 字元以上)、以冒號相連之帳號與密碼,其各種編碼形式單獨出現者以 `***` 取代(wsemi `getDiagSecrets` 取 `queryValues: 'all'`,簽章之參數名無從列舉).**單獨出現之帳號不遮**,為 wsemi 之設計(帳號多為常見之詞,取代會使訊息無法閱讀);本套件不另加,README 與 JSDoc 照此敘述.網址之內之帳密仍一律不出現.影片代碼因此亦被取代,不另設例外.
  4. **主機不得被遮**:`getDiagSecrets` 把沒有帳密之網址之主機與整串皆列為秘密,故查詢參數改接於固定之短主機後才給(`getUrlSecrets`).wsemi 1.9.135 起之 `keepHttpHost: true` 只對 http(s) 網址保留主機;`url` 可不帶協定(`www.…`,由 yt-dlp 補上),改用後其主機會被遮,故不改用(2027-01-01 以 17 種網址比對).
  5. 兩入口皆須傳 `url`.
- **盤點指令**:`git grep -n --untracked "parseDlpError(stderr" -- src`(應 4 處:定義 1、JSDoc 範例 1、呼叫 2,呼叫皆含 `url`).
- **已知限制**:轉址或播放清單所得網址之查詢值,不以網址形式而單獨出現者(如 `with url: /a?k=…`)未遮,只有輸入之 `url` 有此保護;內建之憑證樣式(`token=…`、帳密)仍適用.
- **把關測試**:`test/unit-parseDlpError.test.mjs`〈masks the credentials of urls in the original text〉(含單獨之帳號照留、網址後之標點保留而查詢值不出現)、`test/api-progress.test.mjs`(下載入口)、`test/api-dwloadSubtitle.test.mjs`(字幕入口之兩次執行).

## R14 來源缺片段:不得把不完整之檔案當成功

- **為何**:yt-dlp 對重試後仍取不到之片段(HTTP 4xx)預設略過並以離開碼 0 結束,ffmpeg 對取不到或只收到一部分之片段亦然;呼叫端得到成功而檔案少一段.yt-dlp 之 `--abort-on-unavailable-fragments` 不可用:由片長推算片段數者,較短之音軌末段本就不存在,加了會使完整之影片失敗.
- **規則**:
  1. **判定原則**(不為個別網站設例外):
     - **清單所列**(HLS 之播放清單;DASH 之 `SegmentTimeline`、`SegmentList`):缺任何一段,不論狀態,即為不完整.
     - **由片長推算**(DASH 只給編號規則與片長):推算之單位為各 `Period`,故某一軌於其 `Period` 之最末連續數段回 404 者,為該軌於該 `Period` 到此為止,不是缺段;其餘(`Period` 之中間缺段、末段非 404、同一 `Period` 內缺段之後又收到片段、第 1 個媒體片段即缺、初始化片段缺)為不完整.
     - 重試而成功者不算缺.
  2. **單一實作為 `src/watchFragments.mjs`**:純函數之狀態讀取器,逐列收 yt-dlp 之 stdout 與 stderr;`dwloadInWork` 只負責接線,不另寫樣式.
  3. **類別之取得**:yt-dlp 印出 `[dashsegments]` 以外者一律為清單所列;`[dashsegments]` 者由 `--print-to-file before_dl:…` 所寫之片段資訊反推(`getPeriods`),逐 `Period` 判定.依據(yt-dlp 2026.12.12 之 `InfoExtractor._parse_mpd_periods`):只給編號規則者每段之 `duration` 皆為同一值、網址逐段加 1;`SegmentTimeline`、`SegmentList` 者照清單所載;初始化片段沒有 `duration`.同一 `Period` 內任兩段之 `duration` 不同、或網址不是逐段加 1、或各段皆無 `duration`(網站直接給定之片段)者,確定為清單所列.
     - **分不出者依推算**:以 `SegmentTimeline`、`SegmentList` 列出而每段等長且以連號命名者,片段資訊與只給編號規則者完全相同.取不到片段資訊者亦同.
     - **`Period` 之界線由初始化片段得知**:`_merge_mpd_periods` 把屬性相同之軌於各 `Period` 之片段依序串接,編號自 1 起連續(含各 `Period` 開頭之初始化片段),故沒有 `duration` 者出現於媒體片段之後,即下一個 `Period` 之起點.各 `Period` 之寫法可不同(例如正片為 `SegmentTimeline` 而廣告只給編號規則),各依其類.沒有初始化片段而分不出界線者,整軌視為一個 `Period`.
     - **[缺段之後又收到片段]由編號判斷,不由進度列之分子**:`(frag i/N)` 之分子為已完成之片段數,略過者不計(實測 10 段略過第 5 段後收第 6 段,仍印 `(frag 4/10)`),不是片段編號.片段依序下載,略過第 i 段後所收到者為第 i+1 段,故 i 為其 `Period` 之最末段時,所收到者屬下一個 `Period`,不算中間缺段.
     - 不用 `--write-info-json`:會把全部格式之片段展開,長片可達數十 MB.
  4. **一經確定即終止**,不把其餘片段重試到底:沿用 R11 之取消機制,不另寫終止程式.`linkAbort` 建立本次專用之中止來源,使用者之 `signal` 中止時一併中止;缺片段時以 reject 字串為原因自行中止.使用者同時取消者以 `signal.reason` 為準.使用者之 `signal` 不因缺片段而中止,亦不留監聽.
     - 推算者之末段須待同一 `Period` 內又收到片段或下載結束才能確定,故結束後再查一次(`getMissing(true)`).
     - 片段以 4xx 以外之原因(5xx、內容短少)被略過者,yt-dlp 自己會以離開碼 1 結束並印出 ERROR,不提早終止,維持其代碼(`[httpError]` 等).
  5. **由 ffmpeg 下載者**(yt-dlp 不自行處理之加密方式等):離開碼與 yt-dlp 之 stdout 皆看不出,由 stderr 之固定字樣判定:`[hls @ …] Segment N of playlist M failed too many times, skipping`、`[http @ …] Stream ends prematurely at N, should be M`,狀態取自 `HTTP error N`.字樣取自 `w-ffmpeg` 所附版本之實跑,由 `test/dw_fragment.test.mjs` 以真程式釘住:**升級 `w-ffmpeg` 後該檔轉紅者,須改本檔之樣式**.ffmpeg 遇 5xx 與內容短少亦略過而回成功,故一併判為缺片段.
  6. **`opt.skipMissingFragments`**:經 `getOptReader`,wsemi `isbol` 判定,預設 `false`;`true` 者完全不判定,引數與 yt-dlp 之環境同未支援本規則前.
  7. **訊息**:代碼 `[fragmentMissing]`,次行起為 `progress: …`(有片段資訊時)與每軌 1 行(多個 `Period` 者為每個不完整之 `Period` 各 1 行,軌號之後加 `period N`),只含固定詞彙、片段編號與 HTTP 狀態,不含網址;編號照 yt-dlp 與 ffmpeg 所印(前者自 1 起且含初始化片段,後者為媒體序號,未指定者自 0 起),多個 `Period` 者亦為整軌之編號與總數.不寫入 `fp`.
  8. **單一檔**(非分段):宣告長度而只收到一部分者,yt-dlp 重試後以離開碼 1 結束(實測 mp4、webm),本套件照其錯誤 reject,不另判定.
- **字幕入口不套**:`dwloadSubtitle` 只取 json3(R4 規則 2),而 yt-dlp 對以 m3u8 供應之字幕一律標為 vtt(`_parse_m3u8_formats_and_subtitles`),json3 只來自 YouTube 之直接網址,走不到分段下載.
- **盤點指令**:
  - `git grep -nE --untracked "watchFragments\(\{|linkAbort\(signal\)|[^.]stop\(str|getMissing\(true\) !==" -- src/WDwloadDlp.mjs`(應 4 處:建立判定 1、建立中止來源 1、自行中止 1、結束後再查 1).
  - `git grep -nE --untracked "failed too many times|ends prematurely|Skipping fragment" -- src`(應只在 `src/watchFragments.mjs`).
- **站點全集**:執行 yt-dlp 3 次:影音 1 已套;字幕 2 刻意不套(理由見上).
- **已知限制**:
  - 分不出者(規則 3)最末連續數段為 404 時回成功.
  - 多個 `Period` 之 DASH 而清單未給初始化片段者,分不出界線而整軌視為一個 `Period`:非最後一個 `Period` 之軌尾若本就不存在,會被視為中間缺段而失敗.
  - 沒有宣告長度亦非分塊傳輸之單一檔,連線提早關閉在協定上即為正常結束,無從得知.
  - HLS 之金鑰取不到而由 ffmpeg 下載者,ffmpeg 不略過片段,不在本規則之內.
- **把關測試**:`test/unit-watchFragments.test.mjs`(純函數:真實輸出樣本 `test/tools/dlpFragmentSamples.json`、分類、缺段之位置與狀態、兩類之界線、多個 `Period` 之界線與各自之類別、進度列分子之意義)、`test/api-fragment.test.mjs`(主函數之接線:以假 yt-dlp 重播同一批樣本,驗兩串流之列、末列、切塊、片段資訊檔確實交到判定處)、`test/dw_fragment.test.mjs`(真 yt-dlp＋ffmpeg 對本機伺服器:各情形之代碼、說明、幀數、舊檔不變、提早終止、ffmpeg 字樣、兩個與三個 `Period`、單一檔)、`test/api-mainInputs.test.mjs`〈opt.skipMissingFragments〉、`test/api-signal.test.mjs`〈when a missing fragment ends yt-dlp〉(與取消、同一 `fp`、共用 `signal` 之關係)、`test/unit-parseDlpError.test.mjs`(訊息).
- **執行指令**:`node node_modules/mocha/bin/mocha.js --no-parallel test/unit-watchFragments.test.mjs test/api-fragment.test.mjs test/api-mainInputs.test.mjs test/api-signal.test.mjs --timeout 180000`(不連網);`node node_modules/mocha/bin/mocha.js --no-parallel test/dw_fragment.test.mjs --timeout 180000`(需 `ffmpeg.exe` 快取或首次下載,樣本由本機產生).
