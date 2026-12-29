import fs from 'fs'
import os from 'os'
import path from 'path'
import assert from 'assert/strict'


//pointTmp, 令os.tmpdir()指向資料夾fd(建立之), 使工作夾落在測試夾內而不碰使用者之暫存夾; 回傳還原函數
//用法: let back = pointTmp(fd); ...; back()
function pointTmp(fd) {
    let keys = ['TEMP', 'TMP']
    let bak = {}
    for (let k of keys) {
        bak[k] = process.env[k]
        process.env[k] = fd
    }
    fs.mkdirSync(fd, { recursive: true })
    assert.equal(path.resolve(os.tmpdir()).toLowerCase(), path.resolve(fd).toLowerCase()) //os.tmpdir()確實已導向
    return () => {
        for (let k of keys) {
            if (bak[k] === undefined) {
                delete process.env[k]
            }
            else {
                process.env[k] = bak[k]
            }
        }
    }
}


//listWork, 列出暫存夾fd內殘留之工作夾名稱
function listWork(fd) {
    let fdRoot = path.join(fd, 'w-dwload-dlp')
    return fs.existsSync(fdRoot) ? fs.readdirSync(fdRoot).sort() : []
}


export { pointTmp, listWork }
