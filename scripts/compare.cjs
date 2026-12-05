// モックと実装を同じ条件（1600×1000・デモデータ・今日＝2026-12-05）で撮り、並べた画像と差分画像を作る
// 使い方: npm run compare（ビルドしてから撮影する）
// 出力: compare/<場面>-mock.png / -app.png / -side.png / -diff.png
const { app, BrowserWindow } = require('electron')
const path = require('node:path')
const fs = require('node:fs')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, 'compare')
const W = 1600, H = 1000
const FONT_CSS = 'file://' + path.join(ROOT, 'node_modules/@fontsource-variable/noto-sans-jp/index.css')

// 場面：モックのハッシュと、実装側で設定する表示状態（localStorageの bpm-ui）
// KAN-22〜24 を選んだ状態にする（モック saving / save-failed と同じ）
const SELECT3 = `(() => {
  const row = k => [...document.querySelectorAll('.gbody .rw')].find(r => r.querySelector('.key')?.textContent === k)
  for (const k of ['KAN-22', 'KAN-23', 'KAN-24']) row(k).querySelector('.ck').click()
})()`

const SCENES = [
  { name: 'gantt', mock: 'gantt', ui: { forecast: false } },
  { name: 'gantt-wide', mock: 'gantt-wide', ui: { rail: true, forecast: false } },
  // 区切り3：列メニュー・たたみ・全部の列・範囲メニュー・時間軸ヘッダの右クリック（act＝読み込み後に実装側で行う操作）
  { name: 'cols', mock: 'gantt-cols', ui: { forecast: false }, act: `document.querySelector('.colbtn').click()` },
  { name: 'full', mock: 'gantt-full', ui: { rail: true, forecast: false, folded: true } },
  { name: 'allcols', mock: 'gantt-allcols', ui: { rail: true, forecast: false, columns: ['key', 'assignee', 'status', 'hours', 'start', 'end', 'diff', 'milestone', 'type', 'category', 'priority'] } },
  { name: 'nav-range', mock: 'gantt-nav', ui: { forecast: false }, act: `[...document.querySelectorAll('.top .btn')].find(b => b.textContent.trim() === '範囲').click()` },
  { name: 'nav-day', mock: 'gantt-nav', ui: { forecast: false }, act: `(() => {
    const l = [...document.querySelectorAll('.hd .thd')].find(e => e.textContent === '12/14').getBoundingClientRect()
    const hd = document.querySelector('.hd'); const y = hd.getBoundingClientRect().top + 38 - 4
    hd.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: l.left - 2 + 24 - 4 + 2, clientY: y }))
  })()` },
  // 区切り4：選択した3件（KAN-22〜24）のうち KAN-24 をつかんで右へ3日分ドラッグしている途中
  // 撮影用の見えないウィンドウはフォーカスが不安定で、ドラッグが「ウィンドウ切替＝中止」で止まるため、撮影時だけ blur を受けない
  { name: 'drag', mock: 'gantt-drag', ui: { forecast: false }, act: `new Promise(res => {
    const add = window.addEventListener
    window.addEventListener = function (t, ...a) { if (t !== 'blur') add.call(window, t, ...a) }
    const row = k => [...document.querySelectorAll('.gbody .rw')].find(r => r.querySelector('.key')?.textContent === k)
    for (const k of ['KAN-22', 'KAN-23', 'KAN-24']) row(k).querySelector('.ck').click()
    setTimeout(() => {
      const h = row('KAN-24').querySelector('.hit'), r = h.getBoundingClientRect(), x = r.left + 40, y = r.top + 12
      h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }))
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x + 36, clientY: y }))
      res(true)
    }, 100)
  })` },
  // 区切り5：メンバー画面（起点はモックと同じ 2026/12/07）。セルを押した状態は田中 翔・W52
  { name: 'members', mock: 'members', ui: { screen: { kind: 'members' }, members: { origin: '2026-12-07', metric: 'count', projects: ['KAN', 'SAL', 'MOB'], statuses: ['未対応', '処理中', '処理済み'], collapsed: [] } } },
  { name: 'members-focus', mock: 'members-focus', ui: { screen: { kind: 'members' }, members: { origin: '2026-12-07', metric: 'count', projects: ['KAN', 'SAL', 'MOB'], statuses: ['未対応', '処理中', '処理済み'], collapsed: [] } }, act: `(() => {
    const tr = [...document.querySelectorAll('.heat tr')].find(r => r.textContent.includes('田中 翔'))
    tr.querySelectorAll('.hc')[2].click()
    // セルからガントへ広がる動き（0.24秒）が終わってから撮る。隠れたウィンドウではタイマーが1秒単位に間引かれるので長めに待つ
    return new Promise(r => setTimeout(() => r(!document.querySelector(".zoomfx")), 2200))
  })()` },
  // 区切り6：Backlog接続まわり（sim＝デモのまま読み込み中・エラーなどの状態を再現する）
  { name: 'setup', mock: 'setup', sim: 'setup', ui: {} },
  { name: 'settings', mock: 'settings', ui: { screen: { kind: 'settings' } } },
  { name: 'loading', mock: 'loading', sim: 'loading', ui: { forecast: false } },
  { name: 'empty', mock: 'empty', sim: 'empty', ui: { forecast: false } },
  { name: 'error-net', mock: 'error-net', sim: 'error-net', ui: { forecast: false } },
  { name: 'error-auth', mock: 'error-auth', sim: 'error-auth', ui: { forecast: false } },
  { name: 'saving', mock: 'saving', sim: 'saving', ui: { forecast: false }, act: SELECT3 },
  { name: 'save-failed', mock: 'save-failed', sim: 'save-failed', ui: { forecast: false }, act: SELECT3 },
  // 区切り7：出力
  { name: 'export-menu', mock: 'export-menu', ui: { forecast: false }, act: `${SELECT3}; [...document.querySelectorAll('.top .btn')].find(b => b.textContent.trim() === '出力').click()` },
  { name: 'export-excel', mock: 'export-excel', ui: { forecast: false }, act: `${SELECT3}; [...document.querySelectorAll('.top .btn')].find(b => b.textContent.trim() === '出力').click(); new Promise(r => { let n = 0; const t = setInterval(() => { const b = [...document.querySelectorAll('.pop button')].find(b => b.textContent.includes('Excel')); if (b && !document.querySelector('.dlg')) b.click(); if (document.querySelector('.dlg') || ++n > 40) { clearInterval(t); r(true) } }, 100) })` },
  { name: 'export-done', mock: 'export-done', sim: 'export-done', ui: { forecast: false }, act: SELECT3 },
  // 以下はモックがない場面。実装側だけ撮る
  { name: 'forecast', ui: { forecast: true } },
  { name: 'overlay', ui: { forecast: true, overlay: true } },
  { name: 'flat', ui: { forecast: false, flat: true } },
  { name: 'zoom-day', ui: { gantt: { KAN: { origin: null, zoom: 'day' } } } },
  { name: 'zoom-month', ui: { gantt: { KAN: { origin: '2026-09-21', zoom: 'month' } } } },
  { name: 'zoom-quarter', ui: { gantt: { KAN: { origin: '2026-09-21', zoom: 'quarter' } } } }
]

const wait = ms => new Promise(r => setTimeout(r, ms))

// before: 実行後に再読み込みする処理（localStorageの設定）、after: 読み込み後に実行する処理（フォント差し替え）
async function shot(win, url, { before, after, act } = {}) {
  await win.loadURL(url)
  if (before) {
    await win.webContents.executeJavaScript(before)
    await win.loadURL(url)
  }
  if (after) await win.webContents.executeJavaScript(after)
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
  await wait(800)
  if (act) {
    await win.webContents.executeJavaScript(act)
    await wait(300)
    // 隠れたウィンドウでも描き直しが済んでから撮る
    await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
    if (process.env.DBG) console.log('act後', await win.webContents.executeJavaScript(`document.querySelectorAll('.pop button').length + ' dlg=' + !!document.querySelector('.dlg') + ' scrim=' + !!document.querySelector('.scrim')`))
  }
  return win.webContents.capturePage()
}

async function compose(a, b) {
  // 並べた画像と差分画像をcanvasで作る（追加のライブラリを使わない）
  const w = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { offscreen: true } })
  await w.loadURL('data:text/html,<canvas></canvas>')
  const js = `(async () => {
    const load = s => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = s })
    const [A, B] = await Promise.all([load(${JSON.stringify(a.toDataURL())}), load(${JSON.stringify(b.toDataURL())})])
    const w = A.width, h = A.height
    const side = document.createElement('canvas'); side.width = w * 2 + 24; side.height = h + 60
    const s = side.getContext('2d'); s.fillStyle = '#fff'; s.fillRect(0, 0, side.width, side.height)
    s.font = 'bold 28px sans-serif'; s.fillStyle = '#333'; s.fillText('モック', 10, 40); s.fillText('実装', w + 34, 40)
    s.drawImage(A, 0, 60); s.drawImage(B, w + 24, 60)
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const x = c.getContext('2d'); x.drawImage(A, 0, 0); const da = x.getImageData(0, 0, w, h)
    x.drawImage(B, 0, 0); const db = x.getImageData(0, 0, w, h)
    let n = 0
    for (let i = 0; i < da.data.length; i += 4) {
      const d = Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2])
      const g = 235 + (db.data[i] + db.data[i + 1] + db.data[i + 2]) / 3 / 255 * 20
      if (d > 48) { db.data[i] = 230; db.data[i + 1] = 40; db.data[i + 2] = 40; n++ } else { db.data[i] = db.data[i + 1] = db.data[i + 2] = g }
    }
    x.putImageData(db, 0, 0)
    return { side: side.toDataURL(), diff: c.toDataURL(), ratio: n / (w * h) }
  })()`
  const r = await w.webContents.executeJavaScript(js)
  w.destroy()
  return r
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const win = new BrowserWindow({ show: false, width: W, height: H, useContentSize: true, webPreferences: { partition: 'compare', offscreen: false } })
  const appUrl = 'file://' + path.join(ROOT, 'out/renderer/index.html')
  const mockUrl = 'file://' + path.join(ROOT, 'mockups/mockup.html')
  const save = (file, img) => fs.writeFileSync(path.join(OUT, file), typeof img === 'string' ? Buffer.from(img.split(',')[1], 'base64') : img.toPNG())
  // ONLY=drag,cols のように場面を絞れる
  const only = process.env.ONLY?.split(',')
  for (const sc of SCENES.filter(s => !only || only.includes(s.name))) {
    const ui = JSON.stringify({ state: { screen: { kind: 'gantt', projectKey: 'KAN' }, ...sc.ui }, version: 3 })
    const appImg = await shot(win, appUrl + (sc.sim ? `?sim=${sc.sim}` : ''), { before: `localStorage.clear(); localStorage.setItem('bpm-ui', ${JSON.stringify(ui)}); true`, act: sc.act })
    save(`${sc.name}-app.png`, appImg)
    if (!sc.mock) { console.log(sc.name, '実装のみ'); continue }
    // モックも同じフォント（同梱のNoto Sans JP）で撮る
    const mockImg = await shot(win, `${mockUrl}#${sc.mock}`, { after: `new Promise(r => {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = ${JSON.stringify(FONT_CSS)}; l.onload = () => r(true); document.head.append(l)
      document.documentElement.style.fontFamily = '"Noto Sans JP Variable", sans-serif'
    })` })
    save(`${sc.name}-mock.png`, mockImg)
    const r = await compose(mockImg, appImg)
    save(`${sc.name}-side.png`, r.side)
    save(`${sc.name}-diff.png`, r.diff)
    console.log(sc.name, `差分 ${(r.ratio * 100).toFixed(1)}%`)
  }
  app.quit()
})
