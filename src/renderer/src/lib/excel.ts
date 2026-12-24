// 報告用Excelを作る（exceljs）。1〜3行目 タイトル・凡例（A列から表の右端まで）と年月・日・曜日、4行目 見出し、5行目から課題。Arimo 10pt
// バーと状態の列はBacklogの状態の色。バーの上下は白く空けて1本ずつに見せ、実績は下線で示す
import ExcelJS from 'exceljs'
import { actualSpan } from './bars.ts'
import { dow, isOff, toDate, toIso, type Day } from './date.ts'
import { sheetCols, sheetRange, sheetRows, type ExtraCol } from './report.ts'
import { C, font, legend, onArgb, pageSetup, statusArgb, STATUS_HEX, styler, type Side } from './sheetStyle.ts'
import type { Issue } from './types.ts'

/** 幅 pt → Excelの列幅（標準フォントの文字数） */
const colWidth = (pt: number) => Math.max(1, (pt / 0.75 - 5) / 7)
const ymdSlash = (d: Day) => toIso(d).replaceAll('-', '/')
const DAY_W = 3
const ROW_H = 21
/** 中央にそろえる列（日付の列も） */
const CENTER = new Set(['親子', '状態', '差異'])

export async function buildXlsx(title: string, issues: Issue[], extras: ExtraCol[], today: Day): Promise<Uint8Array> {
  const rows = sheetRows(issues)
  const cols = sheetCols(extras, today)
  const range = sheetRange(rows, today)
  const days: Day[] = []
  for (let d = range.start; d <= range.end; d++) days.push(d)
  const g0 = cols.length + 1 // ガントの最初の列
  const actuals = rows.map(r => actualSpan(r.issue, today))
  /** この出力の中に子がいる課題（親子の列は、子のいない課題も「親」になるので別に数える） */
  const parents = new Set(rows.filter(r => r.child).map(r => r.parentKey))

  const wb = new ExcelJS.Workbook()
  wb.creator = 'Backlog PM'
  // 横スクロールしても残すのは「キー〜件名」まで（全部の列を残すと狭い画面でガントが見えない）
  const ws = wb.addWorksheet('ガント', { views: [{ state: 'frozen', xSplit: 5, ySplit: 4, showGridLines: false }], pageSetup: pageSetup(4) })
  const look = styler()
  ws.properties.defaultRowHeight = 15
  cols.forEach((c, i) => (ws.getColumn(i + 1).width = colWidth(c.width)))
  days.forEach((_, i) => (ws.getColumn(g0 + i).width = DAY_W))
  ;[22, 18, 18, 22].forEach((h, i) => (ws.getRow(i + 1).height = h))

  // 1〜2行目：タイトル、3行目：凡例（出ている状態と、あれば実績）
  ws.mergeCells(1, 1, 2, cols.length)
  ws.getCell(1, 1).value = `${title} ( ${ymdSlash(range.start)} - ${ymdSlash(range.end)} )`
  look(ws.getCell(1, 1), { font: font({ size: 16, bold: true }), align: { vertical: 'middle' } })
  ws.mergeCells(3, 1, 3, cols.length)
  const order = Object.keys(STATUS_HEX)
  const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : order.length)
  const statuses = [...new Map(rows.map(r => [r.issue.status, statusArgb(r.issue)] as const))].sort((a, b) => rank(a[0]) - rank(b[0]))
  const marks = statuses.map(([label, argb]) => ({ mark: '■', argb, label }))
  if (actuals.some(a => a && !a.late)) marks.push({ mark: '━', argb: C.act, label: '実績' })
  if (actuals.some(a => a?.late)) marks.push({ mark: '━', argb: C.today, label: '実績（予定超過）' })
  if (marks.length) ws.getCell(3, 1).value = legend(marks)
  look(ws.getCell(3, 1), { align: { vertical: 'middle' } })

  // 1〜4行目の右：年月・日・曜日（4行目は見出しの帯の続き。今日の列に▼）
  days.forEach((d, i) => {
    const date = toDate(d), x = g0 + i
    const monthTop = date.getUTCDate() === 1
    // 年月は月の初日に。先頭の列は、すぐ次の月に変わるなら書かない（重なるため）
    const first = i === 0 && toDate(d + 5).getUTCMonth() === date.getUTCMonth()
    if (first || monthTop) ws.getCell(1, x).value = `${date.getUTCFullYear()}/${date.getUTCMonth() + 1}`
    ws.getCell(2, x).value = date.getUTCDate()
    ws.getCell(3, x).value = '日月火水木金土'[dow(d)]
    const isToday = d === today
    if (isToday) ws.getCell(4, x).value = '▼'
    const left: Side | null = isToday ? 'today' : monthTop ? 'month' : null
    const argb = isToday ? C.today : !isOff(d) ? C.ink : dow(d) === 6 ? C.sat : C.sun
    const bg = isToday ? C.todayBg : C.head
    look(ws.getCell(1, x), { font: font({ bold: true }), fill: C.head, sides: { left: monthTop ? 'month' : null }, align: { vertical: 'middle' } })
    for (const y of [2, 3]) look(ws.getCell(y, x), { font: font({ size: 9, bold: isToday, argb }), fill: bg, sides: { left }, align: { horizontal: 'center', vertical: 'middle' } })
    look(ws.getCell(4, x), { font: font({ size: 8, argb: C.today }), fill: bg, sides: { left, bottom: 'head' }, align: { horizontal: 'center', vertical: 'middle' } })
  })

  // 4行目：見出し
  cols.forEach((c, i) => {
    const cell = ws.getCell(4, i + 1)
    cell.value = c.head
    look(cell, {
      font: font({ bold: true }), fill: C.head, sides: { top: 'line', bottom: 'head' },
      align: { horizontal: c.date || CENTER.has(c.head) ? 'center' : 'left', vertical: 'middle' }
    })
  })

  // 5行目から：課題とバー
  const barOn = (ri: number, d: Day) => {
    const r = rows[ri]
    return !!r && r.start != null && r.end != null && d >= r.start && d <= r.end
  }
  /** 行 ri の上の罫線（ri＝行数なら最後の行の下）。上の行の実績 → バーのすき間 → 薄い線。隣り合うセルで同じ線にして、食い違わないようにする */
  const edge = (ri: number, d: Day): Side => {
    if (ri === 0) return 'head'
    const a = actuals[ri - 1]
    if (a && d >= a.start && d <= a.end) return a.late ? 'late' : 'act'
    return barOn(ri - 1, d) || barOn(ri, d) ? 'gap' : 'line'
  }
  const status = cols.findIndex(c => c.head === '状態')
  /** 表の列 i の左の罫線（i＝列数なら表の右端） */
  const vline = (i: number): Side => (i === cols.length && days[0] === today ? 'today' : i === status || i === status + 1 ? 'gap' : 'line')

  rows.forEach((r, ri) => {
    const y = 5 + ri
    ws.getRow(y).height = ROW_H
    const parent = parents.has(r.issue.key)
    const hue = statusArgb(r.issue)
    cols.forEach((c, i) => {
      const cell = ws.getCell(y, i + 1)
      const v = c.value(r)
      cell.value = c.date ? (v == null ? null : toDate(v as Day)) : (v as string)
      const badge = i === status
      const h: Side = badge ? 'gap' : 'line'
      look(cell, {
        font: badge ? font({ bold: true, argb: onArgb(hue) }) : font({ bold: parent }),
        fill: badge ? hue : parent ? C.band : null,
        sides: { top: ri === 0 ? 'head' : h, bottom: h, left: vline(i), right: vline(i + 1) },
        align: { vertical: 'middle', ...(c.date || CENTER.has(c.head) ? { horizontal: 'center' } : c.head === '件名' && r.child ? { horizontal: 'left', indent: 1 } : {}) },
        numFmt: c.date ? 'yyyy/mm/dd' : undefined
      })
    })
    days.forEach((d, i) => {
      const on = barOn(ri, d)
      // 縦の線は今日と月の変わり目だけ（バーの中では切らない）
      const left: Side | null = d === today ? 'today' : !on && toDate(d).getUTCDate() === 1 ? 'month' : null
      look(ws.getCell(y, g0 + i), {
        fill: on ? hue : isOff(d) ? (parent ? C.bandOff : C.off) : parent ? C.band : null,
        sides: { top: edge(ri, d), bottom: edge(ri + 1, d), left }
      })
    })
  })

  return new Uint8Array(await wb.xlsx.writeBuffer())
}
