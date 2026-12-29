import fs from 'fs'
import path from 'path'
import { createFakeRun } from './fakeRun.mjs'
import { pointTmp } from './tmpEnv.mjs'


//供test/unit-readme.test.mjs以`node --import`預載於README範例之前: 裝上假執行環境(假yt-dlp、假ffmpeg、禁止連網), 並把工作目錄切到測試夾, 使範例原文不改即可執行而不連網、不寫到套件根
//環境變數README_TAG為假執行環境之案名; 行程結束時於stdout末列輸出`README-CHILD <JSON>`, 內為連網嘗試與寫到測試夾外之紀錄、起yt-dlp之次數
let fr = createFakeRun(process.env.README_TAG)
fr.install()
fr.setEnv({ W_BIN_CACHE: path.join(fr.fdt, 'cache'), W_BIN_MIRROR: process.env.README_MISSING === '1' ? undefined : fr.mirror, W_BIN_OFFLINE: '1' })
pointTmp(path.join(fr.fdt, 'tmp'))
process.env.FAKE_DLP_SUB_MODE = 'subManual' //範例為真實影片之網址, 指定其假字幕內容
let fdOut = path.join(fr.fdt, 'out')
fs.mkdirSync(fdOut, { recursive: true })
process.chdir(fdOut)
process.on('exit', () => {
    console.log(`README-CHILD ${JSON.stringify({ net: fr.netCalls, out: fr.outCalls, spawns: fr.spawnCalls.length })}`)
})
