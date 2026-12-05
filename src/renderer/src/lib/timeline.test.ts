// 時間軸計算のテスト（npm test）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay, toIso } from './date.ts'
import { fullRange, header, offCols, miniSpans, miniMonths, fitZoom, includeDay, presets } from './timeline.ts'
import { DEMO_ISSUES as ALL_ISSUES, DEMO_MILESTONES as ALL_MS, DEMO_TODAY } from '../demo/data.ts'

// デモデータのうち、モックと見比べる基幹刷新（KAN）だけ
const DEMO_ISSUES = ALL_ISSUES.filter(i => i.projectKey === 'KAN')
const DEMO_MILESTONES = ALL_MS.filter(m => m.projectKey === 'KAN')

const today = toDay(DEMO_TODAY)

test('全体の範囲は前後2週間の余白、左端は月曜', () => {
  const r = fullRange(DEMO_ISSUES, DEMO_MILESTONES, today)
  assert.equal(toIso(r.start), '2026-09-21') // 10/05の2週間前の週の月曜
  assert.equal(toIso(r.end), '2027-07-14') // 6/30の2週間後
})

test('起点が範囲外なら範囲を広げる', () => {
  const r = includeDay({ start: toDay('2026-11-30'), end: toDay('2026-12-31') }, toDay('2026-11-04'))
  assert.equal(toIso(r.start), '2026-11-02')
})

test('週表示のヘッダ：月曜ごとに日付と区切り線、月初に年月', () => {
  const r = { start: toDay('2026-11-30'), end: toDay('2027-01-10') }
  const h = header(r, 'week')
  assert.deepEqual(h.bottom.slice(0, 3).map(l => l.text), ['11/30', '12/07', '12/14'])
  assert.equal(h.bottom[1].x, 7 * 12 + 3)
  assert.deepEqual(h.top.map(l => l.text), ['2026年12月', '2027年1月']) // 11/30は月の後半なので出さない
  assert.equal(h.lines.length, 6)
})

test('月表示・四半期表示のヘッダ', () => {
  const r = { start: toDay('2026-09-21'), end: toDay('2027-07-14') }
  assert.deepEqual(header(r, 'month').bottom.slice(0, 3).map(l => l.text), ['10月', '11月', '12月'])
  assert.deepEqual(header(r, 'quarter').bottom.map(l => l.text), ['10〜12月', '1〜3月', '4〜6月', '7〜9月'])
  assert.deepEqual(header(r, 'quarter').top.map(l => l.text), ['2026年', '2027年'])
})

test('網掛け：週表示で土日と祝日、四半期表示では出さない', () => {
  const r = { start: toDay('2027-01-04'), end: toDay('2027-01-17') }
  const w = offCols(r, 'week')
  assert.equal(w.length, 5) // 土日×2週＋成人の日
  assert.equal(w.filter(c => c.holiday).length, 1)
  assert.equal(offCols(r, 'quarter').length, 0)
})

test('ミニマップの線は重ならないよう段を分ける', () => {
  const s = miniSpans(DEMO_ISSUES, DEMO_MILESTONES)
  assert.equal(s.length, 6)
  for (const a of s) for (const b of s) if (a !== b && a.lane === b.lane) assert.ok(a.end < b.start || b.end < a.start)
})

test('全期間が収まる表示単位', () => {
  const r = { start: toDay('2026-09-21'), end: toDay('2027-07-14') }
  assert.equal(fitZoom(r, 1200), 'month')
  assert.equal(fitZoom(r, 600), 'quarter')
})

test('範囲プリセット', () => {
  const ms = [{ id: 1, projectKey: 'K', name: 'a', due: '2026-12-11' }, { id: 2, projectKey: 'K', name: 'b', due: '2026-11-01' }]
  const p = presets(toDay('2026-12-05'), ms, { start: toDay('2026-10-05'), end: toDay('2027-06-30') })
  const iso = (r: { start: number; end: number } | null) => r && [toIso(r.start), toIso(r.end)]
  assert.deepEqual(iso(p[0].range), ['2026-12-01', '2026-12-31'])
  assert.equal(p[0].note, '12/01〜12/31')
  assert.deepEqual(iso(p[1].range), ['2026-10-01', '2026-12-31'])
  assert.equal(p[1].note, '10/01〜12/31')
  assert.deepEqual(iso(p[2].range), ['2026-11-30', '2026-12-11'])
  assert.equal(p[2].note, '〜12/11')
  assert.equal(p[3].note, '10/05〜6/30')
  assert.equal(presets(toDay('2027-01-01'), ms, p[3].range!)[2].range, null)
  // 2月は第1四半期
  assert.deepEqual(iso(presets(toDay('2027-02-10'), [], p[3].range!)[1].range), ['2027-01-01', '2027-03-31'])
})

test('ミニマップの月ラベル：狭ければ間引き、1月は年にする', () => {
  const r = { start: toDay('2026-11-10'), end: toDay('2028-02-10') }
  assert.equal(miniMonths(r, 2).length, 15)
  const thin = miniMonths(r, 0.2)
  assert.deepEqual(thin.map(m => m.text), ['2027年', '7月', '2028年'])
})
