import get from 'lodash-es/get.js'
import map from 'lodash-es/map.js'
import uniq from 'lodash-es/uniq.js'
import filter from 'lodash-es/filter.js'
import takeRight from 'lodash-es/takeRight.js'
import sep from 'wsemi/src/sep.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isnum from 'wsemi/src/isnum.mjs'
import cint from 'wsemi/src/cint.mjs'
import getDiagSecrets from 'wsemi/src/getDiagSecrets.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'


//URL_DLP, yt-dlp之說明頁與回報頁
const URL_DLP = 'https://github.com/yt-dlp/yt-dlp/'


//rules, 依yt-dlp之ERROR內容分類, 由具體至泛化排列, 先命中者為準, 各樣式皆取自實測之yt-dlp輸出
let rules = [
    {
        code: 'unsupportedUrl',
        re: /Unsupported URL/,
        hint: 'url is not a video page or stream that yt-dlp can recognize (e.g. a web player page), pass the actual video or stream (m3u8/mp4) url instead',
    },
    {
        code: 'unavailable',
        re: /This video is unavailable/,
        hint: 'video does not exist, has been removed, or is not accessible',
    },
    {
        code: 'botCheck',
        re: /Sign in to confirm you['\u2019]re not a bot/, //yt-dlp之原文為U+2019, 亦收直式引號
        hint: 'source asks for a sign-in to confirm that the request is not from a bot, usually after too many requests from this network, retry later or from another network',
    },
    {
        code: 'remuxFailed',
        re: /ERROR: Postprocessing: /, //下載完成後由ffmpeg換容器、合併、修正之失敗, 其後為ffmpeg之末列而無固定文字
        hint: 'the downloaded media can not be put into an mp4 container (only the container is changed, the media is not re-encoded)',
    },
    {
        code: 'sslFailed',
        re: /CERTIFICATE_VERIFY_FAILED/,
        hint: 'ssl certificate verification failed, if the certificate comes from a network-level block page (e.g. DNS filtering) the domain is blocked, otherwise the source host has an invalid certificate',
    },
    {
        code: 'dnsFailed',
        re: /Failed to resolve/,
        hint: 'domain name can not be resolved, check the url and network, or the domain may be invalid or blocked',
    },
    {
        code: 'connectFailed',
        re: /Failed to establish a new connection/,
        hint: 'can not connect to the source host, check the network or retry later',
    },
    {
        code: 'http403',
        re: /HTTP Error 403/,
        hint: 'source refused access (403), it may require referer, cookie or token, or the url has expired',
    },
    {
        code: 'http404',
        re: /HTTP Error 404/,
        hint: 'source not found (404), check whether the url is correct or has expired',
    },
    {
        code: 'httpError',
        re: /HTTP Error \d+/,
        hint: 'source responded with an http error',
    },
]


//rePunct, 網址結尾之標點, 屬網址之後之文字而非查詢(例如'(https://…?sig=…), retry'之'),'); 至多3字元, 少於須遮蔽之查詢值(4字元以上), 故查詢值全為標點者亦不會出現
const rePunct = /[)\]},.;:!]{0,3}$/


//maskUrl, 遮蔽yt-dlp原文所帶之網址: 查詢值、密碼常為權杖或簽章, 而錯誤訊息多會寫入記錄或顯示於畫面(規則R13)
//文字內之http(s)網址一律去除查詢與片段(?或#起, 至空白、引號或角括號止, 含由播放清單、轉址而得者), 保留來源、路徑與其後緊接之標點; yt-dlp自己之說明頁不含權杖, 原樣保留
//url之查詢值與密碼單獨出現者(例如[youtube]之後之影片id)以***取代
function maskUrl(s, url) {
    s = s.replace(/https?:\/\/[^\s"'<>]+/gi, (u) => {
        let i = u.search(/[?#]/)
        return i < 0 || u.startsWith(URL_DLP) ? u : u.slice(0, i) + rePunct.exec(u)[0]
    })
    return maskDiagText(s, getUrlSecrets(url))
}


//getUrlSecrets, url之查詢值(4字元以上)、密碼、帳號與密碼相連者及其各種編碼形式; 單獨之帳號不列(wsemi之設計: 帳號多為常見詞, 取代會使訊息無法閱讀)
//getDiagSecrets把沒有帳密之網址之主機與整串皆列為秘密, 照給則訊息看不出是哪個主機, 故查詢參數改接於固定之短主機後才給; 有帳密者另給原網址(其主機不列)
function getUrlSecrets(url) {
    let i = url.indexOf('?')
    let urls = [
        ...(i >= 0 ? [`https://x/${url.slice(i)}`] : []),
        ...(/^[^/?#]*\/\/[^/?#]*@/.test(url) ? [url] : []),
    ]
    return getDiagSecrets({ urls }, { queryValues: 'all' }).reject
}


//HINT_MISSING, 來源缺片段(見watchFragments)之說明: yt-dlp與ffmpeg遇此不報錯, 故無ERROR可分類, 由opt.missing給予
const HINT_MISSING = 'some fragments of the media can not be obtained from the source, so the file would be incomplete and is not stored, retry later, or set opt.skipMissingFragments to true to store the remaining ones'


/**
 * 由yt-dlp之stderr提取錯誤並分類，組成調用方易讀之錯誤訊息
 *
 * 回傳字串首行固定為`[代碼] 說明與處置`，供調用方判斷錯誤類型，次行起依序為下載進度(有fragment資訊時)、yt-dlp之ERROR原文、WARNING原文(去重後最多3行)
 *
 * 原文所帶網址之查詢參數、#片段與帳密皆已遮蔽，見opt.url
 *
 * 代碼可為unsupportedUrl、unavailable、botCheck、remuxFailed、sslFailed、dnsFailed、connectFailed、http403、http404、httpError，有ERROR但不屬前述者為dlpFailed，無任何ERROR者為execFailed；給了opt.missing者一律為fragmentMissing，次行起為下載進度與opt.missing，不取stderr
 *
 * @param {String} stderr 輸入yt-dlp之stderr字串，其ERROR與WARNING皆輸出於此
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.url=''] 輸入本次下載之網址字串，其查詢值(4字元以上)、密碼(4字元以上)、以冒號相連之帳號與密碼於訊息內單獨出現者以***取代，單獨出現之帳號不取代；未給者只去除訊息內各網址之查詢參數與#片段並遮蔽網址內之帳密，預設''
 * @param {String} [opt.raw=''] 輸入execProcess之reject字串，供stderr無ERROR時備援，預設''
 * @param {Integer} [opt.nnf=0] 輸入失敗前已下載fragment數，影音分軌者為各軌之和，預設0
 * @param {Integer} [opt.naf=0] 輸入全部須下載fragment數，影音分軌者為已開始下載之各軌之和，0代表尚未進入fragment下載階段，預設0
 * @param {String} [opt.missing=''] 輸入來源缺片段之說明字串(見watchFragments之getMissing)，空字串代表無缺片段，預設''
 * @returns {String} 回傳錯誤訊息字串
 * @example
 * import parseDlpError from './src/parseDlpError.mjs'
 *
 * let stderr = 'ERROR: unable to download video data: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self signed certificate (_ssl.c:1007)\n'
 * console.log(parseDlpError(stderr, { nnf: 24, naf: 406 }))
 * // [sslFailed] ssl certificate verification failed, if the certificate comes from a network-level block page (e.g. DNS filtering) the domain is blocked, otherwise the source host has an invalid certificate
 * // progress: 24/406 fragments downloaded before failure
 * // ERROR: unable to download video data: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self signed certificate (_ssl.c:1007)
 *
 */
function parseDlpError(stderr, opt = {}) {

    //url
    let url = get(opt, 'url', '')
    if (!isestr(url)) {
        url = ''
    }

    //raw
    let raw = get(opt, 'raw', '')
    if (!isestr(raw)) {
        raw = ''
    }

    //nnf
    let nnf = get(opt, 'nnf', 0)
    nnf = isnum(nnf) ? cint(nnf) : 0

    //naf
    let naf = get(opt, 'naf', 0)
    naf = isnum(naf) ? cint(naf) : 0

    //missing
    let missing = get(opt, 'missing', '')
    if (!isestr(missing)) {
        missing = ''
    }

    //ls, stderr逐列
    let ls = isestr(stderr) ? sep(stderr, '\n') : []
    ls = map(ls, (l) => {
        return l.trim()
    })

    //errors, 去重
    let errors = uniq(filter(ls, (l) => {
        return l.indexOf('ERROR:') === 0
    }))

    //warnings, 去重後取最後3行, 避免重試類警告大量重複淹沒錯誤
    let warnings = takeRight(uniq(filter(ls, (l) => {
        return l.indexOf('WARNING:') === 0
    })), 3)

    //code, hint
    let code = ''
    let hint = ''
    if (missing !== '') {
        code = 'fragmentMissing'
        hint = HINT_MISSING
    }
    else if (errors.length === 0) {

        //無ERROR, 例如逾時、子程序異常退出或無法啟動
        code = 'execFailed'
        hint = 'yt-dlp exited abnormally without error message'

    }
    else {

        //依rules分類
        let s = errors.join('\n')
        for (let r of rules) {
            if (r.re.test(s)) {
                code = r.code
                hint = r.hint
                break
            }
        }

        //未命中任何rules
        if (code === '') {
            code = 'dlpFailed'
            hint = 'yt-dlp failed, see the error message below'
        }

    }

    //ms
    let ms = [`[${code}] ${hint}`]

    //progress, 已進入fragment下載階段時, 標示失敗前已下載數量, 供判斷是整體無法下載或中途某片段失敗
    if (naf > 0) {
        ms.push(`progress: ${nnf}/${naf} fragments downloaded before failure`)
    }

    //missing, 為固定詞彙與數字, 不須遮蔽; yt-dlp之原文與缺片段無關, 不附
    if (missing !== '') {
        return [...ms, missing].join('\n')
    }

    //origs, yt-dlp之原文: errors, warnings
    let origs = [...errors, ...warnings]

    //raw, 無ERROR時以execProcess之reject字串首行(離開碼或逾時)與末3行非空列備援
    if (errors.length === 0 && raw !== '') {
        let rs = filter(map(sep(raw, '\n'), (l) => {
            return l.trim()
        }), (l) => {
            return l !== ''
        })
        let rsTail = takeRight(rs.slice(1), 3)
        origs = [...origs, ...rs.slice(0, 1), ...rsTail]
    }

    //maskUrl, 只遮原文, 首行與進度為本套件之固定詞彙; 分類已於遮蔽前完成
    return [...ms, ...origs.map((l) => maskUrl(l, url))].join('\n')
}


export default parseDlpError
