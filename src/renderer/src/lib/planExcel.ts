// 大線表のExcel（exceljs）：左に工程の一覧（予定・完了・見込み・備考）、右に週ごとのマスで帯を塗る。
// 予定＝薄い青、進んだ分＝濃い青、期日を越えた分＝赤、見込み＝点線、期日の週＝◆、今日の週＝見出しと左端の線を赤
import ExcelJS from 'exceljs'
import { mondayOf, toDate, toIso, type Day } from './date.ts'
import { C, font, legend, pageSetup, styler, type Side } from './sheetStyle.ts'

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
  /** 進み（0〜1） */
  progress: number | null
  /** 進んだ日（アーンドスケジュール）。無ければ進み率で計算 */
  at?: number
  /** マイルストーン期日越えの範囲（from は期日。越えたのはその翌日から to まで） */
  over?: { from: Day; to: Day }[]
  forecast: Day | null
  memo: string
}

/** 帯の色。theme.css の --mp-plan・--mp-prog・--late（78%）・--ms・--mp-late と同じ色味 */
const BAR = { plan: 'FFC9D3E3', done: 'FF5C7CB0', over: 'FFE17976' }
const DUE = 'FFC98A1B', DUE_ON = 'FFFFE9A8', FORECAST = 'FFB0563F'
type Kind = keyof typeof BAR | 'forecast'

const HEADS = [['工程', 30], ['開始', 12], ['終了', 12], ['完了', 11], ['進み', 8], ['見込み', 12], ['備考', 40]] as const
const MEMO_W = HEADS[6][1]
/** 備考の行数の目安（全角は2文字分。3行まで） */
const memoLines = (s: string) => Math.min(3, s.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil([...l].reduce((w, ch) => w + (ch.charCodeAt(0) < 256 ? 1 : 2), 0) / (MEMO_W - 2))), 0))

export async function buildPlanXlsx(title: string, rows: PlanSheetRow[], start: Day, end: Day, today: Day): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Backlog PM'
  const ws = wb.addWorksheet('大線表', { views: [{ state: 'frozen', xSplit: 7, ySplit: 3, showGridLines: false }], pageSetup: pageSetup(3) })
  const look = styler()
  HEADS.forEach(([, w], i) => (ws.getColumn(i + 1).width = w))
  const weeks: Day[] = []
  for (let w = mondayOf(start); w <= end; w += 7) weeks.push(w)
  const g0 = HEADS.length + 1
  weeks.forEach((_, i) => (ws.getColumn(g0 + i).width = 3.2))
  ;[30, 18, 22].forEach((h, i) => (ws.getRow(i + 1).height = h))

  /** その週のマスに描くもの */
  const kindOf = (r: PlanSheetRow, w: Day): Kind | null => {
    const we = w + 6, p = r.progress ?? 0
    if (r.over?.some(o => we > o.from && w <= o.to)) return 'over'
    if (we >= r.start && w <= r.end) {
      const doneTo = p >= 1 ? r.end + 1 : r.at != null ? r.at : r.start + (r.end - r.start + 1) * p
      return p > 0 && w < doneTo && r.start <= today ? 'done' : 'plan'
    }
    return r.forecast != null && we > r.end && w <= r.forecast ? 'forecast' : null
  }
  const kinds = rows.map(r => weeks.map(w => kindOf(r, w)))
  const has = (k: Kind) => kinds.some(l => l.includes(k))

  // 1行目：題名と今日、2行目：凡例と月、3行目：見出しと週の日
  ws.getCell(1, 1).value = title
  look(ws.getCell(1, 1), { font: font({ size: 16, bold: true }), align: { vertical: 'middle' } })
  ws.getCell(1, g0).value = `今日 ${toIso(today).replaceAll('-', '/')}`
  look(ws.getCell(1, g0), { font: font({ bold: true, argb: C.today }), align: { vertical: 'middle' } })
  ws.mergeCells(2, 1, 2, HEADS.length)
  ws.getCell(2, 1).value = legend([
    { mark: '■', argb: BAR.plan, label: '予定' },
    { mark: '■', argb: BAR.done, label: '進んだ分' },
    ...(has('over') ? [{ mark: '■', argb: BAR.over, label: '期日を越えた予定' }] : []),
    ...(has('forecast') ? [{ mark: '┅', argb: 'FF8FA3C2', label: '見込み' }] : []),
    { mark: '◆', argb: DUE, label: '期日' }
  ])
  look(ws.getCell(2, 1), { align: { vertical: 'middle' } })
  HEADS.forEach(([h], i) => {
    const c = ws.getCell(3, i + 1)
    c.value = h
    look(c, { font: font({ bold: true }), fill: C.head, sides: { top: 'line', bottom: 'head' }, align: { horizontal: i > 0 && i < 6 ? 'center' : 'left', vertical: 'middle' } })
  })
  let lastMonth = -1, labeled = false
  /** 月が変わる週（縦の線を引く） */
  const monthTop = weeks.map((w, i) => {
    const t = toDate(w), m = t.getUTCMonth(), top = m !== lastMonth
    const mc = ws.getCell(2, g0 + i), c = ws.getCell(3, g0 + i)
    // 先頭の週は、次の週で月が変わるなら書かない（重なるため）。年は最初に書く月と1月に付ける
    if (top && !(i === 0 && weeks.length > 1 && toDate(w + 7).getUTCMonth() !== m)) {
      mc.value = `${m === 0 || !labeled ? `${t.getUTCFullYear()}/` : ''}${m + 1}月`
      labeled = true
    }
    lastMonth = m
    look(mc, { font: font({ size: 9, bold: true }), fill: C.head, sides: { left: top ? 'month' : null }, align: { vertical: 'middle' } })
    c.value = t.getUTCDate()
    const isToday = today >= w && today < w + 7
    look(c, {
      font: font({ size: 8, bold: isToday, argb: isToday ? C.today : C.sub }), fill: isToday ? C.todayBg : C.head,
      sides: { left: isToday ? 'today' : top ? 'month' : null, bottom: 'head' }, align: { horizontal: 'center', vertical: 'middle' }
    })
    return top
  })

  /** 行 ri の上の罫線（ri＝行数なら最後の行の下）。見込みの点線 → 帯のすき間 → 薄い線。隣り合うセルで同じ線にする */
  const edge = (ri: number, wi: number): Side => {
    if (ri === 0) return 'head'
    const a = kinds[ri - 1][wi], b = kinds[ri]?.[wi]
    return a === 'forecast' || b === 'forecast' ? 'forecast' : a || b ? 'gap' : 'line'
  }
  // 中の行（課題など）も出ているときだけ、いちばん上の段の行に地を敷く（全部の行に敷いても見分けにならない）
  const nested = rows.some(r => r.level > 0)

  rows.forEach((r, ri) => {
    const y = 4 + ri
    const top = r.level === 0
    const bg = top && nested ? C.band : null
    ws.getRow(y).height = Math.max(top ? 22 : 20, r.memo ? memoLines(r.memo) * 13 + 6 : 0)
    const vals: (string | Date | null)[] = [
      r.name,
      toDate(r.start), toDate(r.end),
      r.all != null ? `${r.done} / ${r.all}件` : null,
      r.progress != null ? `${Math.round(r.progress * 100)}%` : null,
      r.forecast != null ? toDate(r.forecast) : null,
      r.memo || null
    ]
    vals.forEach((v, i) => {
      const c = ws.getCell(y, i + 1)
      c.value = v
      look(c, {
        font: font({ bold: top && i < 6, argb: i === 5 ? FORECAST : i === 6 ? C.sub : C.ink }),
        fill: bg,
        sides: { top: ri === 0 ? 'head' : 'line', bottom: 'line', left: 'line', right: i === 6 && today >= weeks[0] && today < weeks[0] + 7 ? 'today' : 'line' },
        align: i === 0 ? { horizontal: 'left', vertical: 'middle', indent: r.level } : i === 6 ? { horizontal: 'left', vertical: 'middle', wrapText: true } : { horizontal: 'center', vertical: 'middle' },
        numFmt: v instanceof Date ? 'yyyy/mm/dd' : undefined
      })
    })
    const dues = r.due != null ? [r.due] : r.dues
    weeks.forEach((w, i) => {
      const c = ws.getCell(y, g0 + i)
      const k = kinds[ri][i]
      const bar = k && k !== 'forecast' ? k : null
      if (dues.some(d => d >= w && d <= w + 6)) c.value = '◆'
      look(c, {
        font: font({ size: 10, argb: bar === 'done' || bar === 'over' ? DUE_ON : DUE }),
        fill: bar ? BAR[bar] : bg,
        sides: { top: edge(ri, i), bottom: edge(ri + 1, i), left: today >= w && today <= w + 6 ? 'today' : monthTop[i] && !bar ? 'month' : null },
        align: { horizontal: 'center', vertical: 'middle' }
      })
    })
  })
  return new Uint8Array(await wb.xlsx.writeBuffer())
}
