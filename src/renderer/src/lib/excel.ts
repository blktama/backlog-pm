// 報告用Excelを作る（exceljs）。見た目は既存の報告用の形式に合わせる：
// 1〜3行目 タイトル（A1から状態列まで結合）と年月・日・曜日、4行目 見出し（#CCFFCC）、5行目から課題。Arimo 10pt
import ExcelJS from 'exceljs'
import { dow, isOff, toDate, toIso, type Day } from './date.ts'
import { sheetCols, sheetRange, sheetRows, type ExtraCol } from './report.ts'
import type { Issue } from './types.ts'

const FONT = { name: 'Arimo', size: 10, color: { argb: 'FF222222' } }
const HEAD = 'FFCCFFCC', OFF = 'FFC0C0C0', BAR = 'FF5B9BD5'
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const thin: Partial<ExcelJS.Borders> = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }
/** 幅 pt → Excelの列幅（標準フォントの文字数） */
const colWidth = (pt: number) => Math.max(1, (pt / 0.75 - 5) / 7)
const ymdSlash = (d: Day) => toIso(d).replaceAll('-', '/')
const DAY_W = 3

export async function buildXlsx(title: string, issues: Issue[], extras: ExtraCol[], today: Day): Promise<Uint8Array> {
  const rows = sheetRows(issues)
  const cols = sheetCols(extras, today)
  const range = sheetRange(rows, today)
  const days: Day[] = []
  for (let d = range.start; d <= range.end; d++) days.push(d)
  const g0 = cols.length + 1 // ガントの最初の列

  const wb = new ExcelJS.Workbook()
  wb.creator = 'Backlog PM'
  // 横スクロールしても残すのは「キー〜件名」まで（全部の列を残すと狭い画面でガントが見えない）
  const ws = wb.addWorksheet('ガント', { views: [{ state: 'frozen', xSplit: 5, ySplit: 4 }] })
  ws.properties.defaultRowHeight = 15
  cols.forEach((c, i) => (ws.getColumn(i + 1).width = colWidth(c.width)))
  days.forEach((_, i) => (ws.getColumn(g0 + i).width = DAY_W))

  // 1〜3行目：タイトルと、年月・日・曜日
  ws.mergeCells(1, 1, 3, cols.length)
  const t = ws.getCell(1, 1)
  t.value = `${title} ( ${ymdSlash(range.start)} - ${ymdSlash(range.end)} )`
  t.font = FONT
  t.alignment = { vertical: 'middle' }
  days.forEach((d, i) => {
    const date = toDate(d)
    // 年月は月の初日に。先頭の列は、すぐ次の月に変わるなら書かない（重なるため）
    const first = i === 0 && toDate(d + 5).getUTCMonth() === date.getUTCMonth()
    const m = ws.getCell(1, g0 + i)
    if (first || date.getUTCDate() === 1) m.value = `${date.getUTCFullYear()}/${date.getUTCMonth() + 1}`
    m.font = FONT
    const n = ws.getCell(2, g0 + i), w = ws.getCell(3, g0 + i)
    n.value = date.getUTCDate()
    w.value = '日月火水木金土'[dow(d)]
    for (const c of [n, w]) {
      c.font = FONT
      c.alignment = { horizontal: 'center' }
      if (isOff(d)) c.fill = fill(OFF)
    }
  })

  // 4行目：見出し
  const last = g0 + days.length - 1
  cols.forEach((c, i) => (ws.getCell(4, i + 1).value = c.head))
  for (let x = 1; x <= last; x++) {
    const c = ws.getCell(4, x)
    c.font = FONT
    c.fill = fill(HEAD)
    c.border = thin
  }

  // 5行目から：課題とバー
  rows.forEach((r, ri) => {
    const y = 5 + ri
    cols.forEach((c, i) => {
      const cell = ws.getCell(y, i + 1)
      const v = c.value(r)
      cell.value = c.date ? (v == null ? null : toDate(v as Day)) : (v as string)
      if (c.date) cell.numFmt = 'yyyy/mm/dd'
      cell.font = FONT
      cell.border = thin
    })
    days.forEach((d, i) => {
      const on = r.start != null && r.end != null && d >= r.start && d <= r.end
      if (on || isOff(d)) ws.getCell(y, g0 + i).fill = fill(on ? BAR : OFF)
    })
  })

  return new Uint8Array(await wb.xlsx.writeBuffer())
}
