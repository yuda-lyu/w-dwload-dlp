import assert from 'assert'
import parseDlpError from '../src/parseDlpError.mjs'


//樣本, 皆為yt-dlp 2026.08.19之stderr原文, 由實際執行各失敗情境取得
let S = {
    unsupported: 'WARNING: [generic] Falling back on generic information extractor\nERROR: Unsupported URL: https://example.com/\n',
    unavailable: 'WARNING: [youtube] No supported JavaScript runtime could be found. Only deno is enabled by default; to use another runtime add  --js-runtimes RUNTIME[:PATH]  to your command/config. YouTube extraction without a JS runtime has been deprecated, and some formats may be missing. See  https://github.com/yt-dlp/yt-dlp/wiki/EJS  for details on installing one\nERROR: [youtube] aaaaaaaaaaa: This video is unavailable\n',
    sslExtract: 'ERROR: [generic] self-signed.badssl: Unable to download webpage: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self signed certificate (_ssl.c:1007) (caused by CertificateVerifyError(\'[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self signed certificate (_ssl.c:1007)\')); please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U\n',
    sslFragment: 'ERROR: unable to download video data: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self signed certificate (_ssl.c:1007)\n',
    dns: 'ERROR: [generic] a: Unable to download webpage: HTTPSConnection(host=\'this-domain-does-not-exist-xyz123abc.com\', port=443): Failed to resolve \'this-domain-does-not-exist-xyz123abc.com\' ([Errno 11001] getaddrinfo failed) (caused by TransportError("HTTPSConnection(host=\'this-domain-does-not-exist-xyz123abc.com\', port=443): Failed to resolve \'this-domain-does-not-exist-xyz123abc.com\' ([Errno 11001] getaddrinfo failed)"))\n',
    refused: 'ERROR: [generic] a: Unable to download webpage: HTTPSConnection(host=\'127.0.0.1\', port=9): Failed to establish a new connection: [WinError 10061] 無法連線，因為目標電腦拒絕連線。 (caused by TransportError("HTTPSConnection(host=\'127.0.0.1\', port=9): Failed to establish a new connection: [WinError 10061] 無法連線，因為目標電腦拒絕連線。"))\n',
    http403: 'ERROR: [generic] 403: Unable to download webpage: HTTP Error 403: FORBIDDEN (caused by <HTTPError 403: FORBIDDEN>)\n',
    http404: 'ERROR: [generic] x: Unable to download webpage: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)\n',
    http500: 'ERROR: [generic] 500: Unable to download webpage: HTTP Error 500: INTERNAL SERVER ERROR (caused by <HTTPError 500: INTERNAL SERVER ERROR>)\n',
    format: 'ERROR: [generic] playlist: Requested format is not available. Use --list-formats for a list of available formats\n',
}

//W, 實際出現過之WARNING原文
let W = [
    'WARNING: [generic] Falling back on generic information extractor',
    'WARNING: Your yt-dlp version (2026.03.17) is older than 90 days!',
    'WARNING: playlist: Possible MPEG-TS in MP4 container or malformed AAC timestamps. Install ffmpeg to fix this automatically',
    'WARNING: [youtube] No supported JavaScript runtime could be found. Only deno is enabled by default; to use another runtime add  --js-runtimes RUNTIME[:PATH]  to your command/config. YouTube extraction without a JS runtime has been deprecated, and some formats may be missing. See  https://github.com/yt-dlp/yt-dlp/wiki/EJS  for details on installing one',
]


//summary, 拆解錯誤訊息為首行之代碼、首行是否附處置說明、其餘各行
function summary(s) {
    let ls = s.split('\n')
    let m = ls[0].match(/^\[(\w+)\] (.*)$/)
    return {
        code: m ? m[1] : '',
        hasHint: m ? /^\S+ \S+ \S/.test(m[2]) : false, //須為3個詞以上之說明, 單一之undefined不算
        lines: ls.slice(1),
    }
}


describe('parseDlpError', function() {

    //首行[代碼]供調用方判斷錯誤類型, 並附處置說明; 其後保留yt-dlp之ERROR與WARNING原文

    it('unsupportedUrl', function() {
        let r = {
            code: 'unsupportedUrl',
            hasHint: true,
            lines: [
                'ERROR: Unsupported URL: https://example.com/',
                'WARNING: [generic] Falling back on generic information extractor',
            ],
        }
        let rr = summary(parseDlpError(S.unsupported))
        assert.strict.deepEqual(rr, r)
    })

    it('unavailable', function() {
        let r = {
            code: 'unavailable',
            hasHint: true,
            lines: [
                'ERROR: [youtube] aaaaaaaaaaa: This video is unavailable',
                W[3],
            ],
        }
        let rr = summary(parseDlpError(S.unavailable))
        assert.strict.deepEqual(rr, r)
    })

    it('botCheck when the site asks to sign in to confirm not being a bot, with either form of the apostrophe', function() {
        //與429同為外部服務之限制, 獨立分類供調用方判斷是否稍後再試
        for (let q of ['\'', '\u2019']) {
            let line = `ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm you${q}re not a bot. Use --cookies-from-browser or --cookies for the authentication.`
            let rr = summary(parseDlpError(`${line}\n`))
            assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['botCheck', true, [line]])
        }
    })

    it('dlpFailed, not botCheck, when the site asks to sign in for another reason', function() {
        let line = 'ERROR: [youtube] aaaaaaaaaaa: Sign in to confirm your age. This video may be inappropriate for some users.'
        let rr = summary(parseDlpError(`${line}\n`))
        assert.strict.deepEqual([rr.code, rr.lines], ['dlpFailed', [line]])
    })

    it('remuxFailed when the media can not be put into an mp4 container', function() {
        //樣本為yt-dlp 2026.12.12對vp8之webm加--remux-video mp4之stderr原文
        let rr = summary(parseDlpError('ERROR: Postprocessing: Conversion failed!\n'))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['remuxFailed', true, ['ERROR: Postprocessing: Conversion failed!']])
    })

    it('sslFailed when extracting', function() {
        let rr = summary(parseDlpError(S.sslExtract))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['sslFailed', true, [S.sslExtract.trim()]])
    })

    it('sslFailed during fragment download, with progress', function() {
        //失敗於下載中途時, 須標示失敗前已下載之fragment數, 供判斷是中途某片段失敗而非整體無法下載
        let r = {
            code: 'sslFailed',
            hasHint: true,
            lines: [
                'progress: 24/406 fragments downloaded before failure',
                'ERROR: unable to download video data: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self signed certificate (_ssl.c:1007)',
            ],
        }
        let rr = summary(parseDlpError(S.sslFragment, { nnf: 24, naf: 406 }))
        assert.strict.deepEqual(rr, r)
    })

    it('dnsFailed', function() {
        let rr = summary(parseDlpError(S.dns))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['dnsFailed', true, [S.dns.trim()]])
    })

    it('connectFailed, keeps chinese system message', function() {
        let rr = summary(parseDlpError(S.refused))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['connectFailed', true, [S.refused.trim()]])
        assert.strict.equal(rr.lines[0].indexOf('無法連線，因為目標電腦拒絕連線。') >= 0, true)
    })

    it('http403', function() {
        let rr = summary(parseDlpError(S.http403))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['http403', true, [S.http403.trim()]])
    })

    it('http404', function() {
        let rr = summary(parseDlpError(S.http404))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['http404', true, [S.http404.trim()]])
    })

    it('httpError for other status', function() {
        let rr = summary(parseDlpError(S.http500))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['httpError', true, [S.http500.trim()]])
    })

    it('dlpFailed when error matches no rule', function() {
        let rr = summary(parseDlpError(S.format))
        assert.strict.deepEqual([rr.code, rr.hasHint, rr.lines], ['dlpFailed', true, [S.format.trim()]])
    })

    it('execFailed when no error, falls back to raw', function() {
        //無ERROR時(例如逾時)以execProcess之reject字串首行備援, 調用方仍可得知為逾時
        let r = {
            code: 'execFailed',
            hasHint: true,
            lines: [
                'timeout[300ms]:',
            ],
        }
        let rr = summary(parseDlpError('', { raw: 'timeout[300ms]:\n' }))
        assert.strict.deepEqual(rr, r)
    })

    it('excludes progress lines of raw when error exists', function() {
        //有ERROR時不得夾帶execProcess之reject字串中之大量進度列
        let raw = 'code[1]:\n[download]   5.5% of ~ 328.39MiB at    2.70MiB/s ETA 02:12 (frag 23/406)\n[download]   5.7% of ~ 327.23MiB at    2.57MiB/s ETA 02:11 (frag 24/406)\n' + S.sslFragment
        let s = parseDlpError(S.sslFragment, { raw, nnf: 24, naf: 406 })
        assert.strict.equal(s.indexOf('[download]'), -1)
        assert.strict.equal(s.indexOf('code[1]:'), -1)
    })

    it('dedupes repeated errors', function() {
        let rr = summary(parseDlpError(S.http404 + S.http404))
        assert.strict.deepEqual(rr.lines, [S.http404.trim()])
    })

    it('keeps the last 3 distinct warnings', function() {
        //重試類警告可能大量重複, 去重後僅保留最後3行, 避免淹沒錯誤
        let stderr = [W[0], W[1], W[0], W[2], W[3], S.format.trim()].join('\n')
        let rr = summary(parseDlpError(stderr))
        assert.strict.deepEqual(rr.lines, [S.format.trim(), W[1], W[2], W[3]])
    })

    //sgud/rule/rulebook_download.md R13: 原文所帶網址之查詢值與帳密不得出現於訊息, 來源與路徑保留
    describe('masks the credentials of urls in the original text', function() {
        let SEC = 'Zx81qLm-9sKq4'
        let U = 'https://h.example/v/a.m3u8'

        for (let q of [`token=${SEC}`, `sig=${SEC}`, `Expires=1767200000&X-Amz-Signature=${SEC}`, `a=1#t=${SEC}`, `#access_token=${SEC}`]) {
            it(`whole url with ${q.split('=').slice(0, -1).join('=')}`, function() {
                let url = `${U}${q.startsWith('#') ? '' : '?'}${q}`
                let rr = summary(parseDlpError(`WARNING: [generic] retry ${url}\nERROR: Unsupported URL: ${url}\n`, { url }))
                assert.strict.deepEqual([rr.code, rr.lines], ['unsupportedUrl', [`ERROR: Unsupported URL: ${U}`, `WARNING: [generic] retry ${U}`]])
            })
        }

        it('url without a query is kept, so that it can be recognized', function() {
            assert.strict.deepEqual(summary(parseDlpError(`ERROR: Unsupported URL: ${U}\n`, { url: U })).lines, [`ERROR: Unsupported URL: ${U}`])
        })

        it('the host is kept also apart from the url', function() {
            let url = `https://h.example:8443/a?sig=${SEC}`
            let s = `ERROR: [generic] a: Unable to download webpage: HTTPSConnection(host='h.example', port=8443): Failed to resolve 'h.example' (url: /a?sig=${SEC})`
            assert.strict.deepEqual(summary(parseDlpError(s, { url })).lines, [s.replace(SEC, '***')])
        })

        it('query value apart from the url, also in its encoded form', function() {
            let url = `https://h.example/w?v=${SEC}&k=a%2Fb%2Bcd`
            let rr = summary(parseDlpError(`ERROR: [site] ${SEC}: This video is unavailable (/w?v=${SEC}&k=a%2Fb%2Bcd, key a/b+cd)\n`, { url }))
            assert.strict.deepEqual([rr.code, rr.lines], ['unavailable', ['ERROR: [site] ***: This video is unavailable (/w?v=***&k=***, key ***)']])
        })

        it('user and password in the url, with or without opt.url', function() {
            let url = `https://me:${SEC}@h.example/a`
            for (let opt of [{ url }, {}]) {
                let s = parseDlpError(`ERROR: Unsupported URL: ${url}\n`, opt)
                assert.strict.equal(s.includes(SEC), false, s)
                assert.strict.equal(s.split('\n')[1].startsWith('ERROR: Unsupported URL: '), true)
            }
            //密碼單獨出現者, 給了url才認得
            assert.strict.deepEqual(summary(parseDlpError(`ERROR: h.example refused ${SEC}\n`, { url })).lines, ['ERROR: h.example refused ***'])
        })

        it('a user name alone is kept, only its password and the two together are masked', function() {
            let url = `https://alice:${SEC}@h.example/a`
            let s = `ERROR: [generic] a: user alice rejected with ${SEC} (alice:${SEC}) at ${url}`
            assert.strict.deepEqual(summary(parseDlpError(s, { url })).lines, ['ERROR: [generic] a: user alice rejected with *** (***) at ***'])
        })

        it('only the query and the fragment of a url are removed, the punctuation right after the url stays', function() {
            for (let [s, exp] of [
                [`failed (${U}?sig=${SEC}), retry`, `failed (${U}), retry`],
                [`failed [${U}?sig=${SEC}]: x`, `failed [${U}]: x`],
                [`{url: ${U}?a=1&sig=${SEC}}`, `{url: ${U}}`],
                [`${U}?sig=${SEC}; ${U}#t=${SEC}, ${U}?sig=${SEC}: x ${U}?sig=${SEC}! ${U}?sig=${SEC}.`, `${U}; ${U}, ${U}: x ${U}! ${U}.`],
                [`(${U}?sig=${SEC})`, `(${U})`],
                [`(${U}?)`, `(${U})`],
                [`${U}? x`, `${U} x`],
                [`(${U}), retry`, `(${U}), retry`], //沒有查詢者不變
                [`'${U}?sig=${SEC}', x`, `'${U}', x`],
                //標點之後未隔空白者仍為查詢之一部分, 一併去除
                [`(${U}?sig=${SEC}),k=${SEC}`, `(${U}`],
                [`(${U}?sig=${SEC}),(${U}?k=${SEC})`, `(${U})`],
                //查詢值本身全為標點者亦不出現: 至多保留3字元
                [`${U}?k=:;.!,. x`, `${U}!,. x`],
            ]) {
                for (let opt of [{}, { url: U }, { url: `${U}?sig=${SEC}` }]) {
                    assert.strict.deepEqual(summary(parseDlpError(`ERROR: ${s}\n`, opt)).lines, [`ERROR: ${exp}`])
                }
            }
        })

        it('another url in the text, e.g. from a redirect or a playlist', function() {
            let s = `ERROR: unable to open 'https://cdn.example/s/1.ts?sig=${SEC}&next=https://b.example/?k=${SEC}' for reading\n`
            assert.strict.deepEqual(summary(parseDlpError(s, { url: U })).lines, [`ERROR: unable to open 'https://cdn.example/s/1.ts' for reading`])
        })

        it('fallback lines of raw', function() {
            let url = `${U}?sig=${SEC}`
            let rr = summary(parseDlpError('', { url, raw: `code[1]:\nTraceback\nfailed for ${url}\nvalue ${SEC}` }))
            assert.strict.deepEqual(rr.lines, ['code[1]:', 'Traceback', `failed for ${U}`, 'value ***'])
        })

        it('the first line and the progress line are never masked, and the type is judged before masking', function() {
            //查詢值恰為說明或原文所用之詞者, 只有原文受影響
            let url = `${U}?q=Unsupported&r=yt-dlp&s=before`
            let s = parseDlpError(`ERROR: Unsupported URL: ${url}\n`, { url, nnf: 1, naf: 2 }).split('\n')
            assert.strict.deepEqual(s.slice(1), ['progress: 1/2 fragments downloaded before failure', `ERROR: *** URL: ${U}`])
            assert.strict.equal(s[0], parseDlpError(`ERROR: Unsupported URL: ${U}\n`).split('\n')[0])
        })

        it('the samples stay as they are when nothing is to be masked', function() {
            for (let k of Object.keys(S)) {
                let exp = S[k].trim().split('\n').sort()
                assert.strict.deepEqual(summary(parseDlpError(S[k], { url: U })).lines.sort(), exp, k)
            }
        })
    })

    //sgud/rule/rulebook_download.md R14: 缺片段者之首行說明處置, 次行起為進度與各軌所缺片段, 不附yt-dlp之原文
    it('fragmentMissing, only when opt.missing is a non-empty string', function() {
        let missing = 'track 1: fragments are listed by the source, missing 2 (HTTP 404) of 4\ntrack 2: fragments are listed by the source, missing 1 (HTTP 403) of 3'
        let s = parseDlpError(S.http404 + W[2], { missing, nnf: 3, naf: 7, raw: 'RAW', url: 'https://h.example/a?track=missing' })
        let rr = summary(s)
        assert.strict.deepEqual(rr, { code: 'fragmentMissing', hasHint: true, lines: ['progress: 3/7 fragments downloaded before failure', ...missing.split('\n')] })
        assert.strict.equal(s.split('\n')[0].includes('retry later'), true)
        assert.strict.equal(s.split('\n')[0].includes('opt.skipMissingFragments to true'), true)
        assert.strict.deepEqual(summary(parseDlpError('', { missing })).lines, missing.split('\n')) //尚無片段總數者不附進度
        for (let v of [undefined, null, '', 0, 1, true, [missing], { missing }]) {
            assert.strict.equal(parseDlpError(S.http404, { missing: v }), parseDlpError(S.http404), String(v))
        }
    })

    it('handles windows line endings', function() {
        let rr = summary(parseDlpError(S.http404.replace('\n', '\r\n')))
        assert.strict.deepEqual([rr.code, rr.lines], ['http404', [S.http404.trim()]])
    })

})
