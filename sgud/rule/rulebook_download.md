# 規則帳本:下載結果與進度

本檔為 `rulebook.md` 之分冊,收 `WDwloadDlp` 之結果檔、進度回報與 yt-dlp 引數之規則(R8～R10);R1～R7、破壞性變更紀錄與已知限制在 `rulebook.md`.三條皆為 2026-12-29 dl1801(排程第 1801 項;四件外審)所立.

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
  2. **影音分軌之片段數逐軌累加**:`tracks` 每軌一項 `{ dn, na, nn }`,`na`、`nn` 回報各軌之和;完成回呼與失敗訊息之 `progress: nnf/naf` 同一來源.軌數不逾 `format(s):` 列所載之格式數.第 2 軌之總數於其開始時才知道,故 `na` 於該時增加,而百分比以階段計,不倒退(`prog` 單調遞增).
  3. **某軌無片段資訊時仍回報**:多軌而部分軌無片段資訊者,該軌期間 `nn` 不變,改以百分比之整數有增加為回報條件.
  4. **stdout 以整列解析**:`cbStdout` 所收之一段可於任一處切開,經 `mkLines` 緩衝成整列才交 `parseLine`,行程結束後以 `end()` 交出未換行之末列.stderr 全部收齊後才由 `parseDlpError` 分列.多位元組字元由 `execProcess` 之串流解碼接好.
- **盤點指令**:`git grep -nE --untracked "funProg\(\.\.\.|emitProg\(|evEmit\(" -- src`(應 4 處:`ev.on` 內呼叫 1、`evEmit` 1、`emitProg` 呼叫 2);`git grep -nE --untracked "cbStdout" -- src`(應 1 處,`dwloadInWork` 之 `execProcess`,值為 `outLines.put`).
- **站點全集**:回報站點 2(下載中、完成),皆經 `emitProg`;收 stdout 者 1(`dwloadInWork`),已套;收 stderr 者 2(`dwloadInWork`、`runDlp`),收齊後才解析,刻意不逐列.
- **把關測試**:`test/api-progress.test.mjs`(拋錯與拒絕 × 下載中與完成、印出次數與遮蔽、多軌累加與不倒退、總數只在進度列者、有無片段資訊混合、只有 1 段之軌、第一段之前即失敗、總數印兩次、未滿 1% 與同一整數百分比不重複回報、輸出以 1、7、64 位元組切塊與一次送出者相同);`test/dw_container.test.mjs`(真 yt-dlp 之影音分軌 HLS,完成回呼為 `(100, 7, 7)`).
- **取捨**:`funProg` 原可藉拋錯中止下載(實為未捕捉之例外或錯誤型態不符之 reject),不保留;需要中止者另提需求.

## R10 結果檔:一律 mp4,原子就位,同一位置以較晚之呼叫為準

- **規則**:
  1. **一律為 mp4**:`--merge-output-format mp4`(影音分軌)加 `--remux-video mp4`(單一格式而非 mp4 者;只換容器、不重新編碼,已為 mp4 者位元不變).無法換者以 `[remuxFailed]` reject:yt-dlp 失敗時由 `parseDlpError` 分類(`ERROR: Postprocessing: `),yt-dlp 正常結束而仍非 mp4(圖片等)時由 `dwloadInWork` 判定.不得把非 mp4 之內容存為 `fp`.
  2. **`-o` 帶 `.%(ext)s`**:檔名反映實際容器,才判得出是否為 mp4.結果檔以 `findOutput` 尋找:檔名前綴 `dl.` 且其後只有一個副檔名(分軌檔 `dl.f137.mp4`、下載中 `dl.mp4.part`、轉檔中 `dl.temp.mp4` 皆不符),有 mp4 者取 mp4;不以固定之兩個名稱尋找.
  3. **就位為原子取代**:以 wsemi `fsCopyFileSafe`(同夾暫存檔寫完再改名),失敗或中斷時既有之 `fp` 不變、不留暫存檔.不用 `fsCopyFile`、`copyFileSync` 直接覆寫 `fp`.
  4. **`fp` 為符號連結**:指向檔案者寫入其實際位置,連結不變(維持改前之行為;`fsCopyFileSafe` 不寫入連結,故先取實際位置;判定須以 `fsIsFile(fp, { followLink: true })`,預設不跟進連結者對連結一律回 false);懸空連結不建立其目標,回 `[copyFailed]`.
  5. **`fp` 於入口即轉為絕對路徑**,下載期間切換工作目錄不影響落點.
  6. **同一行程內同一位置以最後開始之呼叫為準**:入口檢測通過後、任何等待之前以 `enterTarget(fp)` 登記序號,鍵為 `fsRealPath`(取不到者用絕對路徑)之小寫;就位之前(其間無等待)`isLatest()` 為 false 者以 `[superseded]` reject 而不寫入.較晚之呼叫即使失敗,較早者亦不寫入(主控 2026-12-29 裁定之字面:已有較晚開始者即不寫入;結果只取決於開始之先後,不取決於快慢).呼叫結束即 `leave()`,該位置已無呼叫者時移除紀錄.不同行程之間不協調.
- **盤點指令**:`git grep -nE --untracked "fsCopyFile\b|copyFileSync|renameSync|writeFileSync" -- src`(應只有 `dwloadSubtitle` 之 JSDoc 範例 1 列);`git grep -nE --untracked "fsCopyFileSafe\(|placeOutput\(path" -- src`(各 1 處);`git grep -nE --untracked "enterTarget\(fpAbs|target\.leave\(|target\.isLatest\(" -- src`(應 3 處:登記、註銷、就位前確認各 1).
- **站點全集**:寫入使用端路徑之站點 1(`placeOutput`),已套;`dwloadSubtitle` 不寫檔,不適用.
- **把關測試**:`test/api-output.test.mjs`(寫到一半失敗、唯讀、資料夾、符號連結、懸空連結、junction、切換工作目錄、較早者先完成與後完成、大小寫與相對路徑與 junction 之同一位置、磁碟不存在而取不到實際位置、不同位置互不影響、較晚者失敗、紀錄移除、檢測未過者不算)、`test/dw_container.test.mjs`(真 yt-dlp＋ffmpeg:webm 換為 mp4 且軌道編碼不變、mp4 位元不變、網址無副檔名、vp8 為 `[remuxFailed]` 且舊檔不變).本機無建立檔案符號連結之權限者,該案以替身重現.
- **執行指令**:`node node_modules/mocha/bin/mocha.js --no-parallel test/api-output.test.mjs test/api-progress.test.mjs --timeout 180000`(約 10 秒,不連網);`node node_modules/mocha/bin/mocha.js --no-parallel test/dw_container.test.mjs --timeout 180000`(需 `ffmpeg.exe` 快取或首次下載,樣本由本機產生).
