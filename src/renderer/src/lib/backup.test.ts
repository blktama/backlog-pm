import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBackup, mergeBackup, parseBackup as parse, type Backup, type Expect } from './backup.ts'

const EX: Expect = { demo: false, settings: { version: 1, init: { picked: {}, order: [], waiting: [] } }, ui: { version: 4, minVersion: 3, init: { people: [], theme: 'light', view: null } } }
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
