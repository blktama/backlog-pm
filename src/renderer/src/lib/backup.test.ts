import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBackup, mergeBackup, parseBackup as parse, type Backup, type Expect } from './backup.ts'

const EX: Expect = {
  demo: false,
  settings: { version: 1, init: { picked: {}, order: [], waiting: [] } },
  ui: { version: 4, minVersion: 3, init: { people: [], theme: 'light', view: null } },
  ai: { version: 1, init: { capacity: null, memberCapacity: {}, sendSummary: true } }
}
const parseBackup = (t: string) => parse(t, EX)

const A = 'https://a.backlog.jp', B = 'https://b.backlog.com', C = 'https://c.backlog.jp'
const space = (origin: string) => ({ origin, host: new URL(origin).host, userId: 1, userName: 'x' })

const file = (): Backup => buildBackup(
  [space(A), space(B)],
  { state: { picked: { [A]: [{ id: 1 }], [B]: [] }, maps: { [`${A}|1`]: { actualStart: 3 } }, order: ['P'], spacers: {}, waiting: [{ origin: C, host: 'c.backlog.jp' }] }, version: 1 },
  { state: { people: ['田中'], theme: 'dark', rail: true, sideWidth: 300, screen: { kind: 'members' } }, version: 4 },
  '0.5.6', false, new Date('2026-12-13T00:00:00Z'))

test('書き出し：APIキーは無く、このPCだけの状態と読み込み待ちは入れない', () => {
  const b = file()
  assert.deepEqual(b.spaces, [{ origin: A, host: 'a.backlog.jp' }, { origin: B, host: 'b.backlog.com' }])
  assert.equal('waiting' in b.settings.state, false)
  for (const k of ['theme', 'rail', 'sideWidth', 'screen']) assert.equal(k in b.ui.state, false)
  assert.deepEqual(b.ui.state.people, ['田中'])
  assert.equal(JSON.stringify(b).includes('apiKey'), false)
})

test('読み込み：別のアプリのファイル・新しい形式・Backlog以外のスペースは受け付けない', () => {
  assert.equal(typeof parseBackup('{'), 'string')
  assert.equal(typeof parseBackup(JSON.stringify({ app: 'other' })), 'string')
  assert.equal(typeof parseBackup(JSON.stringify({ ...file(), format: 99 })), 'string')
  const b = parseBackup(JSON.stringify({ ...file(), spaces: [{ origin: A }, { origin: 'https://evil.example.com' }, { origin: 'http://x.backlog.jp' }] }))
  assert.ok(typeof b !== 'string')
  assert.deepEqual(b.spaces, [{ origin: A, host: 'a.backlog.jp' }])
})

test('重ねる：ファイルにないスペースの設定とこのPCの画面状態は残し、未接続のスペースは読み込み待ちにする', () => {
  const b = parseBackup(JSON.stringify(file()))
  assert.ok(typeof b !== 'string')
  const cur = {
    settings: { state: { picked: { [A]: [{ id: 9 }], [C]: [{ id: 5 }] }, maps: { [`${C}|5`]: { actualEnd: 1 }, [`${A}|9`]: {} } }, version: 1 },
    ui: { state: { theme: 'light', rail: false, sideWidth: 200, screen: { kind: 'gantt' }, people: ['自分'] }, version: 4 }
  }
  const m = mergeBackup(b, cur, [A, C])
  assert.deepEqual(m.settings.state.picked, { [C]: [{ id: 5 }], [A]: [{ id: 1 }], [B]: [] })
  assert.deepEqual(m.settings.state.maps, { [`${C}|5`]: { actualEnd: 1 }, [`${A}|1`]: { actualStart: 3 } })
  assert.deepEqual(m.settings.state.waiting, [{ origin: B, host: 'b.backlog.com' }])
  assert.equal(m.ui.state.theme, 'light')
  assert.equal(m.ui.state.sideWidth, 200)
  assert.deepEqual(m.ui.state.people, ['田中'])
  assert.deepEqual(m.ui.state.screen, { kind: 'settings' })
  assert.equal(m.ui.version, 4)
})

test('読み込み：保存形式の版が合わない・値の種類が違う・デモのファイルは受け付けない', () => {
  const f = file()
  assert.match(parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, version: 5 } })) as string, /新しい版/)
  assert.match(parseBackup(JSON.stringify({ ...f, settings: { ...f.settings, version: 0 } })) as string, /古い版/)
  assert.match(parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, version: 2 } })) as string, /古い版/)
  assert.equal(typeof parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, version: 3 } })), 'object')
  assert.match(parseBackup(JSON.stringify({ ...f, settings: { ...f.settings, state: { order: 5 } } })) as string, /壊れて/)
  assert.match(parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, state: { people: 'x' } } })) as string, /壊れて/)
  assert.equal(typeof parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, state: { view: 'a', extra: 1 } } })), 'object')
  assert.match(parseBackup(JSON.stringify({ ...f, demo: true })) as string, /デモ/)
})

test('読み込み：初期値が null でない設定に null が入ったファイルは壊れているとみなす', () => {
  const f = file()
  const ex: Expect = { ...EX, ui: { ...EX.ui, init: { ...EX.ui.init, columns: ['summary'] } } }
  assert.match(parseBackup(JSON.stringify({ ...f, settings: { ...f.settings, state: { ...f.settings.state, picked: null } } })) as string, /壊れて/)
  assert.match(parseBackup(JSON.stringify({ ...f, settings: { ...f.settings, state: { ...f.settings.state, order: null } } })) as string, /壊れて/)
  assert.match(parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, state: { people: null } } })) as string, /壊れて/)
  assert.match(parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, state: { theme: null } } })) as string, /壊れて/)
  assert.match(parse(JSON.stringify({ ...f, ui: { ...f.ui, state: { columns: null } } }), ex) as string, /壊れて/)
  // 初期値が null のキー（保存した表示を選んでいない など）は null のままでよい
  assert.equal(typeof parseBackup(JSON.stringify({ ...f, ui: { ...f.ui, state: { view: null } } })), 'object')
})

test('読み込み：AI設定があれば保存形式の版と形を確かめる', () => {
  const read = (ai: unknown) => parseBackup(JSON.stringify({ ...file(), ai }))
  assert.equal(typeof read(undefined), 'object')
  assert.equal(typeof read({ version: 1, state: { capacity: null, memberCapacity: {}, sendSummary: false } }), 'object')
  assert.match(read({ version: 2, state: {} }) as string, /新しい版/)
  assert.match(read({ version: 0, state: {} }) as string, /古い版/)
  for (const ai of [null, { version: '1', state: {} }, { version: 1.5, state: {} }, { version: 1, state: [] },
    { version: 1, state: { memberCapacity: [] } }, { version: 1, state: { sendSummary: 'false' } }]) {
    assert.match(read(ai) as string, /壊れて/)
  }
})

test('重ねる：許可されたAI設定だけを取り込み、このPCのパネル状態を保つ', () => {
  const cur = {
    settings: null, ui: null,
    ai: { version: 1, state: { capacity: 30, memberCapacity: { 田中: 20 }, sendSummary: false, open: true, width: 410 } }
  }
  const load = (state: Record<string, unknown>) => mergeBackup({ ...file(), ai: { version: 1, state } }, cur, []).ai?.state
  assert.deepEqual(load({ capacity: null, memberCapacity: { 佐藤: 1, 田中: 168 }, sendSummary: true, open: false, width: 500, setSendSummary: 'x' }), {
    capacity: null, memberCapacity: { 佐藤: 1, 田中: 168 }, sendSummary: true, open: true, width: 410
  })
  assert.equal(load({ capacity: 1 })?.capacity, 1)
  assert.equal(load({ capacity: 168 })?.capacity, 168)
  for (const invalid of [0, 169, '40', NaN, Infinity]) {
    assert.deepEqual(load({ capacity: invalid, memberCapacity: { 佐藤: 40, 田中: invalid }, sendSummary: 'true' }), cur.ai.state)
  }
  for (const invalid of [[], null, new Date(), Object.create({ 田中: 40 })]) {
    assert.deepEqual(load({ memberCapacity: invalid }), cur.ai.state)
  }
  assert.equal(mergeBackup(file(), cur, []).ai, undefined)
})
