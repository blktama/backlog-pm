// メインプロセス：ウィンドウの生成と、Backlogとの通信の窓口（画面からはIPCで呼ぶ）
import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron'
import { join } from 'node:path'
import { addSpace, api, listSpaces, removeSpace } from './backlog'
import { fontData, openFile, renderFile, saveFile, showFile } from './files'
import { patchAllowed, postAllowed, versionDeleteAllowed, versionPatchAllowed, versionPostAllowed } from '../shared/writes'
import { applyUpdate, checkUpdate, cleanupUpdate, prepareUpdate } from './update'
import { aiCancel, aiCheck, aiRespond, aiSetModel, aiSignIn, aiSignInCancel, aiSignOut, aiStatus, aiWelcomed } from './ai'
import { USAGE_URL } from '../shared/ai'

// --demo で起動すると、Backlogにつながずデモデータで動かす（配布物の見た目の確認用）
const DEMO = process.argv.includes('--demo') || process.env.BPM_DEMO === '1'

const DEV_URL = process.env.ELECTRON_RENDERER_URL

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1100,
    minHeight: 680,
    useContentSize: true,
    show: false,
    title: 'Backlog PM',
    backgroundColor: '#F7F7F5',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      additionalArguments: DEMO ? ['--bpm-demo'] : []
    }
  })
  win.once('ready-to-show', () => win.show())

  // アプリ内からの外部リンク（Backlogで開く・詳細の中のURLなど）は既定のブラウザで開く。http・httpsのみ
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  // アプリのウィンドウ自体は別のページへ移動させない（リンクは既定のブラウザへ）
  win.webContents.on('will-navigate', (e, url) => {
    if (DEV_URL && url.startsWith(DEV_URL)) return
    // 同じページの読み直し（設定の読み込み後・日付が変わったとき）は通す。止めると再起動するまで反映されない
    if (url === win.webContents.getURL()) return
    e.preventDefault()
    openExternal(url)
  })

  // 開発時だけ F12（開発ツール）と Ctrl+R（再読み込み）を使えるようにする
  if (DEV_URL) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'F12') win.webContents.toggleDevTools()
      if ((process.platform === 'darwin' ? input.meta : input.control) && input.key.toLowerCase() === 'r') win.webContents.reload()
    })
    win.loadURL(`${DEV_URL}?app=1`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query: { app: '1' } })
  }
}

function openExternal(url: string): void {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.href)
  } catch {
    // URLとして解釈できないものは開かない
  }
}

// 画面からの呼び出し。APIキーはメインプロセスの中だけで扱う
ipcMain.handle('bpm:spaces', () => listSpaces())
// アプリの更新：デモでは確かめない
ipcMain.handle('bpm:checkUpdate', () => (DEMO ? null : checkUpdate()))
ipcMain.handle('bpm:prepareUpdate', e => prepareUpdate(p => { if (!e.sender.isDestroyed()) e.sender.send('bpm:updateProgress', p) }))
ipcMain.handle('bpm:applyUpdate', () => applyUpdate())
app.on('will-quit', cleanupUpdate)
// リリースのページを開く（このリポジトリのページだけ）
ipcMain.handle('bpm:openUrl', (_e, url: string) => { if (String(url).startsWith('https://github.com/blktama/backlog-pm/')) openExternal(String(url)) })
ipcMain.handle('bpm:addSpace', (_e, url: string, key: string) => addSpace(String(url), String(key)))
ipcMain.handle('bpm:removeSpace', (_e, origin: string) => removeSpace(String(origin)))
// 出力（保存先はユーザーが選ぶ。開く・表示はこのアプリで保存したファイルだけ）
ipcMain.handle('bpm:saveFile', (e, name: string, kind: string, data: unknown) =>
  (kind === 'html' || kind === 'xlsx' || (kind === 'json' && typeof data === 'string' && data.length < 8 * 1024 * 1024)) && (typeof data === 'string' || data instanceof Uint8Array)
    ? saveFile(BrowserWindow.fromWebContents(e.sender), String(name), kind, data)
    : null)
ipcMain.handle('bpm:render', (e, name: string, kind: string, html: unknown) =>
  (kind === 'pdf' || kind === 'png') && typeof html === 'string' && html.length < 64 * 1024 * 1024
    ? renderFile(BrowserWindow.fromWebContents(e.sender), String(name), kind, html)
    : null)
ipcMain.handle('bpm:openFile', (_e, path: string) => openFile(String(path)))
ipcMain.handle('bpm:showFile', (_e, path: string) => showFile(String(path)))
ipcMain.handle('bpm:fontData', (_e, urls: unknown) =>
  fontData(Array.isArray(urls) ? urls.map(String) : [], join(__dirname, '../renderer'), DEV_URL))
ipcMain.handle('bpm:api', (_e, origin: string, method, path: string, query, form) => {
  // 画面から書き込めるのは課題の更新・追加と、マイルストーンの追加・更新・削除だけ。項目と値の形は writes.ts で確かめる
  // （画面側に不具合があっても他を書き換えないように）
  const q = query && typeof query === 'object' ? query : {}
  if (method === 'DELETE') {
    if (!versionDeleteAllowed(String(path), form)) return { ok: false, error: { kind: 'input', message: '書き込めない内容です' } }
    return api(String(origin), 'DELETE', String(path), {})
  }
  if (method === 'PATCH' || method === 'POST') {
    const ok = method === 'PATCH'
      ? patchAllowed(String(path), form) || versionPatchAllowed(String(path), form)
      : postAllowed(String(path), form) || versionPostAllowed(String(path), form)
    if (!ok) return { ok: false, error: { kind: 'input', message: '書き込めない内容です' } }
    return api(String(origin), method, String(path), {}, form)
  }
  return api(String(origin), 'GET', String(path), q)
})

// AI相談（ChatGPTプラン）。トークンはメインプロセスの中だけ。デモでは使わない
ipcMain.handle('bpm:aiStatus', () => aiStatus(DEMO))
ipcMain.handle('bpm:aiSignIn', (_e, consent: unknown) => (DEMO ? { ok: false, message: 'デモでは使えません' } : aiSignIn(consent === true)))
ipcMain.handle('bpm:aiSignInCancel', () => aiSignInCancel())
ipcMain.handle('bpm:aiCheck', () => (DEMO ? aiStatus(DEMO) : aiCheck()))
ipcMain.handle('bpm:aiSignOut', () => aiSignOut())
ipcMain.handle('bpm:aiSetModel', (_e, slug: unknown) => aiSetModel(String(slug)))
ipcMain.handle('bpm:aiWelcomed', () => aiWelcomed())
ipcMain.handle('bpm:aiRespond', (e, req: unknown) =>
  DEMO ? { ok: false, error: { code: 'demo', message: 'デモでは使えません' } } : aiRespond(req, (id, s) => { if (!e.sender.isDestroyed()) e.sender.send('bpm:aiDelta', id, s) }))
ipcMain.handle('bpm:aiCancel', (_e, id: unknown) => aiCancel(String(id)))
ipcMain.handle('bpm:aiUsage', () => openExternal(USAGE_URL))

// Windowsは標準のタイトルバーのみ使い、ファイル／編集などのメニューバーは出さない。
// Macはメニューが無いとCommand+C／V／Q等が効かないため、最小限のメニュー（アプリ・編集・ウインドウ）だけ置く
Menu.setApplicationMenu(process.platform === 'darwin'
  ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
  : null)

// 二重起動は既存のウィンドウを前面に出すだけにする（同じ設定ファイルを取り合わないように）
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (w) {
      if (w.isMinimized()) w.restore()
      w.focus()
    }
  })
  app.whenReady().then(createWindow)
  // Macは赤いボタンで閉じてもアプリは残し、Dockから開き直せるようにする（Macの作法）
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow() })
}
