// AI相談：ChatGPTプランでAIを呼ぶ（メインプロセス側）。
// トークンはこのプロセスの中だけで扱い、OS の暗号化（safeStorage）で userData/ai.json にしまう。画面には渡さない。
// 送り先は OpenAI の認証（auth.openai.com）と API（api.openai.com）だけ
import { app, safeStorage, shell } from 'electron'
import { createServer, type Server } from 'node:http'
import { randomUUID, type webcrypto } from 'node:crypto'
type JsonWebKey = webcrypto.JsonWebKey
import { readFileSync, writeFileSync, renameSync, mkdirSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import type { AiItem, AiModel, AiPlan, AiRequest, AiResult, AiStatus, AiTool } from '../shared/ai'
import {
  API_BASE, CALLBACK_PATH, ISSUER, PLAN_SCOPE, PREFERRED_PORT, SseReader, TERMINAL_REFRESH, authorizeUrl, checkDiscovery,
  parseCallback, parseModels, parseTokens, pkce, planError, randomToken, verifyIdToken, type Discovery, type TokenSet
} from '../shared/aiProtocol'

const APP_NAME = 'Backlog PM'
/** 1回の問い合わせの待ち時間の上限 */
const DEADLINE = 180_000
/** サインインの画面からの戻りを待つ時間 */
const SIGNIN_WAIT = 5 * 60_000

interface Stored {
  /** このPCのアプリを表す識別子（認証情報ではない。個人を表す値は入れない） */
  hostId: string
  /** 初回のサインインで発行された client_id（以後ずっと使う） */
  clientId?: string
  sub?: string
  email?: string
  name?: string
  plan?: AiPlan
  planMessage?: string
  models?: AiModel[]
  model?: string
  checkedAt?: number
  welcomed?: boolean
  /** トークン（暗号化して base64） */
  tok?: string
}

const file = () => join(app.getPath('userData'), 'ai.json')

function load(): Stored {
  try {
    const v = JSON.parse(readFileSync(file(), 'utf8')) as Stored
    if (typeof v?.hostId === 'string') return v
  } catch {
    // 無ければ作る
  }
  return { hostId: `urn:uuid:${randomUUID()}` }
}

function save(s: Stored): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const tmp = file() + '.tmp'
  writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 })
  renameSync(tmp, file())
  try {
    chmodSync(file(), 0o600)
  } catch {
    // Windows では効かない（ユーザーのフォルダの中なので可）
  }
}

let mem: TokenSet | null = null

function tokens(s: Stored): TokenSet | null {
  if (mem) return mem
  if (!s.tok || !safeStorage.isEncryptionAvailable()) return null
  try {
    mem = JSON.parse(safeStorage.decryptString(Buffer.from(s.tok, 'base64'))) as TokenSet
  } catch {
    mem = null
  }
  return mem
}

function putTokens(s: Stored, t: TokenSet | null): Stored {
  mem = t
  const next = { ...s, tok: t ? safeStorage.encryptString(JSON.stringify(t)).toString('base64') : undefined }
  save(next)
  return next
}

export function aiStatus(demo: boolean): AiStatus {
  const s = load()
  const available = !demo && safeStorage.isEncryptionAvailable()
  const t = available ? tokens(s) : null
  return {
    available,
    signedIn: !!t,
    email: t ? s.email : undefined,
    name: t ? s.name : undefined,
    plan: t ? s.plan ?? 'unchecked' : 'unchecked',
    planMessage: t ? s.planMessage : undefined,
    models: t ? s.models ?? [] : [],
    model: s.model,
    checkedAt: t ? s.checkedAt : undefined,
    welcomed: !!s.welcomed
  }
}

let disco: Discovery | null = null
async function discovery(): Promise<Discovery> {
  if (disco) return disco
  const r = await fetch(`${ISSUER}/.well-known/openid-configuration`, { redirect: 'error' })
  if (!r.ok) throw new Error(`OpenAIの設定情報を読めませんでした（${r.status}）`)
  disco = checkDiscovery(await r.json())
  return disco
}

async function form(url: string, body: Record<string, string>): Promise<{ status: number; json: unknown }> {
  const r = await fetch(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(body) })
  let json: unknown = null
  try {
    json = await r.json()
  } catch {
    // 本文なし
  }
  return { status: r.status, json }
}

// ───── サインイン ─────

let pending: { server: Server; timer: NodeJS.Timeout; finish: (r: { ok: true } | { ok: false; message: string }) => void } | null = null

function listen(server: Server): Promise<number> {
  const tryPort = (port: number) => new Promise<number>((resolve, reject) => {
    const onErr = (e: NodeJS.ErrnoException) => { server.off('listening', onOk); reject(e) }
    const onOk = () => { server.off('error', onErr); resolve((server.address() as { port: number }).port) }
    server.once('error', onErr)
    server.once('listening', onOk)
    server.listen(port, '127.0.0.1')
  })
  // 決まったポートが使われていれば、空いているポートで受ける（戻り先はポートだけが変わってよい）
  return tryPort(PREFERRED_PORT).catch(() => tryPort(0))
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(title)}</title><body style="font-family:system-ui,sans-serif;padding:48px;color:#222"><h2>${esc(title)}</h2><p>${esc(body)}</p></body>`

/** ブラウザでサインインしてもらう。終わるか、やめるか、時間切れで返る */
export async function aiSignIn(consent = false): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, message: 'このPCではトークンを安全に保存できないため、AIの接続は使えません' }
  aiSignInCancel()
  let d: Discovery
  try {
    d = await discovery()
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
  const s = load()
  const { verifier, challenge } = pkce()
  const state = randomToken(), nonce = randomToken()
  return new Promise(resolve => {
    let redirectUri = ''
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (u.pathname !== CALLBACK_PATH) { res.writeHead(404).end(); return }
      const html = { 'content-type': 'text/html; charset=utf-8' }
      // state が違う問い合わせは、ほかから来たものとして断るだけ（進行中のサインインは続ける）
      if (u.searchParams.get('state') !== state) { res.writeHead(400, html).end(page('受け付けられません', 'このページは Backlog PM のサインインのものではありません。')); return }
      if (handled) { res.writeHead(409, html).end(page('処理中です', 'Backlog PM に戻ってください。')); return }
      handled = true
      const cb = parseCallback(u.searchParams, state, s.clientId)
      if (!cb.ok) {
        res.writeHead(400, html).end(page('サインインできませんでした', `${cb.message}。Backlog PM に戻ってください。`))
        finish({ ok: false, message: cb.message })
        return
      }
      // トークンを受け取って確かめ終わってから、ブラウザに結果を返す
      exchange(d, cb.code, cb.clientId, verifier, redirectUri, nonce, () => pending?.server === server).then(r => {
        res.writeHead(200, html).end(page('サインインしました', 'Backlog PM に戻ってください。このページは閉じてかまいません。'))
        finish(r)
      }, e => {
        const message = e instanceof Error ? e.message : String(e)
        res.writeHead(400, html).end(page('サインインできませんでした', `${message}。Backlog PM に戻ってください。`))
        finish({ ok: false, message })
      })
    })
    let handled = false
    const finish = (r: { ok: true } | { ok: false; message: string }) => {
      if (!pending || pending.server !== server) return
      clearTimeout(pending.timer)
      pending = null
      server.close()
      resolve(r)
    }
    const timer = setTimeout(() => finish({ ok: false, message: 'サインインが時間内に終わりませんでした' }), SIGNIN_WAIT)
    pending = { server, timer, finish }
    listen(server).then(port => {
      redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`
      const url = authorizeUrl(d.authorization_endpoint, { clientId: s.clientId, hostId: s.hostId, appName: APP_NAME, redirectUri, state, nonce, challenge, loginHint: s.email, consent })
      shell.openExternal(url)
    }, e => finish({ ok: false, message: `サインインの戻り先を開けませんでした（${e instanceof Error ? e.message : e}）` }))
  })
}

export function aiSignInCancel(): void {
  pending?.finish({ ok: false, message: 'サインインをやめました' })
}

async function exchange(d: Discovery, code: string, clientId: string, verifier: string, redirectUri: string, nonce: string, alive: () => boolean): Promise<{ ok: true }> {
  const r = await form(d.token_endpoint, { grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri, resource: API_BASE })
  if (r.status !== 200) throw new Error(`トークンを受け取れませんでした（${r.status}）`)
  const t = parseTokens(r.json, Date.now())
  if (!t.idToken) throw new Error('ID トークンが返りませんでした')
  const jw = await fetch(d.jwks_uri, { redirect: 'error' })
  const keys = ((await jw.json()) as { keys?: JsonWebKey[] }).keys ?? []
  const who = verifyIdToken(t.idToken, keys, { clientId, nonce, now: Date.now() })
  // 待っている間にやめた・時間切れになったら保存しない
  if (!alive()) throw new Error('サインインをやめました')
  // ブラウザを待っている間に変わったかもしれないので、保存の直前に読み直す
  const s = load()
  gen++
  // 別の人でサインインしたら、前の人の確認結果は使わない
  const other = s.sub && s.sub !== who.sub
  let next: Stored = { ...s, clientId, sub: who.sub, email: who.email, name: who.name, ...(other ? { plan: undefined, planMessage: undefined, models: undefined, model: undefined, checkedAt: undefined } : {}) }
  next = putTokens(next, t)
  // サインインできても、プランでAIを使えるとは限らない。権限が無ければ使えないと記録し、あれば実際に呼んで確かめる
  if (!t.scopes.includes(PLAN_SCOPE)) {
    save({ ...next, plan: 'no_scope', planMessage: 'ChatGPTプランの利用が許可されていません（同意の画面で外した可能性があります）', checkedAt: Date.now() })
  } else {
    await aiCheck()
  }
  return { ok: true }
}

// ───── トークンの更新（同時に走らせない） ─────

let refreshing: Promise<TokenSet | null> | null = null
/** サインイン・サインアウトのたびに増やす（更新中にサインアウトされたら、更新の結果を捨てる） */
let gen = 0

async function access(): Promise<string | null> {
  const s = load()
  const t = tokens(s)
  if (!t) return null
  if (t.expiresAt - 60_000 > Date.now()) return t.access
  if (!refreshing) {
    const g = gen
    refreshing = (async () => {
      try {
        const cur = load()
        const ct = tokens(cur)
        if (!ct || !cur.clientId) return null
        const d = await discovery()
        const r = await form(d.token_endpoint, { grant_type: 'refresh_token', client_id: cur.clientId, refresh_token: ct.refresh, resource: API_BASE })
        // 待っている間にサインアウト・別のサインインがあれば、結果は使わない
        if (g !== gen) return null
        if (r.status !== 200) {
          const code = String((r.json as { error?: unknown })?.error ?? '')
          // 使えなくなったトークンは消して、サインインし直してもらう
          if (TERMINAL_REFRESH.has(code) || r.status === 400 || r.status === 401) putTokens({ ...load(), plan: undefined, planMessage: undefined }, null)
          return null
        }
        const nt = parseTokens(r.json, Date.now(), ct)
        putTokens(load(), nt)
        return nt
      } catch {
        return null
      }
    })()
    refreshing.finally(() => { refreshing = null })
  }
  return (await refreshing)?.access ?? null
}

// ───── プランで使えるかを確かめる ─────

/** モデル一覧と、短い問い合わせで、プランでAIを使えるかを実際に確かめる */
export async function aiCheck(): Promise<AiStatus> {
  const tok = await access()
  let s = load()
  if (!tok) return aiStatus(false)
  const record = (plan: AiPlan, planMessage: string | undefined, extra: Partial<Stored> = {}) => {
    s = { ...load(), plan, planMessage, checkedAt: Date.now(), ...extra }
    save(s)
  }
  if (!(tokens(s)?.scopes ?? []).includes(PLAN_SCOPE)) {
    record('no_scope', 'ChatGPTプランの利用が許可されていません。サインインし直して、許可してください')
    return aiStatus(false)
  }
  try {
    const r = await fetch(`${API_BASE}/models`, { redirect: 'error', headers: { authorization: `Bearer ${tok}`, accept: 'application/json' } })
    const j = await r.json().catch(() => null)
    if (!r.ok) {
      const e = planError(r.status, j)
      record(e.plan, e.message)
      return aiStatus(false)
    }
    const models = parseModels(j)
    if (!models.length) {
      record('not_eligible', '使えるモデルがありません')
      return aiStatus(false)
    }
    const model = models.some(m => m.slug === s.model) ? s.model! : models[0].slug
    // サインインとモデル一覧だけでは推論が使えるとは限らないので、短い問い合わせを1回通す
    const res = await respond({ id: `check-${Date.now()}`, instructions: 'Reply with the single word OK.', input: [{ role: 'user', content: 'OK?' }], tools: [] }, () => {}, model)
    if (!res.ok) {
      record(res.error.plan ?? 'error', res.error.message, { models, model })
      return aiStatus(false)
    }
    record('ok', undefined, { models, model })
  } catch (e) {
    record('unavailable', `確かめられませんでした（${e instanceof Error ? e.message : e}）`)
  }
  return aiStatus(false)
}

export function aiSetModel(slug: string): void {
  const s = load()
  if (s.models?.some(m => m.slug === slug)) save({ ...s, model: slug })
}

export function aiWelcomed(): void {
  save({ ...load(), welcomed: true })
}

export async function aiSignOut(): Promise<void> {
  aiSignInCancel()
  gen++
  const s = load()
  const t = tokens(s)
  // 失効させてから消す（失敗しても手元からは消す）
  if (t && s.clientId) {
    try {
      const d = await discovery()
      if (d.revocation_endpoint) await form(d.revocation_endpoint, { token: t.refresh, token_type_hint: 'refresh_token', client_id: s.clientId })
    } catch {
      // 通信できなくても消す
    }
  }
  putTokens({ ...load(), plan: undefined, planMessage: undefined, checkedAt: undefined, email: undefined, name: undefined }, null)
}

// ───── 問い合わせ ─────

const running = new Map<string, AbortController>()

/** 画面から来た問い合わせの形を確かめる（決まった形の会話と関数の定義だけ送る） */
function checkRequest(r: unknown): AiRequest | null {
  const o = r as AiRequest
  if (!o || typeof o.id !== 'string' || typeof o.instructions !== 'string' || !Array.isArray(o.input) || !Array.isArray(o.tools)) return null
  if (o.input.length > 400 || o.tools.length > 20 || o.instructions.length > 20000) return null
  const items: AiItem[] = []
  for (const it of o.input as Record<string, unknown>[]) {
    if (!it || typeof it !== 'object') return null
    if ((it.role === 'user' || it.role === 'assistant' || it.role === 'developer') && typeof it.content === 'string') items.push({ role: it.role, content: it.content.slice(0, 60000) })
    else if (it.type === 'function_call' && typeof it.call_id === 'string' && typeof it.name === 'string' && typeof it.arguments === 'string') items.push({ type: 'function_call', call_id: it.call_id, name: it.name, arguments: it.arguments })
    else if (it.type === 'function_call_output' && typeof it.call_id === 'string' && typeof it.output === 'string') items.push({ type: 'function_call_output', call_id: it.call_id, output: it.output.slice(0, 60000) })
    else return null
  }
  const tools: AiTool[] = []
  for (const t of o.tools as unknown as Record<string, unknown>[]) {
    if (t.type !== 'function' || typeof t.name !== 'string' || !/^[a-z_]{1,64}$/.test(t.name) || typeof t.description !== 'string' || typeof t.parameters !== 'object' || t.parameters === null) return null
    tools.push({ type: 'function', name: t.name, description: t.description, parameters: t.parameters as Record<string, unknown> })
  }
  return { id: o.id, instructions: o.instructions, input: items, tools }
}

export async function aiRespond(raw: unknown, onDelta: (id: string, s: string) => void): Promise<AiResult> {
  const req = checkRequest(raw)
  if (!req) return { ok: false, error: { code: 'bad_request', message: '問い合わせの形が正しくありません' } }
  return respond(req, s => onDelta(req.id, s))
}

async function respond(req: AiRequest, onDelta: (s: string) => void, model = load().model): Promise<AiResult> {
  // トークンの更新を待っている間に止められても効くよう、先に登録する
  const ac = new AbortController()
  running.set(req.id, ac)
  const timer = setTimeout(() => ac.abort('timeout'), DEADLINE)
  try {
    const tok = await access()
    if (ac.signal.aborted) throw new Error('aborted')
    if (!tok) return { ok: false, error: { code: 'signed_out', message: 'ChatGPTにサインインしていません', plan: 'unchecked' } }
    if (!model) return { ok: false, error: { code: 'no_model', message: 'モデルが決まっていません。設定でChatGPTの接続を確かめてください' } }
    const body: Record<string, unknown> = { model, instructions: req.instructions, input: req.input, store: false, stream: true }
    if (req.tools.length) body.tools = req.tools
    const r = await fetch(`${API_BASE}/responses`, {
      method: 'POST', redirect: 'error', signal: ac.signal,
      headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body)
    })
    if (!r.ok || !r.body) {
      const j = await r.json().catch(() => null)
      const e = planError(r.status, j)
      // 上限・使えないなどは、状態として覚えて画面に出す
      if (e.plan === 'limit' || e.plan === 'not_eligible' || e.plan === 'no_scope') save({ ...load(), plan: e.plan, planMessage: e.message, checkedAt: Date.now() })
      return { ok: false, error: e }
    }
    const sse = new SseReader(onDelta)
    const dec = new TextDecoder()
    const reader = r.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      sse.push(dec.decode(value, { stream: true }))
      if (sse.failure || sse.done) break
    }
    // 最後のイベントの後ろに空行が無くても読む
    if (!sse.failure && !sse.done) sse.push('\n\n')
    if (sse.failure) return { ok: false, error: sse.failure }
    if (!sse.done) return { ok: false, error: { code: 'stream_interrupted', message: 'AIの応答が途中で切れました' } }
    return { ok: true, ...sse.done }
  } catch (e) {
    if (ac.signal.aborted) return { ok: false, error: { code: ac.signal.reason === 'timeout' ? 'timeout' : 'cancelled', message: ac.signal.reason === 'timeout' ? 'AIの応答が時間内に返りませんでした' : '止めました' } }
    return { ok: false, error: { code: 'net', message: `AIに接続できませんでした（${e instanceof Error ? e.message : e}）` } }
  } finally {
    clearTimeout(timer)
    running.delete(req.id)
    // 途中で抜けたときも接続を残さない
    if (!ac.signal.aborted) ac.abort('done')
  }
}

export function aiCancel(id: string): void {
  running.get(String(id))?.abort('cancel')
}
