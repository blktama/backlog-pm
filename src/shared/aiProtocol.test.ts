import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { authorizeUrl, checkDiscovery, DYNAMIC_CLIENT, outputOf, parseCallback, parseModels, parseTokens, pkce, planError, SseReader, verifyIdToken } from './aiProtocol.ts'

test('サインインのURL：初回はアプリを登録し、2回目からは発行されたIDを使う', () => {
  const base = { hostId: 'urn:uuid:x', appName: 'Backlog PM', redirectUri: 'http://127.0.0.1:1455/auth/callback', state: 's', nonce: 'n', challenge: 'c' }
  const first = new URL(authorizeUrl('https://auth.openai.com/api/accounts/authorize', base))
  assert.equal(first.searchParams.get('client_id'), DYNAMIC_CLIENT)
  assert.equal(first.searchParams.get('agent_name_hint'), 'Backlog PM')
  assert.match(first.searchParams.get('scope')!, /chatgpt\.tokens\.use\.direct/)
  assert.equal(first.searchParams.get('resource'), 'https://api.openai.com/v1')
  assert.equal(first.searchParams.get('code_challenge_method'), 'S256')
  const again = new URL(authorizeUrl('https://auth.openai.com/api/accounts/authorize', { ...base, clientId: 'oaiapp_1' }))
  assert.equal(again.searchParams.get('client_id'), 'oaiapp_1')
  assert.equal(again.searchParams.get('agent_name_hint'), null)
  const { verifier, challenge } = pkce()
  assert.ok(verifier.length >= 43 && challenge.length === 43)
})

test('戻り先のクエリ：state・client_id を確かめる', () => {
  const q = (o: Record<string, string>) => new URLSearchParams(o)
  assert.deepEqual(parseCallback(q({ state: 's', code: 'c', client_id: 'oaiapp_1' }), 's'), { ok: true, code: 'c', clientId: 'oaiapp_1' })
  assert.equal(parseCallback(q({ state: 'x', code: 'c', client_id: 'oaiapp_1' }), 's').ok, false)
  assert.equal(parseCallback(q({ state: 's', code: 'c' }), 's').ok, false)
  assert.equal(parseCallback(q({ state: 's', code: 'c', client_id: DYNAMIC_CLIENT }), 's').ok, false)
  assert.equal(parseCallback(q({ state: 's', code: 'c', client_id: 'oaiapp_2' }), 's', 'oaiapp_1').ok, false)
  assert.equal(parseCallback(q({ state: 's', code: 'c' }), 's', 'oaiapp_1').ok, true)
  const denied = parseCallback(q({ state: 's', error: 'access_denied' }), 's')
  assert.ok(!denied.ok && denied.denied)
})

test('設定情報：発行元と違うサイトのURLは断る', () => {
  const ok = { issuer: 'https://auth.openai.com', authorization_endpoint: 'https://auth.openai.com/a', token_endpoint: 'https://auth.openai.com/t', jwks_uri: 'https://auth.openai.com/j' }
  assert.equal(checkDiscovery(ok).token_endpoint, 'https://auth.openai.com/t')
  assert.throws(() => checkDiscovery({ ...ok, token_endpoint: 'https://evil.example/t' }))
  assert.throws(() => checkDiscovery({ ...ok, issuer: 'https://evil.example' }))
})

test('トークン：権限が無ければ空、更新で refresh が無ければ前のを使う', () => {
  const t = parseTokens({ access_token: 'a', refresh_token: 'r', token_type: 'Bearer', expires_in: 3600, scope: 'openid chatgpt.tokens.use.direct' }, 0)
  assert.equal(t.expiresAt, 3600_000)
  assert.deepEqual(t.scopes, ['openid', 'chatgpt.tokens.use.direct'])
  const n = parseTokens({ access_token: 'b', token_type: 'bearer' }, 0, t)
  assert.equal(n.refresh, 'r')
  assert.deepEqual(n.scopes, t.scopes)
  assert.throws(() => parseTokens({ access_token: 'a', refresh_token: 'r', token_type: 'mac' }, 0))
})

test('ID トークン：署名・宛先・nonce・期限', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' }
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const make = (body: object) => {
    const h = enc({ alg: 'RS256', kid: 'k1' }), b = enc(body)
    return `${h}.${b}.${sign('RSA-SHA256', Buffer.from(`${h}.${b}`), privateKey).toString('base64url')}`
  }
  const now = 1_000_000_000_000
  const good = { iss: 'https://auth.openai.com', aud: 'oaiapp_1', exp: now / 1000 + 60, iat: now / 1000, sub: 'u1', nonce: 'n', email: 'a@example.com' }
  assert.equal(verifyIdToken(make(good), [jwk], { clientId: 'oaiapp_1', nonce: 'n', now }).sub, 'u1')
  assert.throws(() => verifyIdToken(make({ ...good, aud: 'other' }), [jwk], { clientId: 'oaiapp_1', nonce: 'n', now }))
  assert.throws(() => verifyIdToken(make({ ...good, nonce: 'x' }), [jwk], { clientId: 'oaiapp_1', nonce: 'n', now }))
  assert.throws(() => verifyIdToken(make({ ...good, exp: now / 1000 - 60 }), [jwk], { clientId: 'oaiapp_1', nonce: 'n', now }))
  const t = make(good)
  assert.throws(() => verifyIdToken(t.slice(0, -4) + 'AAAA', [jwk], { clientId: 'oaiapp_1', nonce: 'n', now }))
})

test('モデル一覧・プランのエラー', () => {
  assert.deepEqual(parseModels({ models: [{ slug: 'a', display_name: 'A', visibility: 'list' }, { slug: 'b', visibility: 'hide' }] }), [{ slug: 'a', name: 'A' }])
  assert.throws(() => parseModels({}))
  assert.equal(planError(403, { error: { code: 'subscription_sharing_user_not_eligible' } }).plan, 'not_eligible')
  assert.equal(planError(429, { error: { code: 'subscription_sharing_usage_limit_exceeded' } }).plan, 'limit')
  assert.equal(planError(503, { detail: 'routing' }).plan, 'unavailable')
  assert.equal(planError(403, { error: { code: 'chatpass_v2_scope_not_authorized' } }).plan, 'no_scope')
})

test('ストリーム：文字の断片と、関数の呼び出し、失敗', () => {
  let got = ''
  const r = new SseReader(s => { got += s })
  r.push('event: x\ndata: {"type":"response.output_text.delta","delta":"こん"}\n\ndata: {"type":"response.output_text.de')
  r.push('lta","delta":"にちは"}\n\n')
  r.push(`data: ${JSON.stringify({ type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'こんにちは' }] }, { type: 'function_call', call_id: 'c1', name: 'workload', arguments: '{"from":"2027-01-01"}' }] } })}\n\n`)
  assert.equal(got, 'こんにちは')
  assert.deepEqual(r.done, { text: 'こんにちは', calls: [{ call_id: 'c1', name: 'workload', arguments: '{"from":"2027-01-01"}' }] })
  const f = new SseReader(() => {})
  f.push('data: {"type":"response.incomplete","response":{}}\n\n')
  assert.equal(f.failure?.code, 'response_incomplete')
  assert.equal(f.done, null)
  assert.deepEqual(outputOf({}), { text: '', calls: [] })
})

test('ストリーム：CRLF の改行でも読める（断片の境目で CR と LF が分かれても）', () => {
  let got = ''
  const r = new SseReader(s => { got += s })
  r.push('data: {"type":"response.output_text.delta","delta":"あ"}\r')
  r.push('\n\r\ndata: {"type":"response.completed","response":{"output":[]}}\r\n\r\n')
  assert.equal(got, 'あ')
  assert.deepEqual(r.done, { text: '', calls: [] })
})
