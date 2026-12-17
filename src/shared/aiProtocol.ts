// Sign in with ChatGPT（オープンソース向けのトークン共有）と Responses API の手順のうち、Electronに依らない部分。
// 公開資料（developers.openai.com/siwc/token-sharing-open-source）の手順を自前で書いている（公式の DevKit は非商用ライセンスのため使わない）
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify, type webcrypto } from 'node:crypto'
type JsonWebKey = webcrypto.JsonWebKey
import type { AiCall, AiPlan } from './ai.ts'

export const ISSUER = 'https://auth.openai.com'
export const API_BASE = 'https://api.openai.com/v1'
/** プランでAIを呼ぶのに要る権限。サインインの権限（openid など）だけでは使えない */
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct'
export const SCOPE = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`
/** 初回だけ使う、アプリを登録するための client_id（以後は発行されたIDを使う） */
export const DYNAMIC_CLIENT = 'dynamic_agent_client'
export const CALLBACK_PATH = '/auth/callback'
export const PREFERRED_PORT = 1455

export const b64url = (b: Buffer): string => b.toString('base64url')

/** PKCE（S256）の検証用の値とチャレンジ */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32))
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }
}

export const randomToken = (): string => b64url(randomBytes(24))

export interface Discovery { authorization_endpoint: string; token_endpoint: string; jwks_uri: string; revocation_endpoint?: string }

/** 設定情報（.well-known）の各URLが、発行元と同じ https のサイトにあるか（別のサイトへトークンを送らないように） */
export function checkDiscovery(d: unknown): Discovery {
  const o = (d ?? {}) as Record<string, unknown>
  const same = (k: string, need: boolean) => {
    const v = o[k]
    if (v == null && !need) return undefined
    if (typeof v !== 'string') throw new Error(`設定情報に ${k} がありません`)
    const u = new URL(v)
    if (u.origin !== ISSUER) throw new Error(`設定情報の ${k} が発行元と違うサイトです`)
    return v
  }
  if (o.issuer !== ISSUER) throw new Error('設定情報の発行元が違います')
  return { authorization_endpoint: same('authorization_endpoint', true)!, token_endpoint: same('token_endpoint', true)!, jwks_uri: same('jwks_uri', true)!, revocation_endpoint: same('revocation_endpoint', false) }
}

/** サインインの画面のURL。client_id が無ければ初回（アプリの登録）として dynamic_agent_client とアプリ名を送る */
export function authorizeUrl(endpoint: string, p: {
  clientId?: string; hostId: string; appName: string; redirectUri: string; state: string; nonce: string; challenge: string; loginHint?: string; consent?: boolean
}): string {
  const q = new URLSearchParams({
    client_id: p.clientId ?? DYNAMIC_CLIENT,
    response_type: 'code',
    redirect_uri: p.redirectUri,
    scope: SCOPE,
    resource: API_BASE,
    state: p.state,
    nonce: p.nonce,
    code_challenge_method: 'S256',
    code_challenge: p.challenge,
    ext_agent_host_id: p.hostId
  })
  if (!p.clientId) q.set('agent_name_hint', p.appName)
  if (p.loginHint) q.set('login_hint', p.loginHint)
  if (p.consent) q.set('prompt', 'consent')
  return `${endpoint}?${q}`
}

const sameText = (a: string, b: string): boolean => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export type Callback =
  | { ok: true; code: string; clientId: string }
  | { ok: false; message: string; denied?: boolean }

/** 戻り先に届いたクエリを確かめる（state、発行された client_id） */
export function parseCallback(q: URLSearchParams, state: string, savedClientId?: string): Callback {
  const st = q.get('state') ?? ''
  if (!sameText(st, state)) return { ok: false, message: 'サインインの応答を確かめられませんでした（state が違います）' }
  const err = q.get('error')
  if (err) return { ok: false, denied: err === 'access_denied', message: err === 'access_denied' ? 'ChatGPTでの許可がされませんでした' : `サインインできませんでした（${err}）` }
  const code = q.get('code')
  if (!code) return { ok: false, message: 'サインインの応答にコードがありません' }
  const issued = q.get('client_id') ?? savedClientId
  if (!issued) return { ok: false, message: 'アプリの登録が終わっていません（client_id が返りませんでした）' }
  if (issued === DYNAMIC_CLIENT || !/^[A-Za-z0-9_-]{1,200}$/.test(issued)) return { ok: false, message: '返ってきた client_id が正しくありません' }
  if (savedClientId && issued !== savedClientId) return { ok: false, message: '前回と違う client_id が返りました' }
  return { ok: true, code, clientId: issued }
}

export interface TokenSet { access: string; refresh: string; idToken?: string; expiresAt: number; scopes: string[] }

/** トークンの応答を確かめる（Bearer、有効期限）。scope が無ければ前の権限を引き継ぐ */
export function parseTokens(j: unknown, now: number, prev?: TokenSet): TokenSet {
  const o = (j ?? {}) as Record<string, unknown>
  if (typeof o.access_token !== 'string' || !o.access_token) throw new Error('トークンの応答に access_token がありません')
  if (typeof o.token_type === 'string' && o.token_type.toLowerCase() !== 'bearer') throw new Error('トークンの種類が違います')
  const refresh = typeof o.refresh_token === 'string' && o.refresh_token ? o.refresh_token : prev?.refresh
  if (!refresh) throw new Error('トークンの応答に refresh_token がありません')
  const exp = typeof o.expires_in === 'number' && o.expires_in > 0 ? o.expires_in : 3600
  return {
    access: o.access_token,
    refresh,
    idToken: typeof o.id_token === 'string' ? o.id_token : prev?.idToken,
    expiresAt: now + exp * 1000,
    scopes: typeof o.scope === 'string' ? o.scope.split(/\s+/).filter(Boolean) : prev?.scopes ?? []
  }
}

/** 更新に失敗して、サインインし直すしかないエラー */
export const TERMINAL_REFRESH = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'])

const part = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as Record<string, unknown>

/** ID トークンを確かめる（RS256 の署名、発行元、宛先、期限、nonce）。本人の識別子（sub）とメール・名前を返す */
export function verifyIdToken(token: string, keys: JsonWebKey[], p: { clientId: string; nonce: string; now: number }): { sub: string; email?: string; name?: string } {
  const [h, b, s] = token.split('.')
  if (!h || !b || !s) throw new Error('ID トークンの形が違います')
  const head = part(h), body = part(b)
  if (head.alg !== 'RS256') throw new Error('ID トークンの署名方式が違います')
  const jwk = keys.find(k => (k as { kid?: string }).kid === head.kid) ?? (keys.length === 1 ? keys[0] : undefined)
  if (!jwk) throw new Error('ID トークンの鍵が見つかりません')
  const ok = verify('RSA-SHA256', Buffer.from(`${h}.${b}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'))
  if (!ok) throw new Error('ID トークンの署名を確かめられません')
  const aud = Array.isArray(body.aud) ? body.aud : [body.aud]
  const sec = p.now / 1000
  if (body.iss !== ISSUER) throw new Error('ID トークンの発行元が違います')
  if (!aud.includes(p.clientId)) throw new Error('ID トークンの宛先が違います')
  if (typeof body.azp === 'string' && aud.length > 1 && body.azp !== p.clientId) throw new Error('ID トークンの宛先が違います')
  if (typeof body.exp !== 'number' || body.exp < sec - 5) throw new Error('ID トークンの期限が切れています')
  if (body.nonce !== p.nonce) throw new Error('ID トークンの nonce が違います')
  if (typeof body.sub !== 'string' || !body.sub) throw new Error('ID トークンに sub がありません')
  return { sub: body.sub, email: typeof body.email === 'string' ? body.email : undefined, name: typeof body.name === 'string' ? body.name : undefined }
}

/** モデル一覧の応答（visibility が list のものだけ、並びはそのまま） */
export function parseModels(j: unknown): { slug: string; name: string }[] {
  const list = (j as { models?: unknown })?.models
  if (!Array.isArray(list)) throw new Error('モデルの一覧を読めませんでした')
  return list.flatMap(m => {
    const o = m as Record<string, unknown>
    if (o.visibility !== 'list' || typeof o.slug !== 'string' || !o.slug) return []
    return [{ slug: o.slug, name: typeof o.display_name === 'string' && o.display_name ? o.display_name : o.slug }]
  })
}

/** エラーの応答（HTTPの状態と本文）を、プランで使えるかの状態と利用者向けの文にする */
export function planError(status: number, body: unknown): { code: string; message: string; plan: AiPlan } {
  const o = (body ?? {}) as Record<string, unknown>
  const e = (o.error ?? {}) as Record<string, unknown>
  const code = typeof e.code === 'string' ? e.code : typeof o.detail === 'string' ? 'detail' : `http_${status}`
  const detail = typeof e.message === 'string' ? e.message : typeof o.detail === 'string' ? o.detail : ''
  const m = (plan: AiPlan, message: string) => ({ code, message: detail && plan !== 'ok' ? `${message}（${detail}）` : message, plan })
  switch (code) {
    case 'subscription_sharing_user_not_eligible': return m('not_eligible', 'このアカウント（プラン・ワークスペース・地域）では、ChatGPTプランでAIを使えません。会社のワークスペースは管理者の許可が要ります')
    case 'subscription_sharing_usage_limit_exceeded': return m('limit', 'ChatGPTプランの利用の上限に達しました。「利用状況を管理」で確かめてください')
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable': return m('unavailable', 'ChatGPTのAIが一時的に使えません。少し待ってからもう一度試してください')
    case 'subscription_sharing_invalid_user': return m('error', 'ChatGPTのサインインが無効になりました。サインインし直してください')
    case 'subscription_sharing_unsupported_capability': return m('error', `使えない機能を指定しました（${String(e.param ?? '')}）`)
    case 'chatpass_v2_scope_not_authorized':
    case 'chatpass_v2_invalid_authorization_context': return m('no_scope', 'ChatGPTプランの利用が許可されていません。サインインし直して、プランの利用を許可してください')
  }
  if (status === 401) return m('error', 'ChatGPTのサインインが受け付けられませんでした。サインインし直してください')
  if (status === 403) return m('not_eligible', 'このアカウントでは使えません（プラン・地域・ワークスペースの方針）')
  if (status === 429) return m('limit', '利用の上限に達しました')
  if (status >= 500) return m('unavailable', 'ChatGPTのAIが一時的に使えません')
  return m('error', `AIを呼べませんでした（${status}）`)
}

/**
 * Responses API のストリーム（SSE）を少しずつ読む。文字の断片は onDelta へ、終わったら出力（文と関数の呼び出し）を返す。
 * response.completed が来ないまま終われば失敗
 */
export class SseReader {
  private buf = ''
  done: { text: string; calls: AiCall[] } | null = null
  failure: { code: string; message: string } | null = null
  private onDelta: (s: string) => void
  constructor(onDelta: (s: string) => void) {
    this.onDelta = onDelta
  }

  push(chunk: string): void {
    // 改行は CRLF・CR でも来うるので LF にそろえる（末尾の CR は次の断片の LF と組むかもしれないので残す）
    const raw = this.buf + chunk
    const tail = raw.endsWith('\r') ? '\r' : ''
    this.buf = (tail ? raw.slice(0, -1) : raw).replace(/\r\n?/g, '\n') + tail
    for (let i = this.buf.indexOf('\n\n'); i >= 0; i = this.buf.indexOf('\n\n')) {
      const block = this.buf.slice(0, i)
      this.buf = this.buf.slice(i + 2)
      const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n')
      if (!data || data === '[DONE]') continue
      let ev: Record<string, unknown>
      try {
        ev = JSON.parse(data)
      } catch {
        continue
      }
      this.event(ev)
    }
  }

  private event(ev: Record<string, unknown>): void {
    const t = ev.type
    if (t === 'response.output_text.delta' && typeof ev.delta === 'string') this.onDelta(ev.delta)
    else if (t === 'response.completed') this.done = outputOf(ev.response)
    else if (t === 'response.failed') {
      const e = ((ev.response as Record<string, unknown>)?.error ?? {}) as Record<string, unknown>
      this.failure = { code: String(e.code ?? 'response_failed'), message: String(e.message ?? 'AIの応答が失敗しました') }
    } else if (t === 'response.incomplete') this.failure = { code: 'response_incomplete', message: 'AIの応答が途中で終わりました' }
    else if (t === 'error') this.failure = { code: String(ev.code ?? 'error'), message: String(ev.message ?? 'AIの応答でエラーが起きました') }
  }
}

/** 完了した応答の output から、文と関数の呼び出しを取り出す */
export function outputOf(resp: unknown): { text: string; calls: AiCall[] } {
  const out = ((resp as Record<string, unknown>)?.output ?? []) as Record<string, unknown>[]
  let text = ''
  const calls: AiCall[] = []
  for (const o of Array.isArray(out) ? out : []) {
    if (o.type === 'message' && Array.isArray(o.content)) {
      for (const c of o.content as Record<string, unknown>[]) if (c.type === 'output_text' && typeof c.text === 'string') text += c.text
    } else if (o.type === 'function_call' && typeof o.call_id === 'string' && typeof o.name === 'string') {
      calls.push({ call_id: o.call_id, name: o.name, arguments: typeof o.arguments === 'string' ? o.arguments : '{}' })
    }
  }
  return { text, calls }
}
