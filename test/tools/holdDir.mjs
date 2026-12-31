//占用資料夾: 以被占用之資料夾為工作目錄起動, 使其於本行程結束前刪不掉; 就緒時送出訊息, 至多存活60秒
//用法: cp.fork('test/tools/holdDir.mjs', [], { cwd: <資料夾> })
process.send('ready')
setTimeout(() => {
    process.exit(0)
}, 60000)
