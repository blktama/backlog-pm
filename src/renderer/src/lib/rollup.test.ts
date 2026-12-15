import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rollupDates, rollupParents } from './rollup.ts'
import type { Issue } from './types.ts'

const mk = (key: string, p: Partial<Issue>): Issue => ({
  key, projectKey: 'P', summary: key, assignee: null, status: '未対応', milestoneId: null, parentKey: null,
  start: null, due: null, actualStart: null, actualEnd: null, estimatedHours: null, actualHours: null,
  predecessors: [], issueType: null, categories: [], priority: null, ...p
} as Issue)

test('親の日付は子から計算し、親自身の値は使わない', () => {
  const list = [
    mk('P-1', { start: '2026-01-01', due: '2026-12-31', actualStart: '2026-01-01' }),
    mk('P-2', { parentKey: 'P-1', start: '2026-12-02', due: '2026-12-05', actualStart: '2026-12-03', actualEnd: '2026-12-06' }),
    mk('P-3', { parentKey: 'P-1', start: '2026-12-04', due: '2026-12-10', actualStart: '2026-12-05' }),
    mk('P-4', { start: '2026-12-01', due: '2026-12-02' })
  ]
  const out = rollupParents(list)
  assert.deepEqual([out[0].start, out[0].due, out[0].actualStart, out[0].actualEnd], ['2026-12-02', '2026-12-10', '2026-12-03', null])
  // 子を持たない課題はそのまま（同じオブジェクト）
  assert.equal(out[3], list[3])
})

test('子が全部終わっていれば実績終了は一番遅い日。予定が片方だけの子も数える', () => {
  const r = rollupDates([
    { start: null, due: '2026-12-08', actualStart: '2026-12-01', actualEnd: '2026-12-09' },
    { start: '2026-12-03', due: null, actualStart: '2026-12-02', actualEnd: '2026-12-04' }
  ])
  assert.deepEqual(r, { start: '2026-12-03', due: '2026-12-08', actualStart: '2026-12-01', actualEnd: '2026-12-09' })
  assert.deepEqual(rollupDates([{ start: null, due: null, actualStart: null, actualEnd: null }]), { start: null, due: null, actualStart: null, actualEnd: null })
})
