// 大線表のExcel（exceljs）：左に工程の一覧（予定・完了・見込み・備考）、右に週ごとのマスで帯を塗る。
// 予定＝薄い青、進んだ分＝濃い青、見込み＝点線の枠、期日の週＝◆、今日の週＝見出しを赤
import ExcelJS from 'exceljs'
import { mondayOf, toDate, toIso, type Day } from './date.ts'

export interface PlanSheetRow {
  name: string
  /** 字下げ（0＝プロジェクトか工程、1＝工程の中、2＝さらに中） */
  level: number
  start: Day
  end: Day
  /** 期日（◆） */
  due: Day | null
  /** 全プロジェクトの行：工程の期日（◆を並べる） */
  dues: Day[]
  done: number | null
  all: number | null
  /** 進み（0〜1）。プロジェクトの行は null */
  progress: number | null
  forecast: Day | null
  memo: string
}

const FONT = { name: 'Arimo', size: 10, color: { argb: 'FF222222' } }
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const PLAN = 'FFC9D3E3', DONE = 'FF5C7CB0', HEAD = 'FFCCFFCC'
const md = (d: Day) => { const t = toDate(d); return `${t.getUTCMonth() + 1}/${t.getUTCDate()}` }

export async function buildPlanXlsx(title: string, rows: PlanSheetRow[], start: Day, end: Day, today: Day): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Backlog PM'
  const ws = wb.addWorksheet('大線表', { views: [{ state: 'frozen', xSplit: 7, ySplit: 3 }] })
  const heads = [['工程', 28], ['開始', 8], ['終了', 8], ['完了', 9], ['進み', 7], ['見込み', 8], ['備考', 36]] as const
  heads.forEach(([, w], i) => (ws.getColumn(i + 1).width = w))
  const weeks: Day[] = []
  for (let w = mondayOf(start); w <= end; w += 7) weeks.push(w)
  const g0 = heads.length + 1
  weeks.forEach((_, i) => (ws.getColumn(g0 + i).width = 3.2))

  // 1行目：題名、2行目：月、3行目：見出しと週の日
  ws.getCell(1, 1).value = title
  ws.getCell(1, 1).font = { ...FONT, size: 13, bold: true }
  ws.getCell(1, g0).value = `今日 ${toIso(today).replaceAll('-', '/')}`
  ws.getCell(1, g0).font = { ...FONT, color: { argb: 'FFD9534F' } }
  heads.forEach(([h], i) => {
    const c = ws.getCell(3, i + 1)
    c.value = h
    c.fill = fill(HEAD)
    c.font = { ...FONT, bold: true }
  })
  let lastMonth = -1
  weeks.forEach((w, i) => {
    const t = toDate(w), m = t.getUTCMonth()
    if (m !== lastMonth) {
      ws.getCell(2, g0 + i).value = `${t.getUTCMonth() === 0 || lastMonth < 0 ? `${t.getUTCFullYear()}/` : ''}${m + 1}月`
      ws.getCell(2, g0 + i).font = { ...FONT, size: 9 }
      lastMonth = m
    }
    const c = ws.getCell(3, g0 + i)
    c.value = t.getUTCDate()
    c.fill = fill(HEAD)
    const isToday = today >= w && today < w + 7
    c.font = { ...FONT, size: 8, color: { argb: isToday ? 'FFD9534F' : 'FF555555' }, bold: isToday }
    c.alignment = { horizontal: 'center' }
  })

  rows.forEach((r, ri) => {
    const y = 4 + ri
    const row = ws.getRow(y)
    row.height = r.level === 0 ? 18 : 15
    const vals: (string | number)[] = [
      r.name,
      md(r.start), md(r.end),
      r.all != null ? `${r.done} / ${r.all}件` : '',
      r.progress != null ? `${Math.round(r.progress * 100)}%` : '',
      r.forecast != null ? md(r.forecast) : '',
      r.memo
    ]
    vals.forEach((v, i) => {
      const c = ws.getCell(y, i + 1)
      c.value = v
      c.font = { ...FONT, bold: r.level === 0, color: { argb: i === 5 ? 'FFB0563F' : 'FF222222' } }
      c.alignment = { vertical: 'middle', indent: i === 0 ? r.level : 0, wrapText: i === 6 }
    })
    const p = r.progress ?? 0
    const doneTo = r.start + (r.end - r.start + 1) * p
    weeks.forEach((w, i) => {
      const c = ws.getCell(y, g0 + i)
      const we = w + 6
      const inPlan = we >= r.start && w <= r.end
      if (inPlan) c.fill = fill(r.progress != null && w < doneTo && w <= today ? DONE : PLAN)
      else if (r.forecast != null && we > r.end && w <= r.forecast) c.border = { top: { style: 'dotted', color: { argb: 'FF8FA3C2' } }, bottom: { style: 'dotted', color: { argb: 'FF8FA3C2' } } }
      const dues = r.due != null ? [r.due] : r.dues
      if (dues.some(d => d >= w && d <= we)) {
        c.value = '◆'
        c.font = { ...FONT, size: 9, color: { argb: 'FFC98A1B' } }
        c.alignment = { horizontal: 'center', vertical: 'middle' }
      }
      if (today >= w && today <= we) c.border = { ...c.border, left: { style: 'thin', color: { argb: 'FFD9534F' } } }
    })
  })
  // A3横（exceljs の型に A3 がないので番号で指定）に、横1ページで収める
  ws.pageSetup = { orientation: 'landscape', paperSize: 8 as unknown as ExcelJS.PaperSize, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  return new Uint8Array(await wb.xlsx.writeBuffer())
}
