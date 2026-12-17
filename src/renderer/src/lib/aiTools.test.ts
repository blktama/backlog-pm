import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay } from './date.ts'
import { assigneeCandidates, buildProposal, conflicts, planReschedule, proposalEdits, workload, type Proposal, type World } from './ai/tools.ts'
import type { Issue } from './types.ts'

const is = (key: string, o: Partial<Issue>): Issue => ({
  key, projectKey: key.split('-')[0], summary: `${key}の件名`, assignee: null, status: '未対応', milestoneId: null, parentKey: null,
  start: null, due: null, actualStart: null, actualEnd: null, estimatedHours: null, actualHours: null, predecessors: [],
  issueType: 'タスク', categories: [], priority: '中', ...o
})

// 2027-01-04(月)〜：1/11 は成人の日
const issues = [
  is('A-1', { assignee: '佐藤', start: '2027-01-04', due: '2027-01-08', estimatedHours: 20 }),
  is('A-2', { assignee: '田中', start: '2027-01-05', due: '2027-01-07', estimatedHours: null }),
  is('A-3', { assignee: '佐藤', start: '2027-01-12', due: '2027-01-15', estimatedHours: 16, predecessors: ['A-1'], milestoneId: 1 }),
  is('A-4', { assignee: '鈴木', start: '2027-01-18', due: '2027-01-19', estimatedHours: 8, predecessors: ['A-3'] })
]
const other = [is('B-1', { assignee: '佐藤', start: '2027-01-04', due: '2027-01-08', estimatedHours: 10 })]
const world = (o: Partial<World> = {}): World => ({
  today: toDay('2026-12-17'), projectKey: 'A', projectName: 'A', issues, cross: [...issues, ...other],
  milestones: [{ id: 1, projectKey: 'A', name: '結合', due: '2027-01-20' }], members: ['佐藤', '田中', '鈴木'],
  capacity: null, sendSummary: true, projectNames: new Map(), lockOf: () => null, ...o
})

test('負荷：プロジェクトをまたいで数え、稼働時間が未設定なら余裕は不明', () => {
  const r = workload(world(), { from: '2027-01-04', to: '2027-01-08' }) as Exclude<ReturnType<typeof workload>, { error: string }>
  const sato = r.people.find(p => p.person === '佐藤')!
  assert.equal(sato.weeks[0].hours, 30)
  assert.match(String(sato.weeks[0].free), /不明/)
  assert.deepEqual(sato.weeks[0].issues.map(i => i.key), ['A-1', 'B-1'])
  // 稼働時間があっても、工数未入力の課題があれば不明
  const r2 = workload(world({ capacity: 40 }), { from: '2027-01-04', to: '2027-01-08' }) as typeof r
  assert.equal(r2.people.find(p => p.person === '佐藤')!.weeks[0].free, 10)
  assert.match(String(r2.people.find(p => p.person === '田中')!.weeks[0].free), /工数未入力/)
})

test('担当の候補：期間に抱えている時間の少ない順、不明は不明', () => {
  const r = assigneeCandidates(world({ capacity: 40 }), { key: 'A-1' }) as Exclude<ReturnType<typeof assigneeCandidates>, { error: string }>
  assert.equal(r.candidates[0].name, '田中')
  assert.match(String(r.candidates[0].free), /不明/)
  assert.equal(r.candidates.find(c => c.name === '鈴木')!.free, 40)
  assert.equal(r.candidates.find(c => c.name === '佐藤')!.hoursInPeriod, 10)
})

test('日程の案：作業期間（営業日）を保ち、休日・先行を避け、後続とマイルストーンは知らせるだけ', () => {
  const r = planReschedule(world(), { key: 'A-3', earliest_start: '2027-01-09' }) as Exclude<ReturnType<typeof planReschedule>, { error: string }>
  // 1/9(土)→1/11(祝)→1/12(火)から4営業日
  assert.deepEqual(r.proposed, { start: '2027-01-12', due: '2027-01-15', businessDays: 4 })
  const r2 = planReschedule(world(), { key: 'A-3', earliest_start: '2027-01-15' }) as typeof r
  assert.deepEqual(r2.proposed, { start: '2027-01-15', due: '2027-01-20', businessDays: 4 })
  assert.ok(r2.impacts.some(s => s.includes('A-4')))
  // 先行より前を指定すると、先行の後へ
  const r3 = planReschedule(world(), { key: 'A-3', earliest_start: '2027-01-05' }) as typeof r
  assert.equal(r3.proposed.start, '2027-01-12')
  assert.ok(r3.notes.some(s => s.includes('先行')))
  const r4 = planReschedule(world(), { key: 'A-3', earliest_start: '2027-01-19' }) as typeof r
  assert.ok(r4.impacts.some(s => s.includes('マイルストーン')))
})

test('変更の提案：メンバー以外・変えられない課題・ほかのプロジェクトは断る。変わる項目だけ差分にする', () => {
  const w = world()
  const p = buildProposal(w, { changes: [{ key: 'A-1', assignee: '田中', start: '2027-01-04' }], title: 't' }, 'P1', 0) as Proposal
  assert.deepEqual(p.rows, [{ key: 'A-1', summary: 'A-1の件名', field: 'assignee', before: '佐藤', after: '田中' }])
  assert.ok('error' in buildProposal(w, { changes: [{ key: 'A-1', assignee: '山田' }] }, 'P', 0))
  assert.ok('error' in buildProposal(w, { changes: [{ key: 'B-1', assignee: '田中' }] }, 'P', 0))
  assert.ok('error' in buildProposal(world({ lockOf: () => '読み込み中' }), { changes: [{ key: 'A-1', assignee: '田中' }] }, 'P', 0))
  assert.ok('error' in buildProposal(w, { changes: [{ key: 'A-1', start: '2027-01-10', due: '2027-01-09' }] }, 'P', 0))
  assert.ok('error' in buildProposal(w, { changes: [{ key: 'A-1', assignee: '佐藤' }] }, 'P', 0))
  const d = buildProposal(w, { changes: [{ key: 'A-3', start: '2027-01-18', due: '2027-01-21' }] }, 'P2', 0) as Proposal
  assert.equal(d.rows.length, 2)
  assert.ok(d.warnings.some(s => s.includes('A-4')) && d.warnings.some(s => s.includes('マイルストーン')))
  assert.deepEqual(proposalEdits(d), [{ key: 'A-3', start: '2027-01-18', due: '2027-01-21' }])
})

test('反映の直前の読み直し：他の人が変えていれば違いを返す', () => {
  const p = buildProposal(world(), { changes: [{ key: 'A-1', assignee: '田中' }] }, 'P1', 0) as Proposal
  assert.deepEqual(conflicts(p, new Map([['A-1', { assignee: '佐藤', start: null, due: null }]])), [])
  assert.equal(conflicts(p, new Map([['A-1', { assignee: '鈴木', start: null, due: null }]])).length, 1)
  assert.equal(conflicts(p, new Map()).length, 1)
})
