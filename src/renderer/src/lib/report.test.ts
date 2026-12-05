// 報告用Excelのテスト（並び・親子・期間と、書き出したブックの中身）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { sheetCols, sheetRange, sheetRows } from './report.ts'
import { buildXlsx } from './excel.ts'
import { toDay } from './date.ts'
import type { Issue } from './types.ts'

const base: Issue = { key: '', projectKey: 'KAN', summary: '', assignee: '佐藤 健', status: '未対応', milestoneId: null, parentKey: null, start: null, due: null, actualStart: null, actualEnd: null, estimatedHours: null, actualHours: null, predecessors: [], issueType: 'タスク', categories: ['画面'], priority: null }
const I = (key: string, start: string | null, due: string | null, parentKey: string | null = null): Issue => ({ ...base, key, summary: `件名${key}`, start, due, parentKey })
const ISSUES = [
  I('KAN-2', '2026-12-03', '2026-12-08', 'KAN-1'),
  I('KAN-1', '2026-12-01', '2026-12-11'),
  I('KAN-3', null, null),
  I('KAN-4', '2026-12-01', '2026-12-02', 'KAN-99'), // 親が出力にない→親
  I('KAN-5', null, '2026-12-14')
]
const today = toDay('2026-12-05')

test('並び・親子・期間', () => {
  const rows = sheetRows(ISSUES)
  assert.deepEqual(rows.map(r => r.issue.key), ['KAN-4', 'KAN-1', 'KAN-2', 'KAN-5', 'KAN-3'])
  assert.deepEqual(rows.map(r => (r.child ? `子${r.parentKey}` : '親')), ['親', '親', '子KAN-1', '親', '親'])
  const r = sheetRange(rows, today)
  assert.deepEqual([r.start, r.end], [toDay('2026-12-01'), toDay('2026-12-14')])
  assert.deepEqual(sheetRange([], today), { start: today, end: today })
  // 打ち間違いの日付（2206年）は使わない。開始と期限が逆なら入れ替える
  const odd = sheetRows([I('X-1', '2026-12-10', '2206-12-01'), I('X-2', '2026-12-09', '2026-12-03')])
  assert.deepEqual(odd.map(r => [r.start, r.end]), [[toDay('2026-12-03'), toDay('2026-12-09')], [toDay('2026-12-10'), toDay('2026-12-10')]])
  // 長すぎる期間は約3年で打ち切る
  const long = sheetRange(sheetRows([I('Y-1', '2026-01-01', '2026-01-02'), I('Y-2', '2099-01-01', '2099-01-02')]), today)
  assert.equal(long.end - long.start + 1, 1096)
  // 足した列は状態の右
  assert.deepEqual(sheetCols(['plan', 'assignee'], today).map(c => c.head).slice(6), ['状態', '担当者', '予定開始', '予定終了'])
})

test('書き出したブック', async () => {
  const buf = await buildXlsx('基幹刷新', ISSUES, ['assignee'], today)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf.buffer as ArrayBuffer)
  const ws = wb.getWorksheet('ガント')!
  assert.equal(ws.getCell('A1').value, '基幹刷新 ( 2026/12/01 - 2026/12/14 )')
  assert.deepEqual((ws.getRow(4).values as unknown[]).slice(1, 9), ['キー', '親子', '親課題キー', '種別', '件名', 'カテゴリー', '状態', '担当者'])
  assert.equal(ws.getCell('A4').fill.type === 'pattern' && (ws.getCell('A4').fill as ExcelJS.FillPattern).fgColor?.argb, 'FFCCFFCC')
  assert.equal(ws.getCell('A4').font.name, 'Arimo')
  // ガントは I列（9列目）から。12/01 が先頭、年月・日・曜日
  assert.deepEqual([ws.getCell(1, 9).value, ws.getCell(2, 9).value, ws.getCell(3, 9).value], ['2026/12', 1, '火'])
  const argb = (r: number, c: number) => (ws.getCell(r, c).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb
  // 5行目は KAN-4（12/01〜12/02）：バー2日、12/05（土）はグレー
  assert.equal(ws.getCell('A5').value, 'KAN-4')
  assert.deepEqual([argb(5, 9), argb(5, 10), argb(5, 11), argb(5, 13)], ['FF5B9BD5', 'FF5B9BD5', undefined, 'FFC0C0C0'])
  // 日付のない課題はバーなし
  assert.equal(ws.getCell('A9').value, 'KAN-3')
  assert.equal(argb(9, 9), undefined)
})
