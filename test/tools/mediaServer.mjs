import fs from 'fs'
import http from 'http'
import path from 'path'
import { spawn } from 'child_process'


//各容器之極短影音樣本之本機供應(rulebook R6、R10): 樣本於測試開始時由ffmpeg.exe以其內建之測試圖樣與正弦波產生(各約2秒, 數十KB), 不存檔於版控、不連外網; HTTP服務只綁127.0.0.1, 埠由作業系統配發
//供應路徑(各路徑之前可另加1層以~起首之資料夾, 例如/~x/hls/v.m3u8, 內容同/hls/v.m3u8而requests、hold、fail、cut皆以整個路徑區分, 供多個情形同時使用):
// /webm.webm       vp9＋opus之webm
// /vp8.webm        vp8＋vorbis之webm(ffmpeg不能把vp8放進mp4)
// /mp4.mp4         h264＋aac之mp4
// /noext-webm      內容同/webm.webm, 網址無副檔名, 只由Content-Type表明類型
// /noext-mp4       內容同/mp4.mp4, 同上
// /hls/master.m3u8 影音分軌之HLS, 影4段、音3段
// /hls/res.m3u8    橫式3種畫質之HLS(無音軌): 128x96、320x180、480x270
// /hls/resv.m3u8   直式2種畫質之HLS(無音軌): 180x320、270x480
// /hls/enc.m3u8    同影軌之HLS, 但標為yt-dlp不自行處理之加密方式(SAMPLE-AES), yt-dlp會改以其子行程ffmpeg.exe下載; /key為其金鑰
// /hls/encm.m3u8   影音分軌而兩軌皆標為上述加密方式者, yt-dlp以1個ffmpeg.exe同時下載兩軌
// /dash/num.mpd    影音分軌之DASH, 清單只給編號規則與片長(片段數由yt-dlp以整體片長推算): 影2秒4段, 音1.2秒3段而被推算為4段; 各軌另有1個初始化段
// /dash/full.mpd   同上而音亦為2秒, 推算之片段皆存在
// /dash/line.mpd   影音分軌之DASH, 清單以SegmentTimeline列出各段: 影1.8秒4段(末段較短), 音2秒
// /dash/time.mpd   只有影軌2秒4段, SegmentTimeline列出, 各段等長而網址以起始時刻($Time$)命名
// /dash/even.mpd   只有影軌2秒4段, SegmentTimeline列出, 各段等長而網址以連號命名
// /dash/two.mpd    num接num之2個Period: yt-dlp把各Period之片段串成一軌, 影8段、音8段(每個Period之第4段皆不存在), 每個Period各軌另有1個初始化段
// /dash/three.mpd  full接full接full之3個Period
// /dash/lines.mpd  line接line之2個Period
// /dash/mix.mpd    num接line之2個Period, 前者由片長推算、後者由清單列出
// /en.json3        字幕
//DASH各軌之片段檔名為<清單名><軌號>-<編號或時刻>.m4s, 軌號0為影、1為音, 編號自1起; 初始化段為<清單名><軌號>-init.m4s; 多個Period者之<清單名>為<清單名>.p<第幾個Period>., 例如two.p2.0-1.m4s
let types = { '.webm': 'video/webm', '.mp4': 'video/mp4', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.mpd': 'application/dash+xml', '.m4s': 'video/mp4', '.json3': 'application/json' }

let JSON3 = JSON.stringify({ events: [{ tStartMs: 1000, segs: [{ utf8: 'line one' }] }, { tStartMs: 2000, segs: [{ utf8: '第二行' }] }] })

let MASTER = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="en",DEFAULT=YES,AUTOSELECT=YES,URI="a.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=128x96,CODECS="avc1.42c00a,mp4a.40.2",AUDIO="aud"',
    'v.m3u8',
    '',
].join('\n')


//mkMaster, 組多種畫質之HLS清單, 各畫質之影軌為r<寬>x<高>.m3u8(128x96者用v.m3u8), 頻寬依畫質遞增
let sizesOf = { 'res.m3u8': ['128x96', '320x180', '480x270'], 'resv.m3u8': ['180x320', '270x480'] }
let nameOf = (size) => size === '128x96' ? 'v' : `r${size}`
let mkMaster = (sizes) => ['#EXTM3U', ...sizes.flatMap((size, i) => [`#EXT-X-STREAM-INF:BANDWIDTH=${(i + 1) * 100000},RESOLUTION=${size},CODECS="avc1.42c00d"`, `${nameOf(size)}.m3u8`]), ''].join('\n')


//periodsOf, 多個Period之DASH清單, 值為各Period所取用之單一Period清單
let periodsOf = { two: ['num', 'num'], three: ['full', 'full', 'full'], lines: ['line', 'line'], mix: ['num', 'line'] }


//mkPeriods, 於資料夾fdd把已產生之單一Period清單srcs依序組為多個Period之清單name, 各Period之片段另存為不同檔名, 供分別設定失敗
//yt-dlp只把屬性(頻寬等)相同之軌串成一軌, 故各Period之軌皆沿用第1個清單者, 只換成各自之SegmentTemplate
function mkPeriods(fdd, name, srcs) {
    let reTpl = /<SegmentTemplate[\s\S]*?<\/SegmentTemplate>/g
    let base = fs.readFileSync(path.join(fdd, `${srcs[0]}.mpd`), 'utf8')
    let body = /<Period[^>]*>([\s\S]*)<\/Period>/.exec(base)
    let periods = srcs.map((src, k) => {
        let to = `${name}.p${k + 1}.`
        for (let fn of fs.readdirSync(fdd).filter((v) => new RegExp(`^${src}\\d-.*\\.m4s$`).test(v))) {
            fs.copyFileSync(path.join(fdd, fn), path.join(fdd, `${to}${fn.slice(src.length)}`))
        }
        let tpls = fs.readFileSync(path.join(fdd, `${src}.mpd`), 'utf8').match(reTpl).map((v) => v.replaceAll(`"${src}$`, () => `"${to}$`))
        return `<Period id="${k}" start="PT${k * 2}S" duration="PT2S">${body[1].replace(reTpl, () => tpls.shift())}</Period>`
    })
    fs.writeFileSync(path.join(fdd, `${name}.mpd`), base.replace(body[0], () => periods.join('\n')).replace(/mediaPresentationDuration="[^"]+"/, `mediaPresentationDuration="PT${srcs.length * 2}S"`))
}


//runFfmpeg, 執行ffmpeg.exe, 回傳Promise, resolve為{ code, err: stderr文字 }
function runFfmpeg(fpFfmpeg, args, cwd) {
    return new Promise((resolve, reject) => {
        let c = spawn(fpFfmpeg, ['-hide_banner', '-nostdin', ...args], { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
        let err = ''
        c.stderr.setEncoding('utf8')
        c.stderr.on('data', (s) => {
            err += s
        })
        c.on('error', reject)
        c.on('close', (code) => resolve({ code, err }))
    })
}


/**
 * tracksOf, 以ffmpeg.exe讀取檔案之各軌編碼
 *
 * @param {String} fpFfmpeg ffmpeg.exe之路徑
 * @param {String} fp 影音檔路徑
 * @returns {Promise} resolve為字串陣列, 例如['Video: vp9', 'Audio: opus']
 */
async function tracksOf(fpFfmpeg, fp) {
    let { err } = await runFfmpeg(fpFfmpeg, ['-i', fp]) //只給輸入時離開碼非0, 資訊仍輸出於stderr
    return err.match(/(Video|Audio): \w+/g) || []
}


/**
 * sizeOf, 以ffmpeg.exe讀取檔案之影軌尺寸
 *
 * @param {String} fpFfmpeg ffmpeg.exe之路徑
 * @param {String} fp 影音檔路徑
 * @returns {Promise} resolve為字串, 例如'320x180', 無影軌者為空字串
 */
async function sizeOf(fpFfmpeg, fp) {
    let { err } = await runFfmpeg(fpFfmpeg, ['-i', fp])
    let m = /Video: .*?, (\d+x\d+)/.exec(err)
    return m === null ? '' : m[1]
}


/**
 * framesOf, 以ffmpeg.exe完整解碼檔案之影軌, 取得其幀數與檔案片長
 *
 * @param {String} fpFfmpeg ffmpeg.exe之路徑
 * @param {String} fp 影音檔路徑
 * @returns {Promise} resolve為{ frames: 幀數, duration: 片長(秒) }
 */
async function framesOf(fpFfmpeg, fp) {
    let { err } = await runFfmpeg(fpFfmpeg, ['-i', fp, '-map', '0:v:0', '-f', 'null', '-'])
    let ms = [...err.matchAll(/frame=\s*(\d+)/g)]
    let d = /Duration: (\d+):(\d+):([\d.]+)/.exec(err)
    return { frames: ms.length === 0 ? 0 : Number(ms[ms.length - 1][1]), duration: d === null ? 0 : Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) }
}


/**
 * startMediaServer, 於資料夾fd產生樣本並啟動供應服務
 *
 * @param {String} fpFfmpeg ffmpeg.exe之路徑
 * @param {String} fd 樣本存放資料夾
 * @returns {Promise} resolve為{ origin, read(路徑)回傳該樣本之Buffer, requests: 已收到之路徑陣列, hold(路徑, n)令該路徑其後第n個請求(預設1)只收到開頭而停住, 回傳{ reached: 收到該請求時resolve之Promise, closed: 該連線關閉時resolve之Promise }, fail(路徑, 狀態碼, n)令該路徑其後n個請求(預設全部)得該HTTP狀態碼, cut(路徑, n)令該路徑其後n個請求(預設全部)宣告完整長度而只送出前半即關閉連線, reset()取消全部fail與cut並清空requests, close }
 */
async function startMediaServer(fpFfmpeg, fd) {
    for (let name of ['hls', 'dash']) {
        fs.mkdirSync(path.join(fd, name), { recursive: true })
    }
    let v = ['-f', 'lavfi', '-i', 'testsrc=size=128x96:rate=10:duration=2']
    let a = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2']
    let h264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']
    let hls = (t, name) => ['-hls_time', t, '-hls_list_size', '0', '-hls_segment_filename', `hls/${name}%d.ts`, `hls/${name}.m3u8`]
    //dash, 片段每0.5秒1段; line為true者以SegmentTimeline列出各段, 否則只給編號規則; seg為片段檔名末段之規則
    let dash = (name, line, seg = '$Number$') => ['-f', 'dash', '-use_template', '1', '-use_timeline', line ? '1' : '0', '-seg_duration', '0.5', '-init_seg_name', `${name}$RepresentationID$-init.m4s`, '-media_seg_name', `${name}$RepresentationID$-${seg}.m4s`, `dash/${name}.mpd`]
    let vOf = (t) => ['-f', 'lavfi', '-i', `testsrc=size=128x96:rate=10:duration=${t}`]
    let aOf = (t) => ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${t}`]
    let dashAv = [...h264, '-g', '5', '-c:a', 'aac', '-adaptation_sets', 'id=0,streams=v id=1,streams=a']
    let rs = await Promise.all([
        [...v, ...a, '-c:v', 'libvpx-vp9', '-b:v', '50k', '-c:a', 'libopus', 'webm.webm'],
        [...v, ...a, '-c:v', 'libvpx', '-b:v', '50k', '-c:a', 'libvorbis', 'vp8.webm'],
        [...v, ...a, ...h264, '-c:a', 'aac', 'mp4.mp4'],
        [...v, ...h264, '-g', '5', ...hls('0.5', 'v')],
        [...a, '-c:a', 'aac', ...hls('1', 'a')],
        [...v, ...aOf(1.2), ...dashAv, ...dash('num', false)],
        [...v, ...a, ...dashAv, ...dash('full', false)],
        [...vOf(1.8), ...a, ...dashAv, ...dash('line', true)],
        [...v, ...h264, '-g', '5', ...dash('time', true, '$Time$')],
        [...v, ...h264, '-g', '5', ...dash('even', true)],
        ...Object.values(sizesOf).flat().filter((size) => size !== '128x96').map((size) => ['-f', 'lavfi', '-i', `testsrc=size=${size}:rate=10:duration=1`, ...h264, '-g', '5', ...hls('0.5', nameOf(size))]),
    ].map((args) => runFfmpeg(fpFfmpeg, ['-loglevel', 'error', '-y', ...args], fd)))
    for (let r of rs) {
        if (r.code !== 0) {
            throw new Error(`can not make the samples: ${r.err}`)
        }
    }
    fs.writeFileSync(path.join(fd, 'hls', 'master.m3u8'), MASTER)
    for (let [k, sizes] of Object.entries(sizesOf)) {
        fs.writeFileSync(path.join(fd, 'hls', k), mkMaster(sizes))
    }
    for (let [name, to] of [['v', 'enc'], ['a', 'enca']]) {
        fs.writeFileSync(path.join(fd, 'hls', `${to}.m3u8`), fs.readFileSync(path.join(fd, 'hls', `${name}.m3u8`), 'utf8').replace('#EXTINF', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="/key"\n#EXTINF'))
    }
    fs.writeFileSync(path.join(fd, 'hls', 'encm.m3u8'), MASTER.replace('a.m3u8', 'enca.m3u8').replace('v.m3u8', 'enc.m3u8'))
    for (let [name, srcs] of Object.entries(periodsOf)) {
        mkPeriods(path.join(fd, 'dash'), name, srcs)
    }
    fs.writeFileSync(path.join(fd, 'key'), Buffer.alloc(16, 1))
    fs.writeFileSync(path.join(fd, 'en.json3'), JSON3)

    let alias = { '/noext-webm': '/webm.webm', '/noext-mp4': '/mp4.mp4' }
    let fpOf = (p) => {
        p = p.replace(/^\/~[^/]*/, '')
        return path.join(fd, ...(alias[p] || p).split('/').filter((s) => s !== '' && s !== '..'))
    }
    let requests = []
    let holds = new Map()
    let fails = new Map()
    let server = http.createServer((req, res) => {
        let p = String(req.url).split('?')[0]
        requests.push(p)
        let h = holds.get(p)
        if (h) {
            h.n -= 1
        }
        if (h && h.n === 0) {
            let { reached, closed } = h
            holds.delete(p)
            res.on('close', closed.resolve)
            res.writeHead(200, { 'Content-Type': types[path.extname(p)], 'Content-Length': 1000000 })
            res.write(fs.readFileSync(fpOf(p)).subarray(0, 188), () => reached.resolve())
            return
        }
        let fp = fpOf(p)
        if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain' })
            res.end('not found')
            return
        }
        let f = fails.get(p)
        if (f && f.n > 0) {
            f.n -= 1
            if (f.code > 0) {
                res.writeHead(f.code, { 'Content-Type': 'text/plain' })
                res.end('failed')
                return
            }
            let b = fs.readFileSync(fp)
            res.writeHead(200, { 'Content-Type': types[path.extname(fp)] || 'application/octet-stream', 'Content-Length': b.length })
            res.write(b.subarray(0, Math.floor(b.length / 2)), () => res.destroy())
            return
        }
        let b = fs.readFileSync(fp)
        res.writeHead(200, { 'Content-Type': types[path.extname(fp)] || 'application/octet-stream', 'Content-Length': b.length })
        res.end(req.method === 'HEAD' ? undefined : b)
    })
    await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
    })
    return {
        origin: `http://127.0.0.1:${server.address().port}`,
        read: (p) => fs.readFileSync(fpOf(p)),
        requests,
        hold: (p, n = 1) => {
            let h = { n, reached: Promise.withResolvers(), closed: Promise.withResolvers() }
            holds.set(p, h)
            return { reached: h.reached.promise, closed: h.closed.promise }
        },
        fail: (p, code, n = Infinity) => {
            fails.set(p, { code, n })
        },
        cut: (p, n = Infinity) => {
            fails.set(p, { code: 0, n })
        },
        reset: () => {
            fails.clear()
            requests.length = 0
        },
        close: () => new Promise((resolve) => {
            server.close(() => resolve())
            server.closeAllConnections()
        }),
    }
}


export { startMediaServer, tracksOf, sizeOf, framesOf }
