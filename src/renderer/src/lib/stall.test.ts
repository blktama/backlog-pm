import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay } from './date.ts'
import { isStalled, stalledByProject } from './stall.ts'

// 2026-12-14（月）。期限 12/9（水）なら 12/10・11・14 の3営業日で滞留
const T = toDay('2026-12-14')

test('期限の翌日から3営業日たった、処理済み・完了以外の課題が滞留', () => {
  assert.equal(isStalled({ status: '処理中', due: '2026-12-09' }, T), true)
  assert.equal(isStalled({ status: '未対応', due: '2026-12-10' }, T), false) // 2営業日（土日は数えない）
  assert.equal(isStalled({ status: '処理済み', due: '2026-12-01' }, T), false)
  assert.equal(isStalled({ status: '完了', due: '2026-12-01' }, T), false)
  assert.equal(isStalled({ status: '確認待ち', due: '2026-12-01' }, T), true) // 足した状態も対象
  assert.equal(isStalled({ status: '処理中', due: null }, T), false)
  assert.equal(isStalled({ status: '処理中', due: '2026-12-20' }, T), false)
})

test('プロジェクトごとに数える', () => {
  const r = stalledByProject([
    { projectKey: 'A', status: '処理中', due: '2026-12-01' },
    { projectKey: 'A', status: '未対応', due: '2026-12-02' },
    { projectKey: 'B', status: '完了', due: '2026-12-01' }
  ], T)
  assert.deepEqual(r, { A: 2 })
})

test('土日・期限が今日の境目', () => {
  // 期限 12/9（水）、今日が 12/12（土）：12/10・11 の2営業日で、まだ滞留ではない
  assert.equal(isStalled({ status: '処理中', due: '2026-12-09' }, toDay('2026-12-12')), false)
  // 期限 12/5（土）、今日 12/10（木）：12/7・8・9・10 の4営業日
  assert.equal(isStalled({ status: '処理中', due: '2026-12-05' }, toDay('2026-12-10')), true)
  // 期限が今日
  assert.equal(isStalled({ status: '処理中', due: '2026-12-14' }, T), false)
})

test('子を持つ親課題は二重に数えない', () => {
  const r = stalledByProject([
    { key: 'A-1', parentKey: null, projectKey: 'A', status: '処理中', due: '2026-12-01' },
    { key: 'A-2', parentKey: 'A-1', projectKey: 'A', status: '処理中', due: '2026-12-01' },
    { key: 'A-3', parentKey: null, projectKey: 'A', status: '未対応', due: '2026-12-02' }
  ], T)
  assert.deepEqual(r, { A: 2 })
})
