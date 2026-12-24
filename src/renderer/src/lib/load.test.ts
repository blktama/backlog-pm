// メンバー画面の負荷集計のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay } from './date.ts'
import { bucket, heat, hoursIn, level, loadIssues, memberOrder, noPlanByMember, overlaps, remainingHours, shade, weekLabel, weekStarts } from './load.ts'
import type { Issue } from './types.ts'

const base: Issue = {
  key: 'X-1', projectKey: 'X', summary: '', assignee: 'A', status: '未対応', milestoneId: null, parentKey: null,
  start: '2026-12-07', due: '2026-12-11', actualStart: null, actualEnd: null, estimatedHours: 40, actualHours: null, predecessors: [], issueType: null, categories: [], priority: null
}
const mk = (key: string, o: Partial<Issue> = {}): Issue => ({ ...base, key, ...o })
const MON = toDay('2026-12-07')

test('負荷に数える課題', () => {
  const all = [
    mk('X-1'), mk('X-2', { parentKey: 'X-1' }), mk('X-3', { status: '完了' }), mk('X-4', { assignee: null }),
    mk('X-5', { start: null, due: null }), mk('Y-1', { projectKey: 'Y' })
  ]
  // 親（X-1）・完了・未割当・予定なし・対象外のプロジェクトを除く
  assert.deepEqual(loadIssues(all, { projects: ['X'], statuses: ['未対応'] }).map(i => i.key), ['X-2'])
  assert.deepEqual(loadIssues(all, { projects: null, statuses: null }).map(i => i.key), ['X-2', 'X-3', 'Y-1'])
})

test('週と期間の重なり・予定時間の割り振り', () => {
  assert.deepEqual(weekStarts(MON, 3), [MON, MON + 7, MON + 14])
  assert.deepEqual(weekLabel(toDay('2026-12-21')), { week: 'W52', date: '12/21' })
  assert.deepEqual(weekLabel(toDay('2027-01-04')), { week: 'W1', date: '01/04' })
  const i = mk('X-1', { start: '2026-12-09', due: '2026-12-15' }) // 水〜翌火＝5営業日・40h
  assert.equal(overlaps(i, MON, MON + 6), true)
  assert.equal(overlaps(i, MON + 14, MON + 20), false)
  assert.equal(hoursIn(i, MON, MON + 6), 24) // 水木金の3日分
  assert.equal(hoursIn(i, MON + 7, MON + 13), 16)
  // 休日だけの期間は暦日で割る
  assert.equal(hoursIn(mk('X-2', { start: '2026-12-12', due: '2026-12-13', estimatedHours: 8 }), MON, MON + 6), 8)
})

test('人×週の集計と色', () => {
  const issues = [mk('X-1'), mk('Y-1', { projectKey: 'Y', start: '2026-12-10', due: '2026-12-16', estimatedHours: 10 }), mk('X-2', { assignee: 'B' })]
  const h = heat(issues, ['A', 'B'], weekStarts(MON, 2))
  const a = h.get('A')!
  assert.deepEqual(a.map(c => c.issues.length), [2, 1])
  assert.deepEqual(a[0].byProject, [['X', 1], ['Y', 1]])
  assert.equal(a[0].hours, 40 + 4)
  assert.equal(level(a[0], 'hours'), 5.5)
  assert.deepEqual(shade(0), { background: 'var(--heat0)', color: 'var(--tx3)' })
  assert.equal(shade(5).color, 'var(--on-ink)')
  assert.equal(memberOrder(['B', 'A'], [mk('1', { assignee: 'Z' }), mk('2'), mk('3', { assignee: 'B' })]).join(), 'B,A,Z')
})

test('正方形のヒートマップの段階', () => {
  assert.deepEqual([0, 0.5, 1, 2, 3, 4, 5, 6, 12].map(bucket), [0, 1, 1, 2, 2, 3, 3, 4, 4])
})

test('残工数・予定日未設定件数・個人別稼働時間', () => {
  assert.equal(remainingHours(mk('X-1', { estimatedHours: 10, actualHours: 4 })), 6)
  assert.equal(remainingHours(mk('X-2', { estimatedHours: 10, actualHours: 12 })), 0)
  assert.equal(remainingHours(mk('X-3', { status: '完了', estimatedHours: 10, actualHours: 2 })), 0)
  const np = noPlanByMember([mk('X-1'), mk('X-2', { start: null, due: null, assignee: 'A' }), mk('X-3', { start: null, due: null, assignee: 'B' })], { projects: null, statuses: null })
  assert.equal(np.get('A'), 1)
  assert.equal(np.get('B'), 1)
  const cell = heat([mk('X-1', { estimatedHours: 20, actualHours: 10 })], ['A'], weekStarts(MON, 1)).get('A')![0]
  assert.equal(cell.remainHours, 10)
  // 週稼働20h（4h=1段）なら残工数10hは2.5段
  assert.equal(level(cell, 'remain', 20), 2.5)
})
