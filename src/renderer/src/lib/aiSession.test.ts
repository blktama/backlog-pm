import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay } from './date.ts'
import { newThread, screenNote, send, trimItems, type Env, type Thread } from './ai/session.ts'
import type { World } from './ai/tools.ts'
import type { AiResult } from '../../../shared/ai.ts'
import type { Issue } from './types.ts'

const issue: Issue = {
  key: 'A-1', projectKey: 'A', summary: '件名', assignee: '佐藤', status: '未対応', milestoneId: null, parentKey: null,
  start: '2027-01-04', due: '2027-01-08', actualStart: null, actualEnd: null, estimatedHours: 8, actualHours: null, predecessors: [],
  issueType: null, categories: [], priority: null
}
const world: World = {
  today: toDay('2026-12-17'), projectKey: 'A', projectName: 'A', issues: [issue], cross: [issue], milestones: [], members: ['佐藤', '田中'],
  capacity: null, sendSummary: false, projectNames: new Map(), lockOf: () => null
}

/** 決まった順に応答を返すAIの代わり */
function env(replies: AiResult[], applied: string[]): Env & { thread: Thread } {
  const e = {
    thread: newThread('A'),
    engine: { respond: async () => replies.shift() ?? { ok: true, text: 'おわり', calls: [] }, cancel() {} },
    world: () => world,
    selected: () => ['A-1'],
    apply: async (p: { id: string }) => { applied.push(p.id); return '反映しました' },
    update: (t: Thread) => { e.thread = t },
    get: () => e.thread
  }
  return e as Env & { thread: Thread }
}
const call = (name: string, args: object): AiResult => ({ ok: true, text: '', calls: [{ call_id: name, name, arguments: JSON.stringify(args) }] })

test('同じ応答の中で提案して反映しようとしても、利用者が答えるまで反映しない', async () => {
  const applied: string[] = []
  const e = env([
    call('propose_changes', { title: 't', changes: [{ key: 'A-1', assignee: '田中' }] }),
    call('apply_proposal', { proposal_id: 'P1' }),
    { ok: true, text: '確かめます', calls: [] }
  ], applied)
  await send(e, '田中さんに振り直して')
  assert.deepEqual(applied, [])
  const out = e.thread.items.filter(x => 'type' in x && x.type === 'function_call_output').map(x => (x as { output: string }).output)
  assert.match(out[1], /まだこの提案に答えていません/)
  assert.equal(e.thread.proposals.P1.state, 'open')
  // 利用者が答えたあとなら反映する（反映は提案の差分だけ）
  await new Promise(r => setTimeout(r, 2))
  const e2 = Object.assign(e, { engine: { respond: async () => (applied.length ? { ok: true, text: 'しました', calls: [] } : call('apply_proposal', { proposal_id: 'P1' })), cancel() {} } })
  await send(e2, 'それでお願い')
  assert.deepEqual(applied, ['P1'])
})

test('話しかけには画面の説明（プロジェクト・選んだ課題）を付ける。件名を送らない設定なら件名を入れない', async () => {
  const note = screenNote(world, ['A-1'])
  assert.match(note, /プロジェクト：A/)
  assert.match(note, /A-1（担当 佐藤/)
  assert.doesNotMatch(note, /件名/)
  const e = env([{ ok: false, error: { code: 'x', message: '失敗' } }], [])
  await send(e, 'こんにちは')
  assert.equal(e.thread.msgs.at(-1)?.role, 'error')
  assert.equal(e.thread.busy, false)
  assert.deepEqual(e.thread.msgs[0].target, ['A', 'A-1'])
})

test('AIの呼び出しが例外でも止まったままにしない', async () => {
  const e = env([], [])
  e.engine = { respond: async () => { throw new Error('boom') }, cancel() {} }
  await send(e, 'こんにちは')
  assert.equal(e.thread.busy, false)
  assert.match(e.thread.msgs.at(-1)!.text, /boom/)
})

test('送る会話を短くする：古い道具の結果を切り詰める', () => {
  const big = 'x'.repeat(3000)
  const items = [
    { role: 'user' as const, content: '1' }, { type: 'function_call_output' as const, call_id: 'a', output: big },
    { role: 'user' as const, content: '2' }, { role: 'user' as const, content: '3' }, { type: 'function_call_output' as const, call_id: 'b', output: big }
  ]
  const t = trimItems(items)
  assert.ok((t[1] as { output: string }).output.length < 1600)
  assert.equal((t[4] as { output: string }).output.length, 3000)
})

test('会話での承認：反映を頼む言葉だけを承認とみなす', async () => {
  const { approves } = await import('./ai/session.ts')
  for (const s of ['それでお願い', '反映して', 'OK', 'はい、お願いします', 'それでいいです']) assert.ok(approves(s), s)
  for (const s of ['P1の影響は？', 'やっぱり日付を変えて', 'いや、やめておく', '佐藤さんではなく田中さんで', '']) assert.ok(!approves(s), s)
})

test('同じ課題が2回入った提案は断る', async () => {
  const { buildProposal } = await import('./ai/tools.ts')
  const r = buildProposal(world, { title: 't', changes: [{ key: 'A-1', assignee: '田中' }, { key: 'A-1', due: '2027-01-15' }] }, 'P1', 1)
  assert.ok('error' in r)
})
