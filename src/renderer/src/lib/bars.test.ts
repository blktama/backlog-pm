// バー・見込み・担当者名のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay, toIso } from './date.ts'
import { planSpan, actualSpan, forecast, bizDays } from './bars.ts'
import { shortNames } from './names.ts'
import { diffCell } from './columns.ts'
import type { Issue } from './types.ts'

const base: Issue = {
  key: 'X-1', projectKey: 'X', summary: '', assignee: null, status: '未対応', milestoneId: null, parentKey: null,
  start: '2026-12-07', due: '2026-12-11', actualStart: null, actualEnd: null, estimatedHours: null, actualHours: null, predecessors: [], issueType: null, categories: [], priority: null
}
const T = toDay('2026-12-09') // 水曜を今日とする
const iso = (d: number | undefined) => (d === undefined ? undefined : toIso(d))

test('予定・実績の期間', () => {
  assert.deepEqual(planSpan({ ...base, start: null }), { start: toDay('2026-12-11'), end: toDay('2026-12-11') })
  assert.equal(planSpan({ ...base, start: null, due: null }), null)
  const a = actualSpan({ ...base, actualStart: '2026-12-07' }, T)!
  assert.equal(iso(a.end), '2026-12-09')
  assert.equal(a.running, true)
  assert.equal(a.late, false)
  const b = actualSpan({ ...base, actualStart: '2026-12-07', actualEnd: '2026-12-14' }, T)!
  assert.equal(b.late, true)
  // 進行中で今日が期限を過ぎていれば遅れ
  assert.equal(actualSpan({ ...base, actualStart: '2026-12-01', due: '2026-12-08' }, T)!.late, true)
})

test('営業日数', () => {
  assert.equal(bizDays(toDay('2026-12-07'), toDay('2026-12-11')), 5)
  assert.equal(bizDays(toDay('2026-12-04'), toDay('2026-12-07')), 2) // 金〜月
})

test('見込み：実績開始が予定開始と同じなら予定終了と同じ', () => {
  const f = forecast({ ...base, actualStart: '2026-12-07' }, T)!
  assert.equal(iso(f.end), '2026-12-11')
  assert.equal(iso(f.draw?.start), '2026-12-10') // 実績バー（今日まで）の続きから
})

test('見込み：実績開始が2営業日遅ければ予定終了の2営業日後（週末をまたぐ）', () => {
  const f = forecast({ ...base, actualStart: '2026-12-09' }, T)!
  assert.equal(iso(f.end), '2026-12-15')
})

test('見込み：予定開始を過ぎて未着手なら今日を開始とみなす。予定開始前の未着手には出さない', () => {
  const f = forecast(base, T)! // 今日(水)開始で5営業日 → 翌週火
  assert.equal(iso(f.end), '2026-12-15')
  assert.equal(iso(f.draw?.start), '2026-12-09')
  assert.equal(forecast({ ...base, start: '2026-12-10', due: '2026-12-11' }, T), null)
  // 今日が休日なら次の営業日から
  const sat = toDay('2026-12-12')
  assert.equal(iso(forecast(base, sat)!.draw?.start), '2026-12-14')
})

test('見込み：見込み終了を過ぎても未完了なら今日まで。完了済みには出さない', () => {
  const late = forecast({ ...base, start: '2026-12-01', due: '2026-12-02', actualStart: '2026-12-01' }, T)!
  assert.equal(iso(late.end), '2026-12-09')
  assert.equal(late.draw, null) // 実績バーが今日まであるので点線の続きはない
  assert.equal(forecast({ ...base, actualStart: '2026-12-07', actualEnd: '2026-12-08' }, T), null)
  assert.equal(forecast({ ...base, status: '完了' }, T), null)
})

test('担当者の短い名前', () => {
  const m = shortNames(['佐藤 健', '田中 翔', '佐藤 花子', '林 太郎'])
  assert.equal(m.get('田中 翔'), '田中')
  assert.equal(m.get('佐藤 健'), '佐藤健')
  assert.equal(m.get('佐藤 花子'), '佐藤花')
  assert.equal(m.get('林 太郎'), '林太')
})

test('差異の表示', () => {
  assert.deepEqual(diffCell({ ...base, actualStart: '2026-12-07', actualEnd: '2026-12-14' }, T), { text: '+1日', tone: 'late' })
  assert.deepEqual(diffCell({ ...base, actualStart: '2026-12-07', actualEnd: '2026-12-10' }, T), { text: '-1日', tone: null })
  assert.deepEqual(diffCell({ ...base, actualStart: '2026-12-07', actualEnd: '2026-12-11' }, T), { text: '±0', tone: null })
  assert.deepEqual(diffCell(base, T), { text: '未着手', tone: 'muted' })
  assert.deepEqual(diffCell({ ...base, start: '2026-12-10' }, T), { text: '', tone: null })
  assert.deepEqual(diffCell({ ...base, actualStart: '2026-12-07' }, T), { text: '', tone: null })
})

test('処理済み・完了は済んだものとして描く（見込みなし、実績を今日まで延ばさない）', () => {
  const T2 = toDay('2026-12-15') // 予定の終わり（12/11）を過ぎた日
  for (const status of ['処理済み', '完了']) {
    const a = actualSpan({ ...base, status, actualStart: '2026-12-07' }, T2)!
    assert.equal(a.running, false)
    assert.equal(a.ended, false)
    assert.equal(iso(a.end), '2026-12-11') // 予定の終わりまで
    assert.equal(a.late, false)
    assert.equal(forecast({ ...base, status, actualStart: '2026-12-07' }, T2), null)
    assert.equal(diffCell({ ...base, status, actualStart: '2026-12-07' }, T2).text, '')
  }
  // 実績終了日が入っていれば、その日で遅れを出す
  const b = actualSpan({ ...base, status: '処理済み', actualStart: '2026-12-07', actualEnd: '2026-12-14' }, T2)!
  assert.equal(b.ended, true)
  assert.equal(b.late, true)
  // 処理中は今まで通り今日まで延ばす
  assert.equal(iso(actualSpan({ ...base, status: '処理中', actualStart: '2026-12-07' }, T2)!.end), '2026-12-15')
})

test('見込み：処理中で実績開始日が空なら、予定どおり始めたものとして数える（今日から始めたとはみなさない）', () => {
  const f = forecast({ ...base, status: '処理中' }, T)!
  assert.equal(iso(f.end), '2026-12-11')
  assert.equal(iso(f.draw?.start), '2026-12-10')
})
