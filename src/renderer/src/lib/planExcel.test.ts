// 大線表のExcelのテスト（書き出したブックの中身）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { buildPlanXlsx, type PlanSheetRow } from './planExcel.ts'
import { C } from './sheetStyle.ts'
import { toDay } from './date.ts'

const D = toDay
const base: PlanSheetRow = { name: '', level: 0, start: 0, end: 0, due: null, dues: [], done: null, all: null, progress: null, forecast: null, memo: '' }
const PLAN = 'FFC9D3E3', DONE = 'FF5C7CB0', OVER = 'FFE17976'

test('書き出した大線表', async () => {
  // 週は 8列目＝11/30、12/7、12/14、12/21、12/28、1/4
  const rows: PlanSheetRow[] = [
    { ...base, name: '設計', start: D('2026-11-30'), end: D('2026-12-20'), due: D('2026-12-18'), done: 1, all: 4, progress: 0.25, at: D('2026-12-08'), forecast: D('2026-12-30'), memo: '確認待ち' },
    // 期日 12/13（日）。越えたのは翌日の 12/14 から
    { ...base, name: '画面', level: 1, start: D('2026-12-07'), end: D('2026-12-20'), progress: 0, over: [{ from: D('2026-12-13'), to: D('2026-12-20') }] }
  ]
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load((await buildPlanXlsx('大線表', rows, D('2026-12-01'), D('2027-01-08'), D('2026-12-09'))).buffer as ArrayBuffer)
  const ws = wb.getWorksheet('大線表')!
  const argb = (r: number, c: number) => (ws.getCell(r, c).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb
  // 日付はDate型、進捗・字下げ
  assert.ok(ws.getCell('B4').value instanceof Date)
  assert.equal(ws.getCell('B4').numFmt, 'yyyy/mm/dd')
  assert.deepEqual([ws.getCell('D4').value, ws.getCell('E4').value, ws.getCell('A5').alignment.indent], ['1 / 4件', '25%', 1])
  // 進んだ日（at）の週まで濃い青、残りは薄い青。期日を越えた週だけ赤
  assert.deepEqual([8, 9, 10].map(c => argb(4, c)), [DONE, DONE, PLAN])
  assert.deepEqual([8, 9, 10].map(c => argb(5, c)), [undefined, PLAN, OVER])
  // 期日の◆、見込みの点線、帯の上下の白、今日の週の赤い線
  assert.equal(ws.getCell(4, 10).value, '◆')
  assert.deepEqual([ws.getCell(4, 11).border.bottom?.style, ws.getCell(4, 12).border.bottom?.style, ws.getCell(4, 13).border.bottom?.style], ['mediumDashed', 'mediumDashed', 'thin'])
  assert.equal(ws.getCell(4, 9).border.bottom?.color?.argb, C.white)
  for (const y of [3, 4, 5]) assert.equal(ws.getCell(y, 9).border.left?.color?.argb, C.today)
  // 先頭の週は、次の週で月が変わるので月を書かない（重なるため）
  assert.deepEqual([8, 9, 13].map(c => ws.getCell(2, c).value), [null, '2026/12月', '2027/1月'])
  assert.equal(ws.views[0].showGridLines, false)
  assert.deepEqual([ws.pageSetup.orientation, ws.pageSetup.paperSize, ws.pageSetup.fitToWidth, ws.pageSetup.fitToHeight], ['landscape', 8, 1, 0])
})
