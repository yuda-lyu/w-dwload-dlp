import fs from 'fs'
import http from 'http'
import path from 'path'
import { spawn } from 'child_process'


//各容器之極短影音樣本之本機供應(rulebook R6、R10): 樣本於測試開始時由ffmpeg.exe以其內建之測試圖樣與正弦波產生(各約2秒, 數十KB), 不存檔於版控、不連外網; HTTP服務只綁127.0.0.1, 埠由作業系統配發
//供應路徑:
// /webm.webm       vp9＋opus之webm
// /vp8.webm        vp8＋vorbis之webm(ffmpeg不能把vp8放進mp4)
// /mp4.mp4         h264＋aac之mp4
// /noext-webm      內容同/webm.webm, 網址無副檔名, 只由Content-Type表明類型
// /noext-mp4       內容同/mp4.mp4, 同上
// /hls/master.m3u8 影音分軌之HLS, 影4段、音3段
// /en.json3        字幕
let types = { '.webm': 'video/webm', '.mp4': 'video/mp4', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.json3': 'application/json' }

let JSON3 = JSON.stringify({ events: [{ tStartMs: 1000, segs: [{ utf8: 'line one' }] }, { tStartMs: 2000, segs: [{ utf8: '第二行' }] }] })

let MASTER = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="en",DEFAULT=YES,AUTOSELECT=YES,URI="a.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=128x96,CODECS="avc1.42c00a,mp4a.40.2",AUDIO="aud"',
    'v.m3u8',
    '',
].join('\n')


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
 * startMediaServer, 於資料夾fd產生樣本並啟動供應服務
 *
 * @param {String} fpFfmpeg ffmpeg.exe之路徑
 * @param {String} fd 樣本存放資料夾
 * @returns {Promise} resolve為{ origin, read(路徑)回傳該樣本之Buffer, requests: 已收到之路徑陣列, close }
 */
async function startMediaServer(fpFfmpeg, fd) {
    fs.mkdirSync(path.join(fd, 'hls'), { recursive: true })
    let v = ['-f', 'lavfi', '-i', 'testsrc=size=128x96:rate=10:duration=2']
    let a = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2']
    let h264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']
    let hls = (t, name) => ['-hls_time', t, '-hls_list_size', '0', '-hls_segment_filename', `hls/${name}%d.ts`, `hls/${name}.m3u8`]
    let rs = await Promise.all([
        [...v, ...a, '-c:v', 'libvpx-vp9', '-b:v', '50k', '-c:a', 'libopus', 'webm.webm'],
        [...v, ...a, '-c:v', 'libvpx', '-b:v', '50k', '-c:a', 'libvorbis', 'vp8.webm'],
        [...v, ...a, ...h264, '-c:a', 'aac', 'mp4.mp4'],
        [...v, ...h264, '-g', '5', ...hls('0.5', 'v')],
        [...a, '-c:a', 'aac', ...hls('1', 'a')],
    ].map((args) => runFfmpeg(fpFfmpeg, ['-loglevel', 'error', '-y', ...args], fd)))
    for (let r of rs) {
        if (r.code !== 0) {
            throw new Error(`can not make the samples: ${r.err}`)
        }
    }
    fs.writeFileSync(path.join(fd, 'hls', 'master.m3u8'), MASTER)
    fs.writeFileSync(path.join(fd, 'en.json3'), JSON3)

    let alias = { '/noext-webm': '/webm.webm', '/noext-mp4': '/mp4.mp4' }
    let fpOf = (p) => path.join(fd, ...(alias[p] || p).split('/').filter((s) => s !== '' && s !== '..'))
    let requests = []
    let server = http.createServer((req, res) => {
        let p = String(req.url).split('?')[0]
        requests.push(p)
        let fp = fpOf(p)
        if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain' })
            res.end('not found')
            return
        }
        let b = fs.readFileSync(fp)
        res.writeHead(200, { 'Content-Type': types[path.extname(fp)], 'Content-Length': b.length })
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
        close: () => new Promise((resolve) => {
            server.close(() => resolve())
            server.closeAllConnections()
        }),
    }
}


export { startMediaServer, tracksOf }
