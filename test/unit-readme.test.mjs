import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'


//規格(sgud/rule/rulebook.md R4、R7): README之範例照抄即可執行; 錯誤代碼表與程式所用之代碼一致
//範例以子行程執行, 下載以替身(tools/readmeChild.mjs), 不連網; 範例內容除匯入來源外不改
describe(`README`, function() {
    this.timeout(180000)

    let readme = fs.readFileSync('README.md', 'utf8').replaceAll('\r\n', '\n')
    let fdt = path.resolve('./test/_tmp/readme')
    let fdRun = path.resolve('./test/_tmp/readmeRun')
    let imp = `import WDwloadDlp from 'w-dwload-dlp/src/WDwloadDlp.mjs'`

    //secOf, 取一節之內容(至下一個同級標題)
    let secOf = (title) => {
        let i = readme.indexOf(`\n${title}\n`) + 1
        assert.equal(i > 0, true, title)
        let e = readme.indexOf('\n## ', i)
        return readme.slice(i, e < 0 ? undefined : e)
    }

    before(function() {
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.mkdirSync(fdt, { recursive: true })
    })
    after(function() {
        for (let d of [fdt, fdRun]) {
            fs.rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        }
    })

    describe(`examples`, function() {

        if (process.platform !== 'win32') {
            return
        }

        //run, 執行一段範例, 回傳{ code, out: stdout各列(不含收尾列), err, end }
        let run = (name, code, env = {}) => {
            let fp = path.join(fdt, `${name}.mjs`)
            assert.equal(code.split(imp).length, 2, `${name} should import the package once`)
            fs.writeFileSync(fp, code.replace(imp, `import WDwloadDlp from ${JSON.stringify(pathToFileURL(path.resolve('src/WDwloadDlp.mjs')).href)}`))
            let r = spawnSync(process.execPath, ['--import', pathToFileURL(path.resolve('test/tools/readmeChild.mjs')).href, fp], { encoding: 'utf8', windowsHide: true, timeout: 60000, env: { ...process.env, README_TAG: 'readmeRun', ...env } })
            let ls = r.stdout.split('\n').filter((v) => v !== '')
            let end = ls.pop() || ''
            assert.equal(end.startsWith('README-CHILD '), true, `${r.stdout}\n${r.stderr}`)
            return { code: r.status, out: ls, err: r.stderr, end: JSON.parse(end.slice('README-CHILD '.length)) }
        }
        let blocksOf = (sec) => [...sec.matchAll(/^```\w+\n([\s\S]*?)^```$/gm)].map((m) => m[1])

        it(`should have an example that imports the package in each of three sections, all of them run below`, function() {
            assert.deepEqual(blocksOf(readme).filter((v) => v.includes(imp)).length, 3)
        })

        it(`should run the installation example as it is, to the end`, function() {
            let code = blocksOf(secOf('## Installation')).find((v) => v.includes(imp))
            let r = run('install', code)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.equal(r.out.some((v) => v.startsWith('catch')), false, r.out.join('\n'))
            assert.deepEqual(r.out.slice(-3).map((v) => v.replace(/^(len) \d+$/, '$1 N')), ['prog 100.00% 100 100', 'len N', 'done: ./test.mp4'])
            assert.deepEqual(r.end, { net: [], out: [], spawns: 1 })
        })

        it(`should run the usage example as it is, to the end`, function() {
            let code = blocksOf(secOf('## 用法')).find((v) => v.includes(imp))
            let r = run('usage', code)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.deepEqual(r.out.slice(-2), ['prog 100.00% 100 100', '假影片 zh-Hans 2'])
            assert.deepEqual(r.end, { net: [], out: [], spawns: 3 })
        })

        it(`should run the subtitle example as it is, to the end`, function() {
            let code = blocksOf(secOf('## 下載字幕')).find((v) => v.includes(imp))
            let r = run('subtitle', code)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.deepEqual(r.out, ['假影片 假頻道 20261103 12:21', 'zh-Hans manual false 2', `{ tMs: 133, t: '00:00', txt: '第一句' }`])
            assert.deepEqual(r.end, { net: [], out: [], spawns: 2 })
        })

        it(`should run the example of a time limit as it is: it ends normally within the limit, and tells the limit from other failures when the time is up`, function() {
            let code = blocksOf(secOf('## 取消與限時')).find((v) => v.includes('AbortSignal.timeout('))
            let r = run('limit', `${imp}\n${code}`)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.deepEqual(r.out, [])
            assert.deepEqual(r.end, { net: [], out: [], spawns: 1 })
            //把時限改為已到: 走取消之分支
            let over = code.replace(/AbortSignal\.timeout\([^)]*\)/, 'AbortSignal.abort()')
            assert.notEqual(over, code)
            r = run('limitOver', `${imp}\n${over}`)
            assert.equal(r.code, 0)
            assert.deepEqual(r.out, ['time is up'])
            assert.deepEqual(r.end, { net: [], out: [], spawns: 0 })
        })

        it(`should run the example of reading what is missing offline, and print where to put the file`, function() {
            let code = blocksOf(secOf('## 外部執行檔')).find((v) => v.includes('err.missing'))
            let r = run('missing', `${imp}\n${code}`, { README_MISSING: '1' })
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.match(r.out.join('\n'), /name: 'yt-dlp\.exe'/)
            assert.match(r.out.join('\n'), /cachePath: '/)
        })

    })

    describe(`error codes`, function() {

        //codes, 程式所用之全部代碼: 主函數檔內以`[代碼] `起首之字串, 與parseDlpError之分類
        let srcMain = fs.readFileSync('src/WDwloadDlp.mjs', 'utf8')
        let srcParse = fs.readFileSync('src/parseDlpError.mjs', 'utf8')
        let bodyMain = srcMain.slice(srcMain.indexOf('async function WDwloadDlp('))
        let iSub = bodyMain.indexOf('async function dwloadSubtitle(')
        let codesIn = (s) => [...new Set([...s.matchAll(/['`]\[(\w+)\] /g)].map((m) => m[1]))]
        let codesParse = [...new Set([...srcParse.matchAll(/(?:code: '|code = '|`\[)(\w+)(?:'|\] )/g)].map((m) => m[1]))]
        let common = codesIn(srcMain.slice(0, srcMain.indexOf('async function WDwloadDlp('))) //兩入口共用之函數所用者

        it(`should be found in the source`, function() {
            assert.equal(codesParse.length >= 12, true, codesParse.join())
            assert.deepEqual(common.sort(), ['exeNotReady', 'invalidSignal', 'workFolderFailed'])
        })

        it(`should list every code of WDwloadDlp in its table, and no code that does not exist`, function() {
            let sec = secOf('## 下載影音')
            let cells = sec.split('\n').filter((v) => /^\| `/.test(v)).map((v) => v.split('|')[1]).join()
            let listed = [...cells.matchAll(/`(\w+)`/g)].map((m) => m[1])
            let used = [...new Set([...common, ...codesIn(bodyMain.slice(0, iSub)), ...codesParse])]
            assert.deepEqual([...new Set(listed)].sort(), used.sort())
        })

        it(`should name every code of dwloadSubtitle in its section`, function() {
            let sec = secOf('## 下載字幕')
            for (let k of [...common, ...codesIn(bodyMain.slice(iSub)), 'botCheck']) {
                assert.equal(sec.includes(`\`${k}\``) || sec.includes(`\`[${k}]`), true, k)
            }
        })

    })

})
