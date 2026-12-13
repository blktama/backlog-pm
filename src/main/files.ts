// 出力したファイルの保存・表示（メインプロセス側）。画面から開けるのは、このアプリが保存したファイルだけ
import { app, BrowserWindow, dialog, shell } from 'electron'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute, extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const KINDS = {
  html: { name: 'HTMLファイル', ext: 'html' },
  xlsx: { name: 'Excelブック', ext: 'xlsx' },
  pdf: { name: 'PDF', ext: 'pdf' },
  png: { name: 'PNG画像', ext: 'png' },
  json: { name: 'Backlog PM 設定ファイル', ext: 'json' }
} as const
export type FileKind = keyof typeof KINDS

/** このアプリで保存したファイル（開く・フォルダを表示の対象） */
const saved = new Set<string>()

/** ファイル名に使えない文字を置き換える（Windows） */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120)

export async function saveFile(win: BrowserWindow | null, name: string, kind: FileKind, data: string | Uint8Array): Promise<string | null> {
  const k = KINDS[kind]
  if (!k) return null
  const opts = {
    defaultPath: join(app.getPath('downloads'), `${safeName(name)}.${k.ext}`),
    filters: [{ name: k.name, extensions: [k.ext] }]
  }
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (r.canceled || !r.filePath) return null
  // 拡張子を消されたときは付け直す
  const path = extname(r.filePath).toLowerCase() === `.${k.ext}` ? r.filePath : `${r.filePath}.${k.ext}`
  await writeFile(path, typeof data === 'string' ? data : Buffer.from(data))
  saved.add(path)
  return path
}

export function openFile(path: string): void {
  if (saved.has(path)) void shell.openPath(path)
}

export function showFile(path: string): void {
  if (saved.has(path)) shell.showItemInFolder(path)
}

/**
 * 画面が使っているフォントのファイルを base64 で返す（HTMLに埋め込むため）。
 * 読めるのはアプリに同梱した .woff2 だけ（開発中は手元の開発サーバーからも）
 */
export async function fontData(urls: string[], root: string, devUrl?: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const url of urls.slice(0, 200)) {
    try {
      const u = new URL(url)
      if (!u.pathname.endsWith('.woff2')) continue
      if (u.protocol === 'file:') {
        const p = fileURLToPath(u)
        const rel = relative(root, p)
        if (rel.startsWith('..') || isAbsolute(rel)) continue
        out[url] = (await readFile(p)).toString('base64')
      } else if (devUrl && u.origin === new URL(devUrl).origin) {
        const res = await fetch(u)
        if (res.ok) out[url] = Buffer.from(await res.arrayBuffer()).toString('base64')
      }
    } catch {
      // 読めないフォントは埋め込まない（その文字はOSのフォントで表示される）
    }
  }
  return out
}

/**
 * 出力したHTML（このアプリが作ったもの）を見えないウィンドウで開き、PDFか画像にして保存する。
 * そのウィンドウはページ移動・新しいウィンドウ・外への通信をしない（大きさを測るためだけにスクリプトは動かす）
 */
export async function renderFile(win: BrowserWindow | null, name: string, kind: 'pdf' | 'png', html: string): Promise<string | null> {
  let dir: string | null = null
  let off: BrowserWindow | null = null
  try {
    dir = await mkdtemp(join(tmpdir(), 'bpm-'))
    const file = join(dir, 'out.html')
    // 呼び出しごとに別の保存しないセッション（persist: なし）を使う。同時に出力しても互いの読み込みを止めないように
    off = new BrowserWindow({ show: false, width: 1600, height: 400, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, partition: `bpm-render-${randomUUID()}` } })
    off.webContents.on('will-navigate', e => e.preventDefault())
    off.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    // 読み込むのはこの一時ファイルとそこに埋め込んだもの（data:）だけ。ほかのファイルや外への通信は止める
    const self = pathToFileURL(file).href
    off.webContents.session.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(d.url === self || d.url.startsWith('data:')) }))
    await writeFile(file, html)
    await off.loadFile(file)
    // 画面では枠の中でスクロールさせている部分も、全部広げて描く（切れないように）
    await off.webContents.insertCSS(`html,body{height:auto!important;overflow:visible!important}
      .app{height:auto!important;min-height:0!important;display:block!important}
      .main{height:auto!important;overflow:visible!important}
      .mpwrap,.gscroll{overflow:visible!important;flex:none!important}`)
    const size = (await off.webContents.executeJavaScript(
      `document.fonts.ready.then(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])`
    )) as [number, number]
    const w = Math.min(3000, Math.max(800, Math.ceil(size[0]))), h = Math.min(6000, Math.max(400, Math.ceil(size[1])))
    off.setContentSize(w, h)
    await new Promise(r => setTimeout(r, 300))
    let data: Buffer
    if (kind === 'pdf') {
      // A3横（1587×1122px）から余白（0.25インチ×2）を引いた範囲の1枚に収まるよう縮める
      const scale = Math.max(0.1, Math.min(1, 1535 / w, 1070 / h))
      data = await off.webContents.printToPDF({ landscape: true, printBackground: true, pageSize: 'A3', margins: { top: 0.25, bottom: 0.25, left: 0.25, right: 0.25 }, scale })
    } else {
      data = (await off.webContents.capturePage()).toPNG()
    }
    return await saveFile(win, name, kind, data)
  } finally {
    off?.destroy()
    if (dir) void rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
