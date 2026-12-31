import fs from 'fs'
import path from 'path'
import cp from 'child_process'
import assert from 'assert/strict'
import WDwloadDlp from '../src/WDwloadDlp.mjs'
import { createFakeRun } from './tools/fakeRun.mjs'
import { pointTmp, listWork } from './tools/tmpEnv.mjs'


//規格(sgud/rule/rulebook.md R9): 進度回報funProg(prog, nn, na)
//1. funProg不影響下載: 拋錯與回傳之Promise被拒皆接住, 每次下載只以console.log印第1次(固定訊息, 附遮蔽後之原錯誤), 其後照常呼叫, 檔案已就位者一律resolve
//2. 影音分軌者nn、na為已開始下載之各軌之和, prog不倒退, 完成時為全部軌之總數; 失敗訊息之progress行亦為各軌之和
//   軌以輸出檔名分辨: 每軌開始時依序印出總片段數與輸出檔名, 同一軌重來時兩列再印一次而檔名相同, 不同軌者檔名不同(yt-dlp 2026.12.12對本機HLS伺服器實測; 同一軌重來者以同一網址給兩次並強制覆寫取得)
//3. yt-dlp之輸出以整列解析, 不論在何處被切開, 結果與一次送出者相同
//以假yt-dlp輸出指定之內容(FAKE_DLP_SCRIPT), 不連外網; 各列之寫法取自yt-dlp 2026.12.12對本機HLS伺服器之實測輸出
describe(`progress of WDwloadDlp`, function() {
    this.timeout(180000)

    //本套件只支援Windows
    if (process.platform !== 'win32') {
        return
    }

    const MSG_PROG = '[w-dwload-dlp] opt.funProg threw or rejected: the download is not affected, and only the first failure is reported'

    let fr = createFakeRun('apiProgress')
    let { fdt } = fr
    let fdTmp = path.join(fdt, 'tmp')
    let fdOut = path.join(fdt, 'out')
    let back = null
    let nOut = 0

    before(fr.install)
    before(function() {
        fr.setEnv({ W_BIN_CACHE: path.join(fdt, 'cache'), W_BIN_MIRROR: fr.mirror, W_BIN_OFFLINE: '1' })
        back = pointTmp(fdTmp)
        fs.mkdirSync(fdOut, { recursive: true })
    })
    after(function() {
        back()
    })
    after(fr.uninstall)
    beforeEach(fr.reset)
    afterEach(function() {
        delete process.env.FAKE_DLP_SCRIPT
        assert.deepEqual(fr.netCalls, [])
        assert.deepEqual(listWork(fdTmp), []) //工作夾皆已刪
    })

    //run, 令假yt-dlp輸出out與err並以code結束, 回傳{ ok, value(resolve值或reject字串), calls(funProg之各次引數), fp, logs(console.log之各次引數), unhandled }
    let run = async(out, { err = '', code = 0, chunk = 0, url = 'https://example.invalid/v', funProg = null } = {}) => {
        nOut += 1
        let fpScript = path.join(fdt, `script${nOut}.json`)
        fs.writeFileSync(fpScript, JSON.stringify({ out, err, code }))
        process.env.FAKE_DLP_SCRIPT = fpScript
        fr.chunk = chunk
        let fp = path.join(fdOut, `o${nOut}.mp4`)
        let calls = []
        let logs = []
        let unhandled = []
        let onUnhandled = (e) => unhandled.push(e) //mocha不把未處理之拒絕判為失敗, 須自行收集
        let logBak = console.log
        process.on('unhandledRejection', onUnhandled)
        process.on('uncaughtException', onUnhandled)
        //mocha自己之uncaughtException監聽者會把該錯誤記為本案失敗而看不出原因, 期間先移除, 由本函數收集
        let others = process.listeners('uncaughtException').filter((f) => f !== onUnhandled)
        others.forEach((f) => process.off('uncaughtException', f))
        console.log = (...a) => logs.push(a)
        let r = null
        try {
            r = await WDwloadDlp(url, fp, {
                funProg: (...a) => {
                    calls.push(a)
                    return funProg === null ? undefined : funProg(...a)
                },
            }).then((value) => ({ ok: true, value }), (value) => ({ ok: false, value }))
            //未處理之拒絕於微任務清空後之下一輪才發出
            await new Promise((resolve) => setImmediate(resolve))
            await new Promise((resolve) => setImmediate(resolve))
        }
        finally {
            console.log = logBak
            others.forEach((f) => process.on('uncaughtException', f))
            process.off('uncaughtException', onUnhandled)
            process.off('unhandledRejection', onUnhandled)
        }
        return { ...r, calls, fp, logs, unhandled }
    }

    //rows, 一軌之片段進度列(0至n), 列首之百分比為該片段之估計值而非整體進度, 不得採用
    let rows = (n) => {
        let ls = []
        for (let i = 0; i <= n; i++) {
            ls.push(`[download]  ${(97.5 - i).toFixed(1)}% of ~   1.00MiB at    1.00MiB/s ETA 00:01 (frag ${i}/${n})`)
        }
        ls.push('[download] 100% of    1.00MiB in 00:00:01 at 1.00MiB/s')
        return ls
    }

    //track, 一軌之輸出: 有報總片段數者先印Total fragments
    let track = (fmt, n, { total = true, rowsTo = n } = {}) => [
        '[hlsnative] Downloading m3u8 manifest',
        ...(total ? [`[hlsnative] Total fragments: ${n}`] : []),
        `[download] Destination: dl${fmt === '' ? '' : `.f${fmt}`}.mp4`,
        ...rows(n).slice(0, rowsTo + 1),
        ...(rowsTo === n ? rows(n).slice(-1) : []),
    ]
    let direct = (fmt, ps) => [
        `[download] Destination: dl${fmt === '' ? '' : `.f${fmt}`}.mp4`,
        ...ps.map((p) => `[download]  ${p.toFixed(1)}% of   10.00MiB at    1.00MiB/s ETA 00:05`),
        '[download] 100% of   10.00MiB in 00:00:10 at 1.00MiB/s',
    ]
    let text = (ls) => `${ls.join('\n')}\n`
    let head = (fmts) => `[info] 影片: Downloading 1 format(s): ${fmts}`

    let r2 = (v) => Math.round(v * 100) / 100
    let brief = (calls) => calls.map(([p, nn, na]) => [r2(p), nn, na])

    describe(`funProg can not affect the download`, function() {

        let out = text([head('0'), ...track('', 3)])
        for (let c of [
            {
                title: 'throws',
                fail: (e) => {
                    throw e
                },
            },
            {
                title: 'returns a rejected promise',
                fail: async(e) => {
                    throw e
                },
            },
        ]) {
            it(`should finish the download, keep reporting, and print only the first failure when funProg ${c.title} every time`, async function() {
                let n = 0
                let r = await run(out, {
                    funProg: () => {
                        n += 1
                        return c.fail(new Error(`boom ${n}`))
                    },
                })
                assert.deepEqual(r.unhandled, [])
                assert.equal(r.value, 'ok')
                assert.equal(fs.readFileSync(r.fp, 'utf8'), 'FAKE-MP4 https://example.invalid/v')
                assert.deepEqual(brief(r.calls), [[33, 1, 3], [66, 2, 3], [99, 3, 3], [100, 3, 3]])
                assert.equal(r.logs.length, 1)
                assert.equal(r.logs[0][0], MSG_PROG)
                assert.equal(r.logs[0][1].message, 'boom 1')
            })
        }

        it(`should resolve when only the last report (100) fails, since the file is already in place`, async function() {
            let r = await run(out, {
                funProg: (p) => {
                    if (p === 100) {
                        throw null // eslint-disable-line no-throw-literal
                    }
                },
            })
            assert.equal(r.value, 'ok')
            assert.equal(fs.existsSync(r.fp), true)
            assert.equal(r.logs.length, 1)
            assert.equal(r.logs[0][0], MSG_PROG)
        })

        it(`should print each failing download once, and nothing when funProg works`, async function() {
            let fail = () => {
                throw new Error('x')
            }
            assert.equal((await run(out, { funProg: fail })).logs.length, 1)
            assert.equal((await run(out, { funProg: fail })).logs.length, 1) //只印1次者為每次下載, 非每個行程
            assert.deepEqual((await run(out)).logs, [])
        })

        it(`should mask the query of the url in the printed error`, async function() {
            let url = 'https://example.invalid/v?sig=SECRET-QUERY-VALUE'
            let r = await run(out, {
                url,
                funProg: () => {
                    throw new Error(`can not report ${url} with SECRET-QUERY-VALUE`)
                },
            })
            assert.equal(r.value, 'ok')
            assert.equal(r.logs.length, 1)
            assert.equal(r.logs[0][1] instanceof Error, true)
            assert.match(r.logs[0][1].message, /^can not report /)
            assert.equal(r.logs[0][1].message.includes('SECRET-QUERY-VALUE'), false, r.logs[0][1].message)
        })

    })

    describe(`fragments`, function() {

        it(`should add up the fragments of every track of a separate video and audio download, without going back in percentage`, async function() {
            //影4段、音3段: 音軌之總數於第2軌開始才知道, na由4增為7
            let r = await run(text([head('100+aud-en'), ...track('100', 4), ...track('aud-en', 3), '[Merger] Merging formats into "dl.mp4"']))
            assert.equal(r.value, 'ok')
            assert.deepEqual(brief(r.calls), [
                [12.38, 1, 4], [24.75, 2, 4], [37.13, 3, 4], [49.5, 4, 4],
                [66, 5, 7], [82.5, 6, 7], [99, 7, 7],
                [100, 7, 7],
            ])
        })

        it(`should tell the tracks apart by the format in the file name when the total is only in the progress rows`, async function() {
            let r = await run(text([head('100+aud-en'), ...track('100', 4, { total: false }), ...track('aud-en', 3, { total: false })]))
            assert.deepEqual(brief(r.calls).slice(-5), [[49.5, 4, 4], [66, 5, 7], [82.5, 6, 7], [99, 7, 7], [100, 7, 7]])
        })

        it(`should keep the report of a single track as it is: the fragment number and the total of that track`, async function() {
            let exp = [[24.75, 1, 4], [49.5, 2, 4], [74.25, 3, 4], [99, 4, 4], [100, 4, 4]]
            assert.deepEqual(brief((await run(text([head('0'), ...track('', 4)]))).calls), exp)
            assert.deepEqual(brief((await run(text([head('0'), ...track('', 4, { total: false })]))).calls), exp)
        })

        it(`should not report more fragments than the total when the initialization fragment is numbered but not counted`, async function() {
            //分段mp4: yt-dlp報總數3而序號至4(實測YouTube之影軌報37而序號至38), nn與百分比皆以總數為上限
            let extra = (fmt) => [...track(fmt, 3).slice(0, -1), '[download]  99.0% of ~   1.00MiB at    1.00MiB/s ETA 00:00 (frag 4/3)', '[download] 100% of    1.00MiB in 00:00:01 at 1.00MiB/s']
            let r = await run(text([head('0'), ...extra('')]))
            assert.deepEqual(brief(r.calls), [[33, 1, 3], [66, 2, 3], [99, 3, 3], [100, 3, 3]])
            r = await run(text([head('100+140'), ...extra('100'), ...direct('140', [50])]))
            assert.deepEqual(brief(r.calls), [[16.5, 1, 3], [33, 2, 3], [49.5, 3, 3], [74.25, 3, 3], [99, 3, 3], [100, 3, 3]])
            //失敗訊息之進度同一來源
            r = await run(text([head('100+140'), ...extra('100')]), { err: 'ERROR: unable to download video data: HTTP Error 403: Forbidden\n', code: 1 })
            assert.equal(r.value.split('\n')[1], 'progress: 3/3 fragments downloaded before failure')
        })

        it(`should not put the query values of the url in the error of a failure`, async function() {
            let url = 'https://example.invalid/v?sig=Zx81qLm-9sKq4'
            let r = await run(text([head('0')]), { url, err: `ERROR: Unsupported URL: ${url}\nERROR: [site] Zx81qLm-9sKq4: failed\n`, code: 1 })
            assert.equal(r.ok, false)
            assert.deepEqual(r.value.split('\n').slice(1), ['ERROR: Unsupported URL: https://example.invalid/v', 'ERROR: [site] ***: failed'])
        })

        it(`should keep the report without fragments as it is: percentage of 100`, async function() {
            let r = await run(text([head('137+140'), ...direct('137', [10, 50]), ...direct('140', [40])]))
            assert.deepEqual(brief(r.calls), [[4.95, 5, 100], [24.75, 25, 100], [49.5, 50, 100], [69.3, 69, 100], [99, 99, 100], [100, 100, 100]])
        })

        it(`should keep reporting while a track without fragments is downloaded after or before one with fragments`, async function() {
            //先片段後直接: 直接下載之軌期間nn不變, 仍隨百分比回報
            let r = await run(text([head('100+140'), ...track('100', 2), ...direct('140', [20, 20.1, 60])]))
            assert.deepEqual(brief(r.calls), [[24.75, 1, 2], [49.5, 2, 2], [59.4, 2, 2], [79.2, 2, 2], [99, 2, 2], [100, 2, 2]])
            //先直接後片段: 前1軌之nn為百分比, 本軌起為片段數
            r = await run(text([head('137+aud'), ...direct('137', [50]), ...track('aud', 3)]))
            assert.deepEqual(brief(r.calls), [[24.75, 25, 100], [49.5, 50, 100], [66, 1, 3], [82.5, 2, 3], [99, 3, 3], [100, 3, 3]])
        })

        it(`should report the sum over the tracks in the progress line of a failure`, async function() {
            let err = 'ERROR: unable to download video data: HTTP Error 404: Not Found\n'
            let r = await run(text([head('100+aud-en'), ...track('100', 4), ...track('aud-en', 3, { rowsTo: 1 })]), { err, code: 1 })
            assert.equal(r.ok, false)
            assert.deepEqual(r.value.split('\n').slice(1), ['progress: 5/7 fragments downloaded before failure', err.trim()])
            assert.equal(fs.existsSync(r.fp), false)
        })

        it(`should report what is known so far when the failure comes before the first fragment of a track, and no progress line when nothing is known`, async function() {
            let err = 'ERROR: unable to download video data: HTTP Error 404: Not Found\n'
            let cs = [
                { title: 'no output at all', ls: [], exp: '' },
                { title: 'the total is not positive', ls: [head('0'), '[hlsnative] Total fragments: 0'], exp: '' },
                { title: 'a total of 0 before the real one', ls: [head('0'), '[hlsnative] Total fragments: 0', '[hlsnative] Total fragments: 4'], exp: '0/4' },
                { title: 'only the total of 4', ls: [head('0'), '[hlsnative] Total fragments: 4'], exp: '0/4' },
                { title: 'only the total of 1', ls: [head('0'), '[hlsnative] Total fragments: 1'], exp: '0/1' },
                { title: 'only a row of fragment 0', ls: [head('0'), ...track('', 4, { total: false, rowsTo: 0 })], exp: '0/4' },
                { title: 'the second track has not finished a fragment', ls: [head('100+aud-en'), ...track('100', 4), ...track('aud-en', 3, { rowsTo: 0 })], exp: '4/7' },
            ]
            for (let c of cs) {
                let r = await run(c.ls.length > 0 ? text(c.ls) : '', { err, code: 1 })
                assert.deepEqual(r.value.split('\n').slice(1), [...(c.exp === '' ? [] : [`progress: ${c.exp} fragments downloaded before failure`]), err.trim()], c.title)
            }
        })

        it(`should tell the exit code and the last lines of the output when yt-dlp fails without an ERROR`, async function() {
            let r = await run(text([head('0'), '[hlsnative] Total fragments: 4', 'line 1', 'line 2', 'line 3']), { code: 3 })
            assert.deepEqual(r.value.split('\n'), ['[execFailed] yt-dlp exited abnormally without error message', 'progress: 0/4 fragments downloaded before failure', 'code[3]:', 'line 1', 'line 2', 'line 3'])
        })

        it(`should report tracks of one fragment`, async function() {
            let r = await run(text([head('0'), ...track('', 1)]))
            assert.deepEqual(brief(r.calls), [[99, 1, 1], [100, 1, 1]])
            r = await run(text([head('100+140'), ...track('100', 1), ...direct('140', [20, 60])]))
            assert.deepEqual(brief(r.calls), [[49.5, 1, 1], [59.4, 1, 1], [79.2, 1, 1], [99, 1, 1], [100, 1, 1]])
        })

        it(`should report from the first fragment on when a track of many fragments follows one without fragments`, async function() {
            //第1段只使百分比增加不到1: 前1軌之nn為百分比(50), 不可拿來與片段數比較
            let r = await run(text([head('137+aud'), ...direct('137', [50]), ...track('aud', 200)]))
            assert.deepEqual(brief(r.calls).slice(0, 3), [[24.75, 25, 100], [49.5, 50, 100], [49.75, 1, 200]])
        })

        it(`should not report again when neither the fragment number nor the whole percentage has grown, nor below 1 percent`, async function() {
            let r = await run(text([head('0'), ...direct('', [0.1, 0.4, 10, 10.2, 11])]))
            assert.deepEqual(brief(r.calls), [[9.9, 10, 100], [10.89, 11, 100], [99, 99, 100], [100, 100, 100]])
            //單軌有片段資訊者只依片段數回報: 最後1段之進度列未出現時, 其完成列不另回報
            r = await run(text([head('0'), ...track('', 4, { rowsTo: 3 }), '[download] 100% of    1.00MiB in 00:00:01 at 1.00MiB/s']))
            assert.deepEqual(brief(r.calls), [[24.75, 1, 4], [49.5, 2, 4], [74.25, 3, 4], [100, 4, 4]])
            //多軌而尚無完成之片段, 百分比未滿1%者不回報
            r = await run(text([head('100+140'), '[hlsnative] Total fragments: 4', '[download]   0.4% of   10.00MiB at    1.00MiB/s ETA 00:05']))
            assert.deepEqual(brief(r.calls), [[100, 4, 4]])
        })

        it(`should not count more tracks than there are formats when a total is printed twice`, async function() {
            let r = await run(text([head('0'), '[hlsnative] Total fragments: 4', ...track('', 4)]))
            assert.deepEqual(brief(r.calls), [[24.75, 1, 4], [49.5, 2, 4], [74.25, 3, 4], [99, 4, 4], [100, 4, 4]])
            //第1軌之總數印兩次, 不得佔掉第2軌之位置: 兩軌之段數相異才驗得出
            r = await run(text([head('100+aud-en'), '[hlsnative] Total fragments: 4', ...track('100', 4), ...track('aud-en', 3)]))
            assert.deepEqual(brief(r.calls), [
                [12.38, 1, 4], [24.75, 2, 4], [37.13, 3, 4], [49.5, 4, 4],
                [66, 5, 7], [82.5, 6, 7], [99, 7, 7],
                [100, 7, 7],
            ])
        })

        //noBack, prog不倒退, 且nn不逾na
        let noBack = (calls) => {
            for (let i = 0; i < calls.length; i++) {
                assert.equal(i === 0 || calls[i][0] >= calls[i - 1][0], true, JSON.stringify(calls))
                assert.equal(calls[i][1] <= calls[i][2], true, JSON.stringify(calls))
            }
        }

        it(`should count a track once when it starts over: its total and file name are printed again before or after its progress rows`, async function() {
            for (let [a, b] of [[4, 3], [3, 4], [4, 4], [1, 5]]) {
                let sum = a + b
                let cs = {
                    'first track, before any row': [...track('100', a, { rowsTo: 0 }).slice(0, 3), ...track('100', a), ...track('aud-en', b)],
                    'first track, after some rows': [...track('100', a, { rowsTo: Math.max(a - 1, 0) }), ...track('100', a), ...track('aud-en', b)],
                    'first track, after all rows': [...track('100', a), ...track('100', a), ...track('aud-en', b)],
                    'second track, before any row': [...track('100', a), ...track('aud-en', b, { rowsTo: 0 }).slice(0, 3), ...track('aud-en', b)],
                    'second track, after some rows': [...track('100', a), ...track('aud-en', b, { rowsTo: Math.max(b - 1, 0) }), ...track('aud-en', b)],
                    'both tracks again, in the same order': [...track('100', a), ...track('aud-en', b), ...track('100', a), ...track('aud-en', b)],
                    'the total only in the rows the second time': [...track('100', a), ...track('100', a, { total: false }), ...track('aud-en', b, { total: false })],
                }
                for (let [k, ls] of Object.entries(cs)) {
                    let r = await run(text([head('100+aud-en'), ...ls]))
                    assert.equal(r.value, 'ok')
                    assert.deepEqual(brief(r.calls).at(-1), [100, sum, sum], `${a}+${b} ${k}`)
                    noBack(r.calls)
                }
            }
        })

        it(`should take the new total when a track starts over with another one, never below what has been downloaded`, async function() {
            let r = await run(text([head('100+aud-en'), ...track('100', 6, { rowsTo: 2 }), ...track('100', 4), ...track('aud-en', 3)]))
            assert.deepEqual(brief(r.calls).at(-1), [100, 7, 7])
            noBack(r.calls)
            r = await run(text([head('100+aud-en'), ...track('100', 6, { rowsTo: 5 }), ...track('100', 4), ...track('aud-en', 3)]))
            assert.deepEqual(brief(r.calls).at(-1), [100, 8, 8])
            noBack(r.calls)
        })

        it(`should count a single track once when it starts over, also in the progress line of a failure`, async function() {
            let r = await run(text([head('0'), ...track('', 4, { rowsTo: 2 }), ...track('', 4)]))
            assert.deepEqual(brief(r.calls), [[24.75, 1, 4], [49.5, 2, 4], [74.25, 3, 4], [99, 4, 4], [100, 4, 4]])
            let err = 'ERROR: unable to download video data: HTTP Error 404: Not Found\n'
            r = await run(text([head('0'), ...track('', 4, { rowsTo: 2 }), ...track('', 4, { rowsTo: 0 })]), { err, code: 1 })
            assert.equal(r.value.split('\n')[1], 'progress: 2/4 fragments downloaded before failure')
            //重印之總數出現後, 檔名列尚未出現即失敗: 不重複計入
            r = await run(text([head('100+aud-en'), ...track('100', 4, { rowsTo: 2 }), '[hlsnative] Total fragments: 4']), { err, code: 1 })
            assert.equal(r.value.split('\n')[1], 'progress: 2/4 fragments downloaded before failure')
        })

        it(`should count the total of the next track before its file name is printed, unless there are no more formats, in the progress line of a failure`, async function() {
            let err = 'ERROR: unable to download video data: HTTP Error 404: Not Found\n'
            for (let [fmts, first, line] of [
                ['100+aud-en', [], '0/3'],
                ['100+aud-en', track('100', 4), '4/7'],
                ['0', track('', 4), '4/4'],
            ]) {
                let r = await run(text([head(fmts), ...first, '[hlsnative] Total fragments: 3']), { err, code: 1 })
                assert.equal(r.value.split('\n')[1], `progress: ${line} fragments downloaded before failure`)
            }
        })

        it(`should know the total of a track once its file name is printed, before any row, in the progress line of a failure`, async function() {
            let err = 'ERROR: unable to download video data: HTTP Error 404: Not Found\n'
            for (let [fmts, ls, line] of [
                ['0', ['[hlsnative] Total fragments: 1', '[download] Destination: dl.mp4'], '0/1'],
                ['100+aud-en', [...track('100', 4, { rowsTo: 2 }), '[hlsnative] Total fragments: 5', '[download] Destination: dl.f100.mp4'], '2/5'], //同一軌重來而總數不同
                ['0', [...track('', 4), ...track('extra', 6, { rowsTo: 5 })], '4/4'], //檔名多於格式數(yt-dlp實際不會如此輸出): 其進度列仍歸最後1軌, 以該軌之總數為上限
            ]) {
                let r = await run(text([head(fmts), ...ls]), { err, code: 1 })
                assert.equal(r.value.split('\n')[1], `progress: ${line} fragments downloaded before failure`)
            }
        })

        it(`should not let a file without fragments take the place of a track`, async function() {
            //沒有片段資訊之檔不佔軌數, 其後有片段資訊者之總數照常取得
            let err = 'ERROR: unable to download video data: HTTP Error 404: Not Found\n'
            for (let [fmts, ls] of [
                ['0', ['[download] Destination: dl.txt', '[hlsnative] Total fragments: 5', '[download] Destination: dl.mp4']],
                ['100+aud-en', ['[download] Destination: dl.f100.mp4', '[download] Destination: dl.txt', '[hlsnative] Total fragments: 5', '[download] Destination: dl.faud-en.mp4']],
            ]) {
                let r = await run(text([head(fmts), ...ls]), { err, code: 1 })
                assert.equal(r.value.split('\n')[1], `progress: 0/5 fragments downloaded before failure`)
            }
        })

        it(`should add up three tracks, and count each once when they start over`, async function() {
            let h = head('100+aud-en+aud-fr')
            let r = await run(text([h, ...track('100', 4), ...track('aud-en', 3), ...track('aud-fr', 2)]))
            assert.deepEqual(brief(r.calls), [
                [8.25, 1, 4], [16.5, 2, 4], [24.75, 3, 4], [33, 4, 4],
                [44, 5, 7], [55, 6, 7], [66, 7, 7],
                [82.5, 8, 9], [99, 9, 9],
                [100, 9, 9],
            ])
            r = await run(text([h, ...track('100', 4), ...track('100', 4), ...track('aud-en', 3, { rowsTo: 1 }), ...track('aud-en', 3), ...track('aud-fr', 2), ...track('aud-fr', 2)]))
            assert.deepEqual(brief(r.calls).at(-1), [100, 9, 9])
            noBack(r.calls)
        })

        it(`should not go beyond the number of formats when more files than that are reported`, async function() {
            //格式清單只有1項而出現第2個檔名: 不另計1軌, 其總數不取
            for (let n of [3, 6]) {
                let r = await run(text([head('0'), ...track('', 4), ...track('extra', n)]))
                assert.deepEqual(brief(r.calls).at(-1), [100, 4, 4])
                noBack(r.calls)
            }
        })

        it(`should keep the report of a single track as it is when its fragments appear only halfway`, async function() {
            //同改前: 前段之nn為百分比, 其後之片段數未超過它者不回報
            let r = await run(text([head('0'), '[download]  50.0% of   10.00MiB at    1.00MiB/s ETA 00:05', ...track('', 4)]))
            assert.deepEqual(brief(r.calls), [[49.5, 50, 100], [100, 4, 4]])
        })

    })

    describe(`output cut at any place`, function() {

        let out = text([head('100+aud-en'), ...track('100', 4), ...track('aud-en', 3)])

        it(`should have a fixture that really cuts the output into single bytes`, async function() {
            //夾具自驗: 收到之塊數等於位元組數
            let n = 0
            fr.chunk = 1
            let c = cp.spawn('x', ['-o', 'dl.%(ext)s', '--', 'https://example.invalid/image'], { cwd: fdOut, windowsHide: true })
            c.stdout.on('data', (b) => {
                assert.equal(b.length, 1)
                n += 1
            })
            await new Promise((resolve) => c.once('close', resolve))
            assert.equal(n, '[download]  50.0% of   10.00MiB at    1.00MiB/s ETA 00:05\n[download] 100% of   10.00MiB in 00:00:10 at 1.00MiB/s\n'.length)
        })

        for (let chunk of [1, 7, 64]) {
            it(`should report the same progress when the output arrives in pieces of ${chunk} byte(s) as when it arrives at once`, async function() {
                let a = await run(out)
                let b = await run(out, { chunk })
                assert.equal(b.value, 'ok')
                assert.equal(a.calls.length, 8)
                assert.deepEqual(b.calls, a.calls)
            })
        }

        it(`should also read the last row when it has no line break, and rows that end with CRLF`, async function() {
            let ls = [head('0'), ...track('', 4)].slice(0, -1) //末列為(frag 4/4)
            let exp = [[24.75, 1, 4], [49.5, 2, 4], [74.25, 3, 4], [99, 4, 4], [100, 4, 4]]
            assert.deepEqual(brief((await run(ls.join('\n'), { chunk: 5 })).calls), exp)
            assert.deepEqual(brief((await run(`${ls.join('\r\n')}\r\n`, { chunk: 5 })).calls), exp)
        })

        it(`should give the same rejection, with multi-byte characters intact, when the error output arrives byte by byte`, async function() {
            let err = 'WARNING: [generic] 警告：第1則\nERROR: [generic] a: 無法連線，因為目標電腦拒絕連線。\n'
            let a = await run(out, { err, code: 1 })
            let b = await run(out, { err, code: 1, chunk: 1 })
            assert.equal(a.ok, false)
            assert.equal(a.value, '[dlpFailed] yt-dlp failed, see the error message below\nprogress: 7/7 fragments downloaded before failure\nERROR: [generic] a: 無法連線，因為目標電腦拒絕連線。\nWARNING: [generic] 警告：第1則')
            assert.equal(b.value, a.value)
        })

    })

})
