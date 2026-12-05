// 出力したファイルの保存・表示（メインプロセス側）。画面から開けるのは、このアプリが保存したファイルだけ
import { app, BrowserWindow, dialog, shell } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join, relative, isAbsolute, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const KINDS = {
  html: { name: 'HTMLファイル', ext: 'html' },
  xlsx: { name: 'Excelブック', ext: 'xlsx' }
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
