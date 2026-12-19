// Backlog との通信と APIキーの保存（メインプロセス側）。APIキーは OS の暗号化（safeStorage）で保存し、画面には渡さない
import { app, safeStorage } from 'electron'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ApiError, ApiResult, Method, Query, Space } from '../shared/bridge'
import { encodeForm, type Form } from '../shared/writes'

interface Stored extends Space { key: string }

const file = () => join(app.getPath('userData'), 'spaces.json')

/** 復号したAPIキー（origin → キー）。このプロセスのメモリにだけ置き、毎回の読み込み・復号を省く */
const keys = new Map<string, string>()

function load(): Stored[] {
  try {
    const v = JSON.parse(readFileSync(file(), 'utf8'))
    return Array.isArray(v?.spaces) ? v.spaces : []
  } catch {
    return []
  }
}

function save(spaces: Stored[]): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  // 書きかけで落ちても壊れないよう、別名に書いてから置き換える
  const tmp = file() + '.tmp'
  writeFileSync(tmp, JSON.stringify({ spaces }, null, 2))
  renameSync(tmp, file())
}

const publicSpace = ({ key: _k, ...s }: Stored): Space => s

export function listSpaces(): Space[] {
  return load().map(publicSpace)
}

/**
 * 入力されたURLをスペースのoriginにする。
 * Backlogのドメイン（backlog.jp / backlog.com / backlogtool.com）のhttpsだけ受け付ける
 * （打ち間違いでAPIキーを別のサイトへ送らないように）。動作確認用に手元のサーバー（localhost）だけhttpも可
 */
export function normalizeOrigin(input: string): string | null {
  const s = input.trim()
  if (!s) return null
  let u: URL
  try {
    u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`)
  } catch {
    return null
  }
  // 手元のサーバーは開発中だけ（配布版では Backlog 以外へAPIキーを送らない）
  const local = !app.isPackaged && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
  if (local) return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null
  if (u.protocol !== 'https:' || u.port) return null
  return /^[a-z0-9][a-z0-9-]*\.(backlog\.jp|backlog\.com|backlogtool\.com)$/i.test(u.hostname) ? u.origin.toLowerCase() : null
}

const fail = (kind: ApiError['kind'], message: string, status?: number): ApiResult<never> => ({ ok: false, error: { kind, message, status } })

/** APIの呼び出し（APIキーはここで付ける） */
async function request<T>(origin: string, apiKey: string, method: Method, path: string, query: Query = {}, form?: Form): Promise<ApiResult<T>> {
  // 呼べるのは Backlog API v2 だけ
  if (!/^\/api\/v2\/[A-Za-z0-9_\-/.]+$/.test(path) || path.includes('..')) return fail('input', `使えないAPIです: ${path}`)
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) for (const x of v) qs.append(`${k}[]`, String(x))
    else qs.append(k, String(v))
  }
  qs.append('apiKey', apiKey)
  let res: Response
  try {
    res = await fetch(`${origin}${path}?${qs}`, {
      method,
      headers: form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
      body: form ? encodeForm(form) : undefined,
      // 転送先へ APIキーごと送らないよう、リダイレクトはたどらない
      redirect: 'error',
      signal: AbortSignal.timeout(30_000)
    })
  } catch {
    return fail('net', 'Backlogに接続できません')
  }
  if (res.ok) {
    try {
      return { ok: true, data: (await res.json()) as T }
    } catch {
      return fail('other', 'Backlogの応答を読めませんでした', res.status)
    }
  }
  let message = ''
  try {
    const body = await res.json()
    message = body?.errors?.[0]?.message ?? ''
  } catch {
    // 本文がJSONでなければ状態コードだけで判断する
  }
  const kind = res.status === 401 ? 'auth' : res.status === 403 ? 'perm' : res.status === 404 ? 'notfound' : res.status === 429 ? 'limit' : 'other'
  return fail(kind, message, res.status)
}

async function keyOf(s: Stored): Promise<string> {
  const r = await safeStorage.decryptStringAsync(Buffer.from(s.key, 'base64'))
  // 待っている間に削除・差し替えされていなければ覚えておく
  if (load().some(x => x.origin === s.origin && x.key === s.key)) keys.set(s.origin, r.result)
  // OS側の鍵が新しくなっていれば、新しい鍵で暗号化し直して保存する（失敗しても読み出せたキーは使う）
  if (r.shouldReEncrypt) {
    try {
      const enc = (await safeStorage.encryptStringAsync(r.result)).toString('base64')
      // 待っている間に削除・差し替えされていたら書き戻さない
      const all = load()
      if (all.some(x => x.origin === s.origin && x.key === s.key)) save(all.map(x => (x.origin === s.origin ? { ...x, key: enc } : x)))
    } catch {
      // 次に読み出すときにまた試す
    }
  }
  return r.result
}

async function storeKey(space: Space, key: string): Promise<void> {
  const stored: Stored = { ...space, key: (await safeStorage.encryptStringAsync(key)).toString('base64') }
  const all = load()
  const i = all.findIndex(x => x.origin === space.origin)
  // 並び順は保つ（キーの差し替えでスペースの順が変わらないように）
  save(i >= 0 ? all.map((x, j) => (j === i ? stored : x)) : [...all, stored])
  keys.set(space.origin, key)
}

export async function api<T>(origin: string, method: Method, path: string, query?: Query, form?: Form): Promise<ApiResult<T>> {
  const cached = keys.get(origin)
  if (cached) return request<T>(origin, cached, method, path, query, form)
  const s = load().find(x => x.origin === origin)
  if (!s) return fail('auth', 'スペースが登録されていません')
  let key: string
  try {
    key = await keyOf(s)
  } catch {
    return fail('auth', 'APIキーを読み出せませんでした。設定でAPIキーを入れ直してください')
  }
  return request<T>(origin, key, method, path, query, form)
}

/** スペースを追加（同じスペースならAPIキーを差し替え）。持ち主を確かめてから保存する */
export async function addSpace(url: string, apiKey: string): Promise<ApiResult<Space>> {
  const origin = normalizeOrigin(url)
  if (!origin) return fail('input', 'スペースのURLを確認してください（例：example.backlog.jp）')
  const key = apiKey.trim()
  // 英数字のほか、新しい形式（backlog_pak_… のように _ や - を含む）も通す。本物かどうかは直後の問い合わせで確かめる
  if (!/^[A-Za-z0-9_.-]{20,}$/.test(key)) return fail('input', 'APIキーの形式が正しくありません')
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return fail('other', 'このPCではAPIキーを暗号化して保存できません')
  const me = await request<{ id: number; name: string }>(origin, key, 'GET', '/api/v2/users/myself')
  if (!me.ok) return me
  const space: Space = { origin, host: new URL(origin).host, userId: me.data.id, userName: me.data.name }
  await storeKey(space, key)
  return { ok: true, data: space }
}

export function removeSpace(origin: string): void {
  keys.delete(origin)
  save(load().filter(x => x.origin !== origin))
}
