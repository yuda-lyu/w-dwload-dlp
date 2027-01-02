import fs from 'fs'
import assert from 'assert/strict'
import watchFragments from '../src/watchFragments.mjs'


//規格(sgud/rule/rulebook_download.md R14): 由yt-dlp與ffmpeg之輸出判定來源是否缺片段
//1. 清單所列者(HLS; DASH之SegmentTimeline、SegmentList)缺任一段即不完整
//2. 由片長推算者(DASH之編號規則加片長), 以各Period為單位: 某一軌於其Period之最末連續數段404為該軌於該Period到此為止; 中間缺段、末段為404以外之狀態、第1個媒體片段即缺者為不完整
//3. 一經確定即可得知(putOut、putErr回傳true), 不待下載結束; 未確定者於結束時判定
//4. 說明只含固定詞彙與數字
//樣本test/tools/dlpFragmentSamples.json為真yt-dlp.exe(2026.12.12)與其所起之ffmpeg.exe於本機服務之實際輸出, 只把網址換成示意值並刪去重複之重試列與進度列; info為其片段清單檔之內容
let S = JSON.parse(fs.readFileSync('test/tools/dlpFragmentSamples.json', 'utf8'))

let LISTED = 'fragments are listed by the source'
let COUNTED = 'fragments are counted from the duration'

//fragmentsOf, 由樣本之片段清單取輸出檔名為fn之軌(影音分軌者檔名為dl.f<格式>.<副檔名>)
let fragmentsOf = (info) => (fn) => {
    let [one, many] = info
    let t = Array.isArray(many) ? many.find((v) => fn.startsWith(`dl.f${v.format_id}.`)) : undefined
    return (t || one).fragments
}

//feedParts, 依序餵入各段[函數名, 文字]之各列, 回傳{ at: 首次得知已確定不完整之列(未曾者為空字串), early: 當時之說明, end: 結束時之說明 }
let feedParts = (parts, getFragments) => {
    let w = watchFragments({ getFragments })
    let at = ''
    let early = ''
    for (let [put, text] of parts) {
        for (let l of text.split(/[\r\n]/)) {
            if (w[put](l) && at === '') {
                at = l
                early = w.getMissing()
            }
        }
    }
    return { at, early, end: w.getMissing(true) }
}
let feed = (out, err = '', getFragments) => feedParts([['putOut', out], ['putErr', err]], getFragments)

//feedSample, 樣本之兩串流依yt-dlp之先後交錯: 印出一軌之輸出檔名後才起該軌之ffmpeg, 故第k個ffmpeg之stderr(各以'delegated to ffmpeg'之警告起首)接在第k個輸出檔名之後
let feedSample = (name) => {
    let { out, err, info } = S[name]
    let outs = out.split(/(?<=^\[download\] Destination: .+\n)/m)
    let errs = err.split(/^(?=WARNING: .* delegated to ffmpeg$)/m)
    assert.equal(errs.length <= outs.length, true, name)
    return feedParts(outs.flatMap((s, k) => [['putOut', s], ['putErr', errs[k] || '']]), fragmentsOf(info))
}


//dash, 組出DASH一軌之輸出: n為總片段數(含初始化段), evs為事件: 數字為收到該片段, [編號, 狀態]為重試後略過
let track = (fn, n, evs, fd = 'dashsegments') => [
    `[${fd}] Total fragments: ${n}`,
    `[download] Destination: ${fn}`,
    ...evs.flatMap((v) => Array.isArray(v)
        ? [
            v[1] >= 500 ? `[download] Got error: HTTP Error ${v[1]}: Internal Server Error. Retrying (10/10)...` : `[download] Got error: HTTP Error ${v[1]}: Not Found. Retrying fragment ${v[0]} (10/10)...`,
            `[download] fragment not found; Skipping fragment ${v[0]} ...`,
        ]
        : [`[download]  34.4% of ~  13.59KiB at   10.58KiB/s ETA Unknown (frag ${v}/${n})`]),
]
let lines = (...vs) => vs.flat().join('\n')

//各種寫法之片段清單: init為初始化片段數
let fr = (names, durations, init = 1) => [
    ...Array.from({ length: init }, () => ({ path: 'init.m4s' })),
    ...names.map((v, i) => ({ path: v, ...(durations[i] === undefined ? {} : { duration: durations[i] }) })),
]
let same = (n, d = 2) => Array.from({ length: n }, () => d)


describe(`watchFragments`, function() {

    describe(`real outputs`, function() {

        it(`should have samples that come from the cases they name, all of them ending with exit code 0 but the ones with a fragment that fails by itself`, function() {
            assert.deepEqual(Object.keys(S).filter((k) => S[k].code !== 0), ['hlsMid500', 'hlsMidCut', 'dashMid500'])
            for (let [k, v] of Object.entries(S)) {
                assert.equal(v.out.includes('[download] Destination: dl.'), true, k)
                assert.equal(/127\.0\.0\.1|[A-Z]:\\/.test(`${v.out}${v.err}`), false, k)
            }
        })

        for (let k of ['hlsOk', 'hlsRetryOk', 'dashFull', 'dashShortAudio', 'dashBothLast404', 'dashEvenLast404', 'dashTwoOk', 'dashThreeLast404', 'dashMixOk', 'ffOk', 'ff2Ok']) {
            it(`should take ${k} as complete`, function() {
                assert.deepEqual(feedSample(k), { at: '', early: '', end: '' })
            })
        }

        for (let [k, at, early, end] of [
            ['hlsFirst404', 'Skipping fragment 1 ', `track 1: ${LISTED}, missing 1 (HTTP 404) of 4`],
            ['hlsMid404', 'Skipping fragment 2 ', `track 1: ${LISTED}, missing 2 (HTTP 404) of 4`],
            ['hlsLast404', 'Skipping fragment 4 ', `track 1: ${LISTED}, missing 4 (HTTP 404) of 4`],
            ['hls403From2', 'Skipping fragment 2 ', `track 1: ${LISTED}, missing 2 (HTTP 403) of 4`, `track 1: ${LISTED}, missing 2-4 (HTTP 403) of 4`],
            ['hlsAudio404', 'Skipping fragment 2 ', `track 2: ${LISTED}, missing 2 (HTTP 404) of 3`],
            ['dashMid404', '(frag 2/5)', `track 1: ${COUNTED}, missing 3 (HTTP 404) of 5`], //之後又收到片段才確定不是結尾
            ['dashLast403', 'Skipping fragment 5 ', `track 1: ${COUNTED}, missing 5 (HTTP 403) of 5`],
            ['dashAudioAll404', 'Skipping fragment 2 ', `track 2: ${COUNTED}, missing 2 (HTTP 404) of 5`, `track 2: ${COUNTED}, missing 2-5 (HTTP 404) of 5`],
            ['dashLineLast404', 'Skipping fragment 5 ', `track 1: ${LISTED}, missing 5 (HTTP 404) of 5`],
            ['dashTimeLast404', 'Skipping fragment 5 ', `track 1: ${LISTED}, missing 5 (HTTP 404) of 5`],
            ['dashTwoMid404', '(frag 2/10)', `track 1 period 1: ${COUNTED}, missing 3 (HTTP 404) of 10`],
            ['dashTwoFirst404', 'Skipping fragment 7 ', `track 1 period 2: ${COUNTED}, missing 7 (HTTP 404) of 10`],
            ['dashTwoLast403', 'Skipping fragment 5 ', `track 1 period 1: ${COUNTED}, missing 5 (HTTP 403) of 10`],
            ['dashLinesLast404', 'Skipping fragment 5 ', `track 1 period 1: ${LISTED}, missing 5 (HTTP 404) of 10`],
            ['dashMixLast404', 'Skipping fragment 10 ', `track 1 period 2: ${LISTED}, missing 10 (HTTP 404) of 10`],
            ['ffMid404', 'Segment 1 of playlist 0 failed too many times, skipping', `track 1: ${LISTED}, missing 1 (HTTP 404)`],
            ['ffLast403', 'Segment 3 of playlist 0 failed too many times, skipping', `track 1: ${LISTED}, missing 3 (HTTP 403)`],
            ['ffMidCut', 'Stream ends prematurely at ', `track 1: ${LISTED}, one ends before its declared length`],
            ['ff2Audio404', 'Segment 1 of playlist 0 failed too many times, skipping', `track 2: ${LISTED}, missing 1 (HTTP 404)`],
        ]) {
            it(`should tell that ${k} is not complete as soon as it is certain`, function() {
                let r = feedSample(k)
                assert.equal(r.at.includes(at), true, r.at)
                assert.equal(r.early, early)
                assert.equal(r.end, end || early)
            })
        }

        it(`should show in the samples that the number in a progress row counts the fragments obtained, not the position: after one is skipped it goes on from the same number, and nothing is printed after the last one`, function() {
            //據此以[略過後是否又收到片段]判斷, 不以進度列之分子為片段編號
            let rows = S.dashTwoOk.out.split('\n').slice(S.dashTwoOk.out.split('\n').findIndex((l) => l.includes('dl.f1.')))
            let i5 = rows.findIndex((l) => l.includes('Skipping fragment 5 '))
            assert.deepEqual([rows[i5 - 3], rows[i5 + 1]].map((l) => /\(frag (\d+)\/10\)/.exec(l)[1]), ['4', '4'])
            let i10 = rows.findIndex((l) => l.includes('Skipping fragment 10 '))
            assert.equal(/\(frag 8\/10\)/.test(rows[i10 - 3]), true)
            assert.equal(rows.slice(i10).some((l) => l.includes('(frag ')), false)
        })

        for (let [k, end] of [
            ['hlsMid500', `track 1: ${LISTED}, missing 2 (no HTTP status) of 4`],
            ['hlsMidCut', `track 1: ${LISTED}, missing 2 (no HTTP status) of 4`],
            ['dashMid500', `track 1: ${COUNTED}, missing 3 (no HTTP status) of 5`],
        ]) {
            it(`should not ask to stop for ${k}, which yt-dlp itself ends with an error`, function() {
                assert.deepEqual(feedSample(k), { at: '', early: '', end })
            })
        }

    })

    describe(`which fragments may be missing`, function() {

        let counted = () => fr(['s-1.m4s', 's-2.m4s', 's-3.m4s', 's-4.m4s'], same(4))

        for (let [title, evs, at, end] of [
            ['the last one is 404', [1, 2, 3, 4, [5, 404]], '', ''],
            ['the last two are 404', [1, 2, 3, [4, 404], [5, 404]], '', ''],
            ['only the first media fragment exists', [1, 2, [3, 404], [4, 404], [5, 404]], '', ''],
            ['no media fragment exists', [1, [2, 404], [3, 404], [4, 404], [5, 404]], 'Skipping fragment 2 ', 'missing 2-5 (HTTP 404) of 5'],
            ['the first media fragment is missing', [1, [2, 404], 2, 3, 4], 'Skipping fragment 2 ', 'missing 2 (HTTP 404) of 5'],
            ['one in the middle is missing', [1, 2, [3, 404], 3, 4], '(frag 3/5)', 'missing 3 (HTTP 404) of 5'],
            ['one in the middle and the last one are missing', [1, 2, [3, 404], 3, [5, 404]], '(frag 3/5)', 'missing 3 (HTTP 404), 5 (HTTP 404) of 5'],
            ['the last one is 403', [1, 2, 3, 4, [5, 403]], 'Skipping fragment 5 ', 'missing 5 (HTTP 403) of 5'],
            ['the last two are 404 and 410', [1, 2, 3, [4, 404], [5, 410]], 'Skipping fragment 5 ', 'missing 4 (HTTP 404), 5 (HTTP 410) of 5'],
            ['the output ends before the last one is known', [1, 2, 3, [4, 404]], '', 'missing 4 (HTTP 404) of 5'],
        ]) {
            it(`should take a track counted from the duration as ${end === '' ? 'complete' : 'not complete'} when ${title}`, function() {
                let r = feed(lines(track('dl.mp4', 5, evs)), '', counted)
                assert.equal(r.at.includes(at) && (at !== '' || r.at === ''), true, r.at)
                assert.equal(r.end, end === '' ? '' : `track 1: ${COUNTED}, ${end}`)
            })
        }

        it(`should judge each track by itself`, function() {
            let text = lines(track('dl.f0.mp4', 5, [1, 2, 3, 4, [5, 404]]), track('dl.f1.m4a', 5, [1, 2, 3, 4, 5]), track('dl.f2.m4a', 5, [1, 2, 3, [4, 404], [5, 404]]))
            assert.deepEqual(feed(text, '', counted), { at: '', early: '', end: '' }) //後一軌之進度不使前一軌成為中間缺段
            text = lines(track('dl.f0.mp4', 5, [1, 2, [3, 404], 3, 4]), track('dl.f1.m4a', 5, [1, 2, 3, 4, [5, 403]]))
            assert.equal(feed(text, '', counted).end, `track 1: ${COUNTED}, missing 3 (HTTP 404) of 5\ntrack 2: ${COUNTED}, missing 5 (HTTP 403) of 5`)
        })

        it(`should ask for the fragment list of a track only when one of it is skipped, and once`, function() {
            let fns = []
            let get = (fn) => {
                fns.push(fn)
                return counted()
            }
            feed(lines(track('dl.f0.mp4', 5, [1, 2, 3, 4, 5]), track('dl.f1.m4a', 5, [1, 2, [3, 404], [4, 404], [5, 404]]), track('dl.f2.ts', 3, [1, [2, 404]], 'hlsnative')), '', get)
            assert.deepEqual(fns, ['dl.f1.m4a'])
        })

        it(`should not take the end of a track as missing until told that the download has ended`, function() {
            let w = watchFragments({ getFragments: counted })
            track('dl.mp4', 5, [1, 2, 3, [4, 404]]).forEach((l) => w.putOut(l))
            assert.equal(w.getMissing(), '')
            assert.equal(w.getMissing(false), '')
            assert.equal(w.getMissing(true), `track 1: ${COUNTED}, missing 4 (HTTP 404) of 5`)
        })

        it(`should tell the number of fragments also when there is only one`, function() {
            assert.equal(feed(lines(track('dl.mp4', 1, [[1, 404]], 'hlsnative'))).end, `track 1: ${LISTED}, missing 1 (HTTP 404) of 1`)
        })

        it(`should join neighbours with the same status only`, function() {
            let text = lines(track('dl.mp4', 9, [[1, 404], [2, 404], [3, 403], [4, 403], 4, [6, 403], [8, 404]], 'hlsnative'))
            assert.equal(feed(text).end, `track 1: ${LISTED}, missing 1-2 (HTTP 404), 3-4 (HTTP 403), 6 (HTTP 403), 8 (HTTP 404) of 9`)
        })

        it(`should not use the status of an earlier fragment, try or track for one that is skipped for another reason`, function() {
            for (let text of [
                lines(track('dl.mp4', 4, [1, [2, 404], [3, 500]], 'hlsnative')).replace('[download] fragment not found; Skipping fragment 2 ...\n', ''), //前一片段重試後成功
                lines(track('dl.f0.mp4', 4, [1, [2, 404]], 'hlsnative')).replace('\n[download] fragment not found; Skipping fragment 2 ...', '') + '\n' + lines(track('dl.f1.mp4', 4, [1], 'hlsnative'), '[download] fragment not found; Skipping fragment 2 ...'), //前一軌之同一編號
                lines(track('dl.mp4', 4, [1], 'hlsnative'), '[download] Got error: HTTP Error 404: Not Found. Retrying fragment 2 (1/10)...', '[download] Got error: HTTP Error 500: Internal Server Error. Retrying (10/10)...', '[download] fragment not found; Skipping fragment 2 ...'), //同一片段先404後500
            ]) {
                let r = feed(text)
                assert.equal(r.at, '', text)
                assert.match(r.end, /missing [23] \(no HTTP status\) of 4$/)
            }
        })

        it(`should leave the error to yt-dlp when a later fragment is missing too`, function() {
            assert.equal(feed(lines(track('dl.mp4', 4, [1, [2, 500], 2, [4, 404]], 'hlsnative'))).at, '')
        })

        it(`should know the line of other downloaders that skip a fragment`, function() {
            let text = lines('[ism] Total fragments: 3', '[download] Destination: dl.mp4', '[download] Got error: HTTP Error 404: Not Found. Retrying fragment 2 (10/10)...', '[download] Skipping fragment 2 ...')
            assert.equal(feed(text).at, '[download] Skipping fragment 2 ...')
        })

        it(`should not be confused by a number of fragments that is not known, and by a track without fragments`, function() {
            let text = lines('[dashsegments] Total fragments: unknown (live)', track('dl.mp4', 5, [1, 2, 3, [4, 404]]).slice(1))
            assert.equal(feed(text, '', counted).end, `track 1: ${COUNTED}, missing 4 (HTTP 404)`) //不知總數即不能確認為結尾
            text = lines('[download] Destination: dl.f0.mp4', '[download]  50.0% of   10.00MiB at    1.00MiB/s ETA 00:05', track('dl.f1.m4a', 4, [1, [2, 404]], 'hlsnative'))
            assert.equal(feed(text).end, `track 2: ${LISTED}, missing 2 (HTTP 404) of 4`)
        })

        it(`should take a file whose name is printed again as the same track`, function() {
            let text = lines('[download] Destination: dl.f0.mp4', '[download] Destination: dl.f0.mp4', track('dl.f1.m4a', 4, [1, [2, 404]], 'hlsnative'))
            assert.equal(feed(text).end, `track 2: ${LISTED}, missing 2 (HTTP 404) of 4`)
        })

    })

    describe(`how the source lists the fragments of a DASH track`, function() {

        //末段404: 為清單所列者不完整, 為推算者視為該軌到此為止
        for (let [title, fragments, listed, period = ''] of [
            ['a numbering rule and the duration', fr(['s-1.m4s', 's-2.m4s', 's-3.m4s'], same(3)), false],
            ['a numbering rule that passes from 9 to 10', fr(['s-9.m4s', 's-10.m4s', 's-11.m4s'], same(3)), false],
            ['a numbering rule with leading zeros', fr(['s-0099.m4s', 's-0100.m4s', 's-0101.m4s'], same(3)), false],
            ['a numbering rule with a digit before the number', fr(['s19.m4s', 's110.m4s', 's111.m4s'], same(3)), false],
            ['a numbering rule with digits after the number', fr(['s9720.m4s', 's10720.m4s', 's11720.m4s'], same(3)), false],
            ['a numbering rule used twice', fr(['9/s-9.m4s', '10/s-10.m4s', '11/s-11.m4s'], same(3)), false],
            ['a numbering rule without an initialization fragment', fr(['s-1.m4s', 's-2.m4s', 's-3.m4s'], same(3), 0), false],
            ['a numbering rule in two periods of different fragment lengths', [...fr(['a-1.m4s'], [2]), ...fr(['b-1.m4s', 'b-2.m4s'], same(2, 3))], false],
            ['full urls', fr(['s-1.m4s', 's-2.m4s', 's-3.m4s'], same(3)).map((v) => ({ ...v, url: `https://media.example/${v.path}`, path: undefined })), false],
            ['a timeline whose last fragment is shorter', fr(['s-1.m4s', 's-2.m4s', 's-3.m4s'], [2, 2, 1.5]), true],
            ['a timeline whose second fragment is longer', fr(['s-1.m4s', 's-2.m4s', 's-3.m4s'], [2, 2.5, 2.5]), true],
            ['a timeline named by time', fr(['s-0.m4s', 's-5120.m4s', 's-10240.m4s'], same(3)), true],
            ['a timeline named by time with full urls', fr(['s-0.m4s', 's-5120.m4s', 's-10240.m4s'], same(3)).map((v) => ({ ...v, url: `https://media.example/${v.path}`, path: 'x-1.m4s' })), true],
            ['a timeline named by time with round numbers', fr(['s-1000.m4s', 's-2100.m4s', 's-3200.m4s'], same(3)), true],
            ['a timeline of two periods', [...fr(['a-1.m4s'], [2]), ...fr(['b-1.m4s', 'b-2.m4s'], [2, 1])], true, ' period 2'],
            ['a list of names without numbers', fr(['alpha.m4s', 'beta.m4s', 'gamma.m4s'], same(3)), true],
            ['a list of byte ranges of one file', fr(['all.mp4', 'all.mp4', 'all.mp4'], same(3)), true],
            ['a list of names of which only the later one has a number', fr(['s.m4s', 's1.m4s', 's2.m4s'], same(3)), true],
            ['a list of names whose numbers skip one', fr(['s-1.m4s', 's-2.m4s', 's-4.m4s'], same(3)), true],
            ['a list without lengths, as given by a site', fr(['f?range=0-9', 'f?range=10-19', 'f?range=20-29'], [], 0), true],
        ]) {
            it(`should take ${title} as ${listed ? 'listed' : 'counted'}`, function() {
                let n = fragments.length
                let evs = [...Array.from({ length: n - 1 }, (v, i) => i + 1), [n, 404]]
                let r = feed(lines(track('dl.mp4', n, evs)), '', () => fragments)
                assert.equal(r.end, listed ? `track 1${period}: ${LISTED}, missing ${n} (HTTP 404) of ${n}` : '')
                assert.equal(r.at !== '', listed)
            })
        }

        for (let [title, getFragments] of [
            ['there is no function to get it', undefined],
            ['it can not be read', () => null],
            ['it is empty', () => []],
            ['it is not an array', () => 'x'],
        ]) {
            it(`should take the track as counted, with one initialization fragment, when ${title}`, function() {
                assert.equal(feed(lines(track('dl.mp4', 3, [1, 2, [3, 404]])), '', getFragments).end, '')
                assert.equal(feed(lines(track('dl.mp4', 3, [1, [2, 404], [3, 404]])), '', getFragments).end, `track 1: ${COUNTED}, missing 2-3 (HTTP 404) of 3`)
            })
        }

        it(`should take the first fragment as media when there is no initialization fragment`, function() {
            let one = fr(['s-1.m4s', 's-2.m4s', 's-3.m4s'], same(3), 0)
            assert.equal(feed(lines(track('dl.mp4', 3, [1, [2, 404], [3, 404]])), '', () => one).end, '')
            assert.match(feed(lines(track('dl.mp4', 3, [[1, 404], 1, 2])), '', () => one).at, /Skipping fragment 1 /)
        })

    })

    describe(`a DASH track of several periods`, function() {

        //counted, listed, 一個Period之片段: 初始化片段加n個媒體片段, 前者為編號規則, 後者末段較短故確定為清單所列
        let counted = (name, n = 4) => fr(Array.from({ length: n }, (v, i) => `${name}-${i + 1}.m4s`), same(n))
        let listed = (name, n = 4) => fr(Array.from({ length: n }, (v, i) => `${name}-${i + 1}.m4s`), [...same(n - 1), 1])
        let two = () => [...counted('a'), ...counted('b')] //編號1為初始化, 2-5為媒體; 6為初始化, 7-10為媒體
        let run = (fragments, evs) => feed(lines(track('dl.mp4', fragments.length, evs)), '', () => fragments)

        for (let [title, evs, at, end] of [
            ['the last one of both is 404', [1, 2, 3, 4, [5, 404], 5, 6, 7, 8, [10, 404]], '', ''],
            ['the last two of the first are 404', [1, 2, 3, [4, 404], [5, 404], 4, 5, 6, 7, 8], '', ''],
            ['only the first media fragment of each exists', [1, 2, [3, 404], [4, 404], [5, 404], 3, 4, [8, 404], [9, 404], [10, 404]], '', ''],
            ['one in the middle of the first is missing', [1, 2, [3, 404], 3, 4, 5, 6, 7, 8, 9], '(frag 3/10)', ['period 1', 'missing 3 (HTTP 404)']],
            ['the one before the last of the first is missing', [1, 2, 3, [4, 404], 4, 5, 6, 7, 8, 9], '(frag 4/10)', ['period 1', 'missing 4 (HTTP 404)']],
            ['one in the middle and the last one of the first are missing', [1, 2, [3, 404], 3, [5, 404], 4, 5, 6, 7, 8], '(frag 3/10)', ['period 1', 'missing 3 (HTTP 404), 5 (HTTP 404)']],
            ['the first media fragment of the first is missing', [1, [2, 404], 2, 3, 4, 5, 6, 7, 8, 9], 'Skipping fragment 2 ', ['period 1', 'missing 2 (HTTP 404)']],
            ['no media fragment of the first exists', [1, [2, 404], [3, 404], [4, 404], [5, 404], 2, 3, 4, 5, 6], 'Skipping fragment 2 ', ['period 1', 'missing 2-5 (HTTP 404)']],
            ['the last one of the first is 403', [1, 2, 3, 4, [5, 403], 5, 6, 7, 8, 9], 'Skipping fragment 5 ', ['period 1', 'missing 5 (HTTP 403)']],
            ['the last two of the first are 404 and 410', [1, 2, 3, [4, 404], [5, 410], 4, 5, 6, 7, 8], 'Skipping fragment 5 ', ['period 1', 'missing 4 (HTTP 404), 5 (HTTP 410)']],
            ['the initialization fragment of the second is missing', [1, 2, 3, 4, 5, [6, 404], 6, 7, 8, 9], 'Skipping fragment 6 ', ['period 2', 'missing 6 (HTTP 404)']],
            ['the first media fragment of the second is missing', [1, 2, 3, 4, 5, 6, [7, 404], 7, 8, 9], 'Skipping fragment 7 ', ['period 2', 'missing 7 (HTTP 404)']],
            ['the last of the first and the first of the second are missing in a row', [1, 2, 3, 4, [5, 404], 5, [7, 404], 6, 7, 8], 'Skipping fragment 7 ', ['period 2', 'missing 7 (HTTP 404)']],
            ['nothing of the second exists', [1, 2, 3, 4, 5, [6, 404], [7, 404], [8, 404], [9, 404], [10, 404]], 'Skipping fragment 6 ', ['period 2', 'missing 6-10 (HTTP 404)']],
            ['one in the middle of the second is missing', [1, 2, 3, 4, [5, 404], 5, 6, [8, 404], 7, 8], '(frag 7/10)', ['period 2', 'missing 8 (HTTP 404)']],
            ['the last one of the second is 403', [1, 2, 3, 4, [5, 404], 5, 6, 7, 8, [10, 403]], 'Skipping fragment 10 ', ['period 2', 'missing 10 (HTTP 403)']],
            ['the output ends before the last one of the first is known', [1, 2, 3, [4, 404]], '', ['period 1', 'missing 4 (HTTP 404)']],
            ['the output ends before the last one of the second is known', [1, 2, 3, 4, 5, 6, 7, 8, [9, 404]], '', ['period 2', 'missing 9 (HTTP 404)']],
        ]) {
            it(`should take it as ${end === '' ? 'complete' : 'not complete'} when ${title}`, function() {
                let r = run(two(), evs)
                assert.equal(r.at.includes(at) && (at !== '' || r.at === ''), true, r.at)
                assert.equal(r.end, end === '' ? '' : `track 1 ${end[0]}: ${COUNTED}, ${end[1]} of 10`)
            })
        }

        it(`should tell each period that is not complete in its own line, and only those`, function() {
            let r = run([...two(), ...counted('c')], [1, 2, [3, 404], 3, 4, 5, 6, 7, 8, [10, 404], 9, 10, 11, 12, [15, 403]])
            assert.equal(r.early, `track 1 period 1: ${COUNTED}, missing 3 (HTTP 404) of 15`)
            assert.equal(r.end, `track 1 period 1: ${COUNTED}, missing 3 (HTTP 404) of 15\ntrack 1 period 3: ${COUNTED}, missing 15 (HTTP 403) of 15`)
        })

        it(`should take it as complete when only the period in the middle of three ends early`, function() {
            let three = [...two(), ...counted('c')]
            assert.deepEqual(run(three, [1, 2, 3, 4, 5, 6, 7, 8, [9, 404], [10, 404], 9, 10, 11, 12, 13]), { at: '', early: '', end: '' })
            assert.equal(run(three, [1, 2, 3, 4, 5, 6, 7, 8, [9, 404], 9, 10, 11, 12, 13, 14]).end, `track 1 period 2: ${COUNTED}, missing 9 (HTTP 404) of 15`)
        })

        it(`should know how each period lists its fragments by itself`, function() {
            let end1 = [1, 2, 3, 4, [5, 404], 5, 6, 7, 8, 9]
            let end2 = [1, 2, 3, 4, 5, 6, 7, 8, 9, [10, 404]]
            for (let [title, fragments, r1, r2] of [
                ['both listed', [...listed('a'), ...listed('b')], true, true],
                ['counted, then listed', [...counted('a'), ...listed('b')], false, true],
                ['listed, then counted', [...listed('a'), ...counted('b')], true, false],
                ['counted, then a list without lengths', [...counted('a'), ...fr(['x', 'y', 'z', 'w'], [])], false, true],
                ['a list without lengths, then counted', [...fr(['x', 'y', 'z', 'w'], []), ...counted('b')], true, false],
            ]) {
                assert.equal(run(fragments, end1).end !== '', r1, `${title}: the last one of the first`)
                assert.equal(run(fragments, end2).end !== '', r2, `${title}: the last one of the second`)
            }
            assert.equal(run([...counted('a'), ...listed('b')], end2).end, `track 1 period 2: ${LISTED}, missing 10 (HTTP 404) of 10`)
            assert.equal(run([...listed('a'), ...counted('b')], end1).end, `track 1 period 1: ${LISTED}, missing 5 (HTTP 404) of 10`)
        })

        it(`should take the whole track as one period when no initialization fragment tells where the next one begins`, function() {
            let one = fr(['a-1.m4s', 'a-2.m4s', 'a-3.m4s', 'a-4.m4s'], same(4), 0)
            assert.equal(run([...one, ...one], [1, 2, 3, [4, 404], 4, 5, 6, 7]).end, `track 1: ${LISTED}, missing 4 (HTTP 404) of 8`) //接續處之編號不連續, 故為清單所列
            let next = fr(['a-5.m4s', 'a-6.m4s', 'a-7.m4s', 'a-8.m4s'], same(4), 0)
            assert.equal(run([...one, ...next], [1, 2, 3, [4, 404], 4, 5, 6, 7]).end, `track 1: ${COUNTED}, missing 4 (HTTP 404) of 8`)
            assert.equal(run([...one, ...next], [1, 2, 3, 4, 5, 6, [7, 404], [8, 404]]).end, '')
        })

        it(`should judge the periods of each track by themselves`, function() {
            let text = lines(track('dl.f0.mp4', 10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), track('dl.f1.m4a', 10, [1, 2, 3, 4, [5, 404], 5, 6, 7, 8, [10, 404]]))
            assert.deepEqual(feed(text, '', two), { at: '', early: '', end: '' })
            text = lines(track('dl.f0.mp4', 10, [1, 2, 3, 4, [5, 404], 5, 6, 7, 8, 9]), track('dl.f1.m4a', 10, [1, 2, 3, 4, 5, 6, [7, 404], 7, 8, 9]))
            assert.equal(feed(text, '', two).end, `track 2 period 2: ${COUNTED}, missing 7 (HTTP 404) of 10`)
        })

    })

    describe(`output of ffmpeg`, function() {

        let open = (id, n) => `[hls @ ${id}] Opening 'https://media.example/v${n}.ts' for reading`
        let skip = (id, n) => `[hls @ ${id}] Segment ${n} of playlist 0 failed too many times, skipping`
        let http = (v) => `[https @ 00000000000000ff] ${v}`

        it(`should tell the status of the file opened last, and none when it has no status`, function() {
            assert.equal(feed('', lines(open('a1', 0), http('HTTP error 404 Not Found'), open('a1', 1), skip('a1', 1))).end, `track 1: ${LISTED}, missing 1 (no HTTP status)`)
            assert.equal(feed('', lines(open('a1', 1), http('HTTP error 503 Service Unavailable'), skip('a1', 1))).end, `track 1: ${LISTED}, missing 1 (HTTP 503)`)
        })

        it(`should find the message after a progress text on the same line`, function() {
            let r = feed('', lines(open('a1', 1), `size=       7KiB time=00:00:01.80 bitrate=  32.8kbits/s speed= 842x    ${skip('a1', 1)}`))
            assert.equal(r.at !== '', true)
        })

        it(`should not take a file that can not be opened but is not a fragment as missing`, function() {
            assert.equal(feed('', lines(open('a1', 0), http('HTTP error 404 Not Found'), '[hls @ a1] Unable to open key file https://media.example/key', open('a1', 0))).end, '')
        })

        it(`should ignore these messages before ffmpeg opens a playlist`, function() {
            assert.equal(feed('', lines(skip('a1', 1), http('Stream ends prematurely at 10, should be 20'))).end, '')
        })

        it(`should take the track printed by yt-dlp as the one of ffmpeg, also after a track that yt-dlp downloads itself`, function() {
            let out = lines(track('dl.f0.mp4', 4, [1, 2, 3, 4], 'hlsnative'), '[download] Destination: dl.f1.mp4')
            assert.equal(feed(out, lines(open('b2', 0), skip('b2', 0))).end, `track 2: ${LISTED}, missing 0 (no HTTP status)`)
        })

        it(`should tell the two tracks apart when one ffmpeg downloads both and yt-dlp prints only one file`, function() {
            let out = '[download] Destination: dl.mp4'
            let r = feed(out, lines(open('a1', 0), open('b2', 0), http('Stream ends prematurely at 10, should be 20'), open('a1', 1), skip('a1', 1)))
            assert.equal(r.at, http('Stream ends prematurely at 10, should be 20'))
            assert.equal(r.end, `track 1: ${LISTED}, missing 1 (no HTTP status)\ntrack 2: ${LISTED}, one ends before its declared length`)
        })

        it(`should tell a track that is both missing one and cut short`, function() {
            assert.equal(feed('', lines(open('a1', 0), skip('a1', 0), open('a1', 1), http('Stream ends prematurely at 10, should be 20'))).end, `track 1: ${LISTED}, missing 0 (no HTTP status), one ends before its declared length`)
        })

    })

})
