import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scheduleGaps } from './gaps.ts'
import { toDay } from './date.ts'
import type { Issue, Milestone } from './types.ts'

const base: Issue = { key: 'K-1', projectKey: 'K', summary: 's', assignee: '田中', status: '未対応', start: null, due: null, actualStart: null, actualEnd: null, milestoneId: null, parentKey: null, estimatedHours: null, actualHours: null, predecessors: [], issueType: null, categories: [], priority: null } as Issue
const is = (k: string, o: Partial<Issue>): Issue => ({ ...base, key: k, ...o })
const T = toDay('2026-12-05')
const ms: Milestone[] = [
  { id: 1, projectKey: 'K', name: '近い', due: '2026-12-25' },
  { id: 2, projectKey: 'K', name: '先', due: '2027-06-30' },
  { id: 3, projectKey: 'K', name: '過ぎた', due: '2026-11-30' },
  { id: 4, projectKey: 'K', name: '期日なし', due: null }
]

test('期日越え：距離に関係なく、予定の期限がマイルストーンの期日を越えた課題', () => {
  const g = scheduleGaps([
    is('K-1', { milestoneId: 1, start: '2026-12-20', due: '2027-01-08' }),
    is('K-2', { milestoneId: 2, start: '2027-06-01', due: '2027-07-15' }),
    is('K-3', { milestoneId: 1, start: '2026-12-01', due: '2026-12-25' }),
    // 済んだ課題・期日のないマイルストーンは数えない
    is('K-4', { milestoneId: 1, start: '2026-12-20', due: '2027-01-08', status: '完了' }),
    is('K-5', { milestoneId: 4, start: '2026-12-20', due: '2027-01-08' })
  ], ms, T)
  assert.deepEqual([...g.over], [['K-1', toDay('2026-12-25')], ['K-2', toDay('2027-06-30')]])
})

test('予定なし・担当なし：期日が4週以内（過ぎたものも）のマイルストーンだけ', () => {
  const g = scheduleGaps([
    is('K-1', { milestoneId: 1 }),
    is('K-2', { milestoneId: 1, assignee: null, start: '2026-12-10', due: '2026-12-20' }),
    // 先のマイルストーンは予定・担当が未定でも知らせない
    is('K-3', { milestoneId: 2, assignee: null }),
    is('K-4', { milestoneId: 3, assignee: null }),
    // 期限だけ入っていれば予定なしにしない
    is('K-5', { milestoneId: 1, due: '2026-12-24' })
  ], ms, T)
  assert.deepEqual([...g.noPlan.keys()], ['K-1', 'K-4'])
  assert.deepEqual([...g.noAssignee], ['K-2', 'K-4'])
  assert.deepEqual(g.byMs.get(1), { noPlan: 1, noAssignee: 1 })
  assert.equal(g.byMs.has(2), false)
  // 週を変えると先のマイルストーンも入る
  assert.equal(scheduleGaps([is('K-3', { milestoneId: 2, assignee: null })], ms, T, 40).noAssignee.has('K-3'), true)
})

test('親課題は子で見る。子にマイルストーンがなければ親のもの', () => {
  const g = scheduleGaps([
    is('K-1', { milestoneId: 1, assignee: null }),
    is('K-2', { parentKey: 'K-1', start: '2026-12-20', due: '2027-01-05' }),
    is('K-3', { parentKey: 'K-1', assignee: null, start: '2026-12-01', due: '2026-12-10' })
  ], ms, T)
  assert.deepEqual([...g.over.keys()], ['K-2'])
  assert.deepEqual([...g.noAssignee], ['K-3'])
})
