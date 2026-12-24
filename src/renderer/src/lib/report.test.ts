// 報告用Excelのテスト（並び・親子・期間と、書き出したブックの中身）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ExcelJS from 'exceljs'
import { sheetCols, sheetRange, sheetRows } from './report.ts'
import { buildXlsx } from './excel.ts'
import { C, STATUS_HEX, STATUS_OTHER } from './sheetStyle.ts'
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
  assert.equal((ws.getCell('A4').fill as ExcelJS.FillPattern).fgColor?.argb, C.head)
  assert.equal(ws.getCell('A4').font.name, 'Arimo')
  // ガントは I列（9列目）から。12/01 が先頭、年月・日・曜日
  assert.deepEqual([ws.getCell(1, 9).value, ws.getCell(2, 9).value, ws.getCell(3, 9).value], ['2026/12', 1, '火'])
  const argb = (r: number, c: number) => (ws.getCell(r, c).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb
  const OPEN = 'FFED8077'
  // 5行目は KAN-4（12/01〜12/02）：バー2日は状態の色、12/05（土）は淡いグレー
  assert.equal(ws.getCell('A5').value, 'KAN-4')
  assert.deepEqual([argb(5, 9), argb(5, 10), argb(5, 11), argb(5, 13)], [OPEN, OPEN, undefined, C.off])
  // 日付のない課題はバーなし
  assert.equal(ws.getCell('A9').value, 'KAN-3')
  assert.equal(argb(9, 9), undefined)
  // 状態の列は状態の色に白い太字
  const st = ws.getCell(5, 7)
  assert.deepEqual([argb(5, 7), st.font.bold, st.font.color?.argb, st.alignment.horizontal], [OPEN, true, C.white, 'center'])
  // 子のいる課題（KAN-1、6行目）は太字と淡い帯、子（KAN-2）は件名を字下げ。子のいない「親」はふつうの行
  assert.deepEqual([ws.getCell('E6').font.bold, argb(6, 5)], [true, C.band])
  assert.equal(ws.getCell('E7').alignment.indent, 1)
  assert.deepEqual([!!ws.getCell('E5').font.bold, argb(5, 5)], [false, undefined])
  // バーの上下は白く空ける。隣の行と同じ線にする（6行目と7行目の間、12/03）
  assert.equal(ws.getCell(6, 11).border.bottom?.color?.argb, C.white)
  assert.deepEqual(ws.getCell(6, 11).border.bottom, ws.getCell(7, 11).border.top)
  // 今日（12/05＝13列目）の左に赤い線
  for (const y of [2, 3, 5, 9]) assert.equal(ws.getCell(y, 13).border.left?.color?.argb, C.today)
  assert.equal(ws.getCell(2, 13).font.color?.argb, C.today)
  // 目盛り線なし・A3横・横1ページ
  assert.equal(ws.views[0].showGridLines, false)
  assert.deepEqual([ws.pageSetup.orientation, ws.pageSetup.paperSize, ws.pageSetup.fitToPage, ws.pageSetup.fitToWidth, ws.pageSetup.fitToHeight], ['landscape', 8, true, 1, 0])
})

test('実績の下線と、追加した状態の色', async () => {
  const list: Issue[] = [
    { ...I('A-1', '2026-12-01', '2026-12-04'), status: '確認中', statusColor: '#f5d657', actualStart: '2026-12-02' }, // 進行中で予定超過（今日 12/05 まで）
    { ...I('A-2', '2026-12-02', '2026-12-08'), status: '処理済み', actualStart: '2026-12-02', actualEnd: '2026-12-03' }
  ]
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load((await buildXlsx('実績', list, [], today)).buffer as ArrayBuffer)
  const ws = wb.getWorksheet('ガント')!
  const under = (r: number, c: number) => ws.getCell(r, c).border.bottom?.color?.argb
  // ガントは8列目＝12/01 から。バーの外（12/05）でも実績があれば線を引く
  assert.deepEqual([8, 9, 12, 13].map(c => under(5, c)), [C.white, C.today, C.today, C.white])
  assert.deepEqual([9, 10, 11].map(c => under(6, c)), [C.act, C.act, C.white])
  // 明るい色の状態は、白では読めないので濃い文字
  assert.deepEqual([(ws.getCell(5, 7).fill as ExcelJS.FillPattern).fgColor?.argb, ws.getCell(5, 7).font.color?.argb], ['FFF5D657', C.ink])
  // 凡例は、出ている状態と実績だけ
  const text = (ws.getCell('A3').value as ExcelJS.CellRichTextValue).richText.map(t => t.text).join('')
  assert.match(text, /処理済み.*確認中.*実績　.*実績（予定超過）/)
  assert.doesNotMatch(text, /未対応/)
})

test('状態の色は theme.css（明るい表示）と同じ', () => {
  const css = readFileSync(new URL('../styles/theme.css', import.meta.url), 'utf8').split('[data-theme="dark"]{')[0]
  const v = (name: string) => new RegExp(`--st-${name}:(#[0-9A-F]{6})`, 'i').exec(css)?.[1]
  assert.deepEqual(STATUS_HEX, { 未対応: v('open'), 処理中: v('run'), 処理済み: v('fixed'), 完了: v('closed') })
  assert.equal(STATUS_OTHER, v('other'))
})
