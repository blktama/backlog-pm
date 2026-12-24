// AI相談の工数の集計のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay } from './date.ts'
import { effortSummary } from './ai/effort.ts'
import type { World } from './ai/tools.ts'
import type { Issue } from './types.ts'

const is = (key: string, o: Partial<Issue>): Issue => ({
  key, projectKey: 'A', summary: `${key}の件名`, assignee: null, status: '未対応', milestoneId: null, parentKey: null,
  start: null, due: null, actualStart: null, actualEnd: null, estimatedHours: null, actualHours: null, predecessors: [],
  issueType: 'タスク', categories: [], priority: '中', ...o
})

// 大区分（id 7）：OPE／基盤。A-1 は親（子 A-2・A-3）、A-2 は区分なし（親の OPE で数える）
const issues = [
  is('A-1', { estimatedHours: 100, attrs: { 7: 'OPE' } }),
  is('A-2', { parentKey: 'A-1', assignee: '佐藤', estimatedHours: 20, actualHours: 5, start: '2027-01-04', due: '2027-01-08', milestoneId: 1 }),
  is('A-3', { parentKey: 'A-1', assignee: '佐藤', status: '完了', estimatedHours: 10, actualHours: 12, start: '2027-01-25', due: '2027-02-05', milestoneId: 1 }),
  is('A-4', { assignee: '田中', estimatedHours: null, attrs: { 7: '基盤' } }),
  is('A-5', { assignee: '田中', estimatedHours: 0, attrs: { 7: '基盤' }, status: '完了' }),
  is('A-6', { assignee: '田中', estimatedHours: 8, start: '2027-02-01', due: '2027-02-01' })
]
const world = (o: Partial<World> = {}): World => ({
  today: toDay('2026-12-17'), projectKey: 'A', projectName: 'A', issues, cross: issues,
  milestones: [{ id: 1, projectKey: 'A', name: 'Phase-1st', due: '2027-02-10' }], members: [],
  capacity: 40, sendSummary: true, projectNames: new Map(), lockOf: () => null,
  fields: [{ id: 7, name: '大区分', items: ['OPE', '基盤'] }], ...o
})
type Ok = Exclude<ReturnType<typeof effortSummary>, { error: string }>

test('工数の集計：親は二重に数えず、未入力と0hを分け、残工数・消化率・人月を出す', () => {
  const r = effortSummary(world(), {}) as Ok
  assert.equal(r.total.issues, 5)
  assert.equal(r.total.estimatedHours, 38)
  assert.equal(r.total.actualHours, 17)
  // 残り：A-2 は 20-5=15、A-6 は 8。完了は0、未入力は入らない
  assert.equal(r.total.remainingHours, 23)
  assert.equal(r.total.noEstimate, 1)
  assert.equal(r.total.zeroEstimate, 1)
  assert.equal(r.total.doneWithoutActual, 1)
  assert.equal(r.total.burnRate, '45%')
  assert.equal(r.basis.hoursPerDay, 8)
  assert.equal(r.total.estimatedPersonMonths, Math.round((38 / 8 / 20) * 100) / 100)
  assert.equal(r.basis.parentsExcluded, 1)
  assert.equal(r.basis.parentEstimatedHoursIgnored, 100)
})

test('工数の集計：区分別（子は親の区分）、未設定は最後', () => {
  const r = effortSummary(world(), { group_by: ['大区分'] }) as Ok
  assert.deepEqual(r.rows.map(x => [x.group['大区分'], x.estimatedHours, x.issues]), [['OPE', 30, 2], ['基盤', 0, 2], ['（未設定）', 8, 1]])
})

test('工数の集計：区分とマイルストーンで絞る。知らないまとめ方はエラー', () => {
  const r = effortSummary(world(), { attrs: { 大区分: ['OPE'] }, milestone: ['Phase-1st'], status: 'open' }) as Ok
  assert.equal(r.total.issues, 1)
  assert.equal(r.total.remainingHours, 15)
  assert.ok('error' in effortSummary(world(), { group_by: ['中区分'] }))
  assert.ok('error' in effortSummary(world(), { attrs: { 謎: ['x'] } }))
})

test('工数の集計：月別は予定期間の営業日で按分し、予定日のない課題は数えない', () => {
  const r = effortSummary(world(), { group_by: ['month'] }) as Ok
  const jan = r.rows.find(x => x.group.month === '2027-01')!, feb = r.rows.find(x => x.group.month === '2027-02')!
  // A-3：1/25〜2/5 の10営業日のうち1月は5日 → 1月 5h・2月 5h。A-6 は2月 8h
  assert.equal(jan.estimatedHours, 25)
  assert.equal(feb.estimatedHours, 13)
  assert.equal(jan.issues + feb.issues, 3)
  assert.ok(r.basis.rules.some(x => /予定日のない課題（2件）/.test(x)))
})

test('工数の集計：引数の形がおかしければ直し方を返す。文字列1つは配列として読む。空の区分は絞らない', () => {
  assert.match(String((effortSummary(world(), { group_by: 3 as unknown as string[] }) as { error: string }).error), /配列/)
  assert.match(String((effortSummary(world(), { status: 'zzz' as 'all' }) as { error: string }).error), /open/)
  const r = effortSummary(world(), { milestone: 'Phase-1st' as unknown as string[], attrs: { 大区分: [] } }) as Ok
  assert.equal(r.total.issues, 2)
})

test('工数の集計：週末が期限の課題も月の行で数える。予定未入力の実績は消化率に入れない', () => {
  const w = world({ issues: [is('B-1', { estimatedHours: 10, start: '2027-04-30', due: '2027-05-02' }), is('B-2', { actualHours: 30 })] })
  const r = effortSummary(w, { group_by: ['month'] }) as Ok
  assert.equal(r.rows.reduce((n, x) => n + x.issues, 0), r.total.issues)
  assert.equal((effortSummary(w, {}) as Ok).total.burnRate, '0%')
})

test('工数の集計：人の画面では区分は使えない（project別は使える）', () => {
  assert.ok('error' in effortSummary(world({ person: '佐藤' }), { group_by: ['大区分'] }))
  const r = effortSummary(world({ person: '佐藤' }), { group_by: ['project'] }) as Ok
  assert.ok(r.rows.length >= 1)
  assert.equal(r.rows[0].group.project, 'A')
})

test('工数の集計：表示名が同じプロジェクトもキーごとに数える', () => {
  const w = world({
    person: '佐藤',
    issues: [is('A-1', { estimatedHours: 2 }), is('B-1', { projectKey: 'B', estimatedHours: 5 })],
    projectNames: new Map([['A', '開発'], ['B', '開発']])
  })
  const r = effortSummary(w, { group_by: ['project', 'status'] }) as Ok
  assert.deepEqual(r.rows.map(row => [row.group.project, row.group.status, row.estimatedHours, row.issues]), [
    ['開発', '未対応', 5, 1], ['開発', '未対応', 2, 1]
  ])
  assert.equal(r.total.estimatedHours, 7)
})
