//YouTube限制之判定(rulebook R6): 供真實網路之測試(dw_mp4、dw_subtitle)把外部服務當下之限制標為pending, 而非當成本套件之缺陷


//isLimited, 本套件reject之字串是否為YouTube之限制: 首行為[httpError]且含HTTP Error 429(限流), 或首行為[botCheck](要求登入以確認不是機器人); 其餘任何錯誤皆不算
function isLimited(err) {
    if (typeof err !== 'string') {
        return false
    }
    let head = err.split('\n')[0]
    return head.startsWith('[botCheck] ') || (head.startsWith('[httpError] ') && err.includes('HTTP Error 429'))
}


//isLimitedRaw, 直接執行yt-dlp時, 其stderr是否為上述之限制
function isLimitedRaw(stderr) {
    return /HTTP Error 429|Sign in to confirm you['\u2019]re not a bot/.test(String(stderr))
}


export { isLimited, isLimitedRaw }
