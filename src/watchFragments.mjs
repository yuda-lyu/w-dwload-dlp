import get from 'lodash-es/get.js'
import each from 'lodash-es/each.js'
import some from 'lodash-es/some.js'
import isArray from 'lodash-es/isArray.js'
import isfun from 'wsemi/src/isfun.mjs'
import isnum from 'wsemi/src/isnum.mjs'


//yt-dlp之stdout(2026.12.12實跑所得):
// [hlsnative] Total fragments: 4                                                              每軌開始, DASH者為[dashsegments]
// [download] Destination: dl.f0.mp4                                                           其後為該軌之輸出檔名
// [download] Got error: HTTP Error 404: Not Found. Retrying fragment 2 (1/10)...              片段回4xx, 以片段為單位重試; 編號自1起
// [download] Got error: HTTP Error 500: Internal Server Error. Retrying (1/10)...             片段回5xx或內容短少, 不帶片段編號; 用盡後yt-dlp以離開碼1結束
// [download] fragment not found; Skipping fragment 2 ...                                      重試用盡而略過, 離開碼仍為0
// [download]  34.4% of ~  13.59KiB at   10.58KiB/s ETA Unknown (frag 1/4)                     進度, 收到片段內容才會印出; 分子為已完成之片段數(略過者不計), 不是片段編號: 略過第2段後收第3段時仍為(frag 1/4)
let reTotal = /^\[(\w+)\] Total fragments: (\d*)/
let reDest = /^\[download\] Destination: (.+)$/
let reRetry = /^\[download\] Got error: (?:HTTP Error (\d+).* Retrying fragment (\d+) \()?/
let reSkip = /^\[download\] (?:.*; )?Skipping fragment (\d+) /
let reProg = /^\[download\] .*\(frag \d/

//由yt-dlp改以ffmpeg下載之HLS(加密方式等為yt-dlp不自行處理者), ffmpeg之stderr(內附版實跑所得; 字樣由test/dw_fragment.test.mjs以真程式釘住):
// [hls @ 000001f0a1b2c3d4] Opening 'http://…/v1.ts' for reading
// [http @ 000001f0a1b2c3e5] HTTP error 404 Not Found
// [hls @ 000001f0a1b2c3d4] Segment 1 of playlist 0 failed too many times, skipping            略過, 離開碼仍為0; 編號為媒體序號(EXT-X-MEDIA-SEQUENCE, 未給者自0起)
// [http @ 000001f0a1b2c3e5] Stream ends prematurely at 1598, should be 3196                   片段只收到一部分, 離開碼仍為0
//ffmpeg之進度列以\r結尾, 其後之列可能接在同一列, 故各樣式不限定於列首
let reFfOpen = /\[hls @ (\w+)\] Opening '/
let reFfStatus = /\[https? @ \w+\] HTTP error (\d+)/
let reFfSkip = /\[hls @ (\w+)\] Segment (\d+) of playlist \d+ failed too many times, skipping/
let reFfCut = /\[https? @ \w+\] Stream ends prematurely at \d+, should be \d+/

//FD_DASH, yt-dlp下載DASH分段者之名稱; 其清單可能只給編號規則與片長而由yt-dlp推算片段數, 其餘下載方式(HLS等)之片段皆為清單所列
const FD_DASH = 'dashsegments'


//isNextNumber, 網址a、b是否可能為同一編號規則之相鄰兩號: 去除共同開頭後, 兩者開頭之數字於去除相同之結尾數字(編號後緊接之固定數字)後相差1
function isNextNumber(a, b) {
    let i = 0
    while (i < a.length && a[i] === b[i]) {
        i += 1
    }
    let [x, y] = [a, b].map((s) => /^\d*/.exec(s.slice(i))[0])
    while (x !== '' && y !== '') {
        if (BigInt(y) - BigInt(x) === 1n) {
            return true
        }
        if (x.slice(-1) !== y.slice(-1)) {
            return false
        }
        x = x.slice(0, -1)
        y = y.slice(0, -1)
    }
    return false
}


//getPeriods, 由yt-dlp資訊內之片段陣列取得DASH一軌之各Period, 每項為{ from, to: 首末片段編號(自1起, 含初始化片段), nInit: 其開頭之初始化片段數, listed: 各片段是否確定為清單所列 }
//yt-dlp把各Period之片段依序串成一軌, 且不保留清單之寫法, 只能由結果反推(2026.12.12之InfoExtractor._parse_mpd_periods、_merge_mpd_periods):
// 初始化片段沒有duration, 每個Period之開頭各有1個, 故其出現於媒體片段之後者即下一個Period之起點; 清單未給初始化片段者看不出界線, 與前一個Period視為同一個
// 只給編號規則($Number$與duration)者, 每段之duration皆為同一值, 網址只差編號且逐段加1, 段數為該Period之片長除以duration後進位
// SegmentTimeline、SegmentList者, 各段之duration照清單所載, 網址可為起始時刻($Time$)或任意檔名
//各Period之寫法可不同, 故分別判定: 不符編號規則之任一項即確定為清單所列; 每段等長且以連號命名之SegmentTimeline、SegmentList與編號規則之結果完全相同而分不出, 視為推算
function getPeriods(fragments) {
    let ps = []
    let prev = null //同一個Period之前一個媒體片段
    each(isArray(fragments) ? fragments : [], (v, k) => {
        let duration = get(v, 'duration')
        let isInit = !isnum(duration)
        if (k === 0 || (isInit && prev !== null)) {
            ps.push({ from: k + 1, to: 0, nInit: 0, listed: true }) //尚無媒體片段者視為所列: 各段皆無duration者為網站直接給定之片段(例如依檔案大小分段)
            prev = null
        }
        let p = ps[ps.length - 1]
        p.to = k + 1
        if (isInit) {
            p.nInit += 1
            return
        }
        let url = String(get(v, 'url') || get(v, 'path'))
        p.listed = prev !== null && (p.listed || prev.duration !== duration || !isNextNumber(prev.url, url))
        prev = { duration, url }
    })
    return ps
}


//strRanges, 把片段編號(遞增)與其HTTP狀態組成文字, 連續且狀態相同者合併, 例如'2-4 (HTTP 404), 7 (HTTP 403)'
function strRanges(missing) {
    let gs = []
    each(missing, ({ i, status }) => {
        let g = gs[gs.length - 1]
        if (g && g.status === status && g.to === i - 1) {
            g.to = i
            return
        }
        gs.push({ from: i, to: i, status })
    })
    return gs.map((g) => `${g.from === g.to ? g.from : `${g.from}-${g.to}`} (${g.status > 0 ? `HTTP ${g.status}` : 'no HTTP status'})`).join(', ')
}


/**
 * 由yt-dlp與其所起之ffmpeg的輸出，判定來源是否缺片段；兩者遇片段取不到時皆略過並以離開碼0結束，故不能由離開碼得知
 *
 * 片段為清單所列者(HLS之播放清單，DASH之SegmentTimeline、SegmentList)，缺任一段即為不完整；
 * DASH之清單只給編號規則與片長者，片段數由yt-dlp以各Period之片長推算，而各軌之實際長度常不相同，故某一軌於其Period之最末連續數段回404者為該軌於該Period到此為止，不算缺段；中間缺段、末段為404以外之狀態、第1個媒體片段即缺者為不完整。有多個Period者逐一判定，其界線由初始化片段得知，清單未給初始化片段者整軌視為一個Period
 *
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {Function} [opt.getFragments] 輸入取得片段清單之函數，傳入該軌之輸出檔名，回傳yt-dlp資訊內該軌之片段陣列(每項可含url或path、duration)，供判定DASH之片段為清單所列或推算；只於該軌有片段被略過時呼叫，每軌至多1次；未給或取不到者視為推算且只有一個Period
 * @returns {Object} 回傳物件，putOut(列)、putErr(列)各收yt-dlp之stdout、stderr之1列，回傳是否已可確定不完整之布林值；getMissing(ended)回傳各不完整之軌的說明字串(每軌1行，有多個Period者為每個不完整之Period各1行，只含固定詞彙與數字)，皆完整者為空字串，ended為下載是否已結束之布林值，未結束者不判定仍可能為該軌結尾之片段
 * @example
 * import watchFragments from './src/watchFragments.mjs'
 *
 * let w = watchFragments()
 * w.putOut('[hlsnative] Total fragments: 4')
 * w.putOut('[download] Destination: dl.mp4')
 * w.putOut('[download] Got error: HTTP Error 404: Not Found. Retrying fragment 2 (10/10)...')
 * console.log(w.putOut('[download] fragment not found; Skipping fragment 2 ...'))
 * // true
 * console.log(w.getMissing())
 * // track 1: fragments are listed by the source, missing 2 (HTTP 404) of 4
 *
 */
function watchFragments(opt = {}) {

    //getFragments
    let getFragments = get(opt, 'getFragments')
    if (!isfun(getFragments)) {
        getFragments = () => null
    }

    //tracks, 各軌依出現先後, 每項為{ fn: 輸出檔名, ff: ffmpeg之hls識別碼, fd: yt-dlp逐片段下載之方式(非逐片段者為空字串), n: 片段總數(0為未知), missing: 缺少之片段(編號遞增)[{ i: 編號, status: HTTP狀態, 0為不明, more: 略過後是否又收到片段 }], cut: 是否有片段只收到一部分, periods: 見getPeriods }
    let tracks = []
    let cur = null //yt-dlp下載中之軌
    let next = { fd: '', n: 0 } //已印出總片段數而尚未印出輸出檔名者
    let retry = { i: 0, status: 0 } //最近一次以片段為單位之重試
    let curFf = null //ffmpeg最近開啟檔案之軌
    let statusFf = 0 //ffmpeg最近開啟之檔案所得之HTTP錯誤狀態
    let isFailing = false //是否有片段以HTTP 4xx以外之原因被略過, 此時yt-dlp將以離開碼1結束並印出ERROR, 不提早終止而留待其分類

    let addTrack = (t) => {
        let r = { fn: '', ff: '', fd: '', n: 0, missing: [], cut: false, periods: null, ...t }
        tracks.push(r)
        return r
    }

    //toTrackFf, 取得ffmpeg之hls識別碼所屬之軌: yt-dlp印出各軌之輸出檔名後才起該軌之ffmpeg, 故首次出現者為剛印出輸出檔名之軌; 各軌之協定皆為m3u8(例如直播)者只起1個ffmpeg、只印1個輸出檔名, 其第2個識別碼另立1軌
    let toTrackFf = (ff) => {
        let r = tracks.find((v) => v.ff === ff)
        if (!r && cur !== null && cur.fd === '' && cur.ff === '') {
            r = cur
            r.ff = ff
        }
        return r || addTrack({ ff })
    }

    //periodsOf, 該軌之各Period, 最後一個至yt-dlp所印之片段總數(未知者為0)止; 非DASH者不分Period, 其編號由ffmpeg給予者自0起
    let periodsOf = (t) => {
        if (t.periods === null) {
            let ps = t.fd === FD_DASH ? getPeriods(getFragments(t.fn)) : [{ from: 0, to: 0, nInit: 0, listed: true }]
            t.periods = ps.length > 0 ? ps : [{ from: 1, to: 0, nInit: 1, listed: false }]
            t.periods[t.periods.length - 1].to = t.n
        }
        return t.periods
    }

    //isBroken, 一軌於某Period內所缺之片段ms(編號遞增)是否確定為不完整
    let isBroken = (p, ms, ended) => {
        if (ms.length === 0) {
            return false
        }
        if (p.listed || some(ms, (v) => v.status !== 404)) {
            return true
        }
        if (some(ms, (v) => v.more && v.i !== p.to)) { //片段依序下載, 略過後所收到者為其次一段: 略過者為該Period之最末段時, 次一段屬下一個Period
            return true
        }
        if (ms[0].i <= p.from + p.nInit) { //初始化片段或第1個媒體片段即缺, 無論其後如何皆不完整
            return true
        }
        return ended && ms[0].i + ms.length - 1 !== p.to //結束時所缺者須恰為最末連續數段
    }

    //getBrokens, 各軌確定不完整之Period, 每項為{ k: 第幾軌, t: 該軌, period: 第幾個Period之文字(只有一個者為空字串), listed: 片段是否為清單所列, ms: 所缺之片段 }; 無缺之軌不取其片段清單
    let getBrokens = (ended) => {
        let rs = []
        each(tracks, (t, k) => {
            if (t.missing.length === 0 && !t.cut) {
                return
            }
            let ps = periodsOf(t)
            each(ps, (p, j) => {
                let ms = t.missing.filter((v) => v.i >= p.from && (j === ps.length - 1 || v.i <= p.to))
                if (t.cut || isBroken(p, ms, ended)) { //只收到一部分者只見於ffmpeg, 不分Period
                    rs.push({ k: k + 1, t, period: ps.length > 1 ? ` period ${j + 1}` : '', listed: p.listed, ms })
                }
            })
        })
        return rs
    }

    let isStop = () => {
        return !isFailing && getBrokens(false).length > 0
    }

    let putOut = (line) => {
        let m = reTotal.exec(line)
        if (m !== null) {
            next = { fd: m[1], n: Number(m[2]) }
            return false
        }
        m = reDest.exec(line)
        if (m !== null) {
            cur = tracks.find((v) => v.fn === m[1]) || addTrack({ fn: m[1], ...next }) //同一檔重來時再印一次輸出檔名
            next = { fd: '', n: 0 }
            retry = { i: 0, status: 0 }
            return false
        }
        m = reRetry.exec(line)
        if (m !== null) {
            retry = { i: Number(m[2] || 0), status: Number(m[1] || 0) } //非以片段為單位之重試不帶編號, 其後之略過不可沿用之前之狀態
            return false
        }
        if (cur === null) {
            return false
        }
        m = reSkip.exec(line)
        if (m !== null) {
            let i = Number(m[1])
            let status = retry.i === i ? retry.status : 0
            isFailing = isFailing || status === 0
            cur.missing.push({ i, status, more: false })
            return isStop()
        }
        if (cur.missing.length > 0 && reProg.test(line)) {
            cur.missing[cur.missing.length - 1].more = true
            return isStop()
        }
        return false
    }

    let putErr = (line) => {
        let m = reFfOpen.exec(line)
        if (m !== null) {
            curFf = toTrackFf(m[1])
            statusFf = 0
            return false
        }
        if (curFf === null) {
            return false
        }
        m = reFfStatus.exec(line)
        if (m !== null) {
            statusFf = Number(m[1])
            return false
        }
        m = reFfSkip.exec(line)
        if (m !== null) {
            toTrackFf(m[1]).missing.push({ i: Number(m[2]), status: statusFf, more: false })
            return isStop()
        }
        if (reFfCut.test(line)) {
            curFf.cut = true
            return isStop()
        }
        return false
    }

    let getMissing = (ended = false) => {
        return getBrokens(ended).map(({ k, t, period, listed, ms }) => {
            let s = `track ${k}${period}: fragments are ${listed ? 'listed by the source' : 'counted from the duration'}`
            if (ms.length > 0) {
                s += `, missing ${strRanges(ms)}${t.n > 0 ? ` of ${t.n}` : ''}`
            }
            if (t.cut) {
                s += ', one ends before its declared length'
            }
            return s
        }).join('\n')
    }

    return { putOut, putErr, getMissing }
}


export default watchFragments
