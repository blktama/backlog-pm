// 報告用Excelの中身（行・列・期間）。既存の報告用の形式：キー／親子／親課題キー／種別／件名／カテゴリー／状態＋日付のガント
import { isValidDay, toDay, type Day } from './date.ts'
import { diffCell } from './columns.ts'
import type { Issue } from './types.ts'

/** 出力時に足せる列 */
export type ExtraCol = 'assignee' | 'plan' | 'actual' | 'diff'
export const EXTRA_COLS: { id: ExtraCol; label: string }[] = [
  { id: 'assignee', label: '担当者' },
  { id: 'plan', label: '予定開始・予定終了' },
  { id: 'actual', label: '実績開始・実績終了' },
  { id: 'diff', label: '差異（営業日）' }
]

/** 表の列（見出し・幅 pt）。足した列は「状態」の右に入る */
export interface SheetCol { head: string; width: number; value: (r: SheetRow) => string | Day | null; date?: boolean }

export interface SheetRow {
  issue: Issue
  child: boolean
  parentKey: string
  start: Day | null
  end: Day | null
}

const BASE: SheetCol[] = [
  { head: 'キー', width: 107, value: r => r.issue.key },
  { head: '親子', width: 62, value: r => (r.child ? '子' : '親') },
  { head: '親課題キー', width: 113, value: r => r.parentKey },
  { head: '種別', width: 66, value: r => r.issue.issueType ?? '' },
  { head: '件名', width: 290, value: r => r.issue.summary },
  { head: 'カテゴリー', width: 80, value: r => r.issue.categories.join(', ') },
  { head: '状態', width: 70, value: r => r.issue.status }
]
/** 日付（2000〜2100年の外は打ち間違いとみなして使わない） */
const day = (s: string | null) => {
  const d = s ? toDay(s) : null
  return d != null && isValidDay(d) ? d : null
}
/** ガントにする日数の上限（約3年。Excelの列の上限より十分小さく） */
export const MAX_DAYS = 1096

export function sheetCols(extras: ExtraCol[], today: Day): SheetCol[] {
  const out = [...BASE]
  if (extras.includes('assignee')) out.push({ head: '担当者', width: 80, value: r => r.issue.assignee ?? '' })
  if (extras.includes('plan')) out.push({ head: '予定開始', width: 70, date: true, value: r => day(r.issue.start) }, { head: '予定終了', width: 70, date: true, value: r => day(r.issue.due) })
  if (extras.includes('actual')) out.push({ head: '実績開始', width: 70, date: true, value: r => day(r.issue.actualStart) }, { head: '実績終了', width: 70, date: true, value: r => day(r.issue.actualEnd) })
  if (extras.includes('diff')) out.push({ head: '差異', width: 56, value: r => diffCell(r.issue, today).text })
  return out
}

/**
 * 出力する行。開始日順（同じなら期限日順、日付のないものは最後）。
 * 親課題が同じ出力の中にあれば「子」と親課題キー、なければ「親」
 */
export function sheetRows(issues: Issue[]): SheetRow[] {
  const keys = new Set(issues.map(i => i.key))
  const rows = issues.map(i => {
    const s = day(i.start), d = day(i.due)
    const child = !!i.parentKey && keys.has(i.parentKey)
    // 片方しかなければ1日だけのバー。開始と期限が逆なら入れ替える
    const a = s ?? d, b = d ?? s
    return { issue: i, child, parentKey: child ? i.parentKey! : '', start: a != null && b != null ? Math.min(a, b) : a, end: a != null && b != null ? Math.max(a, b) : b }
  })
  const k = (v: Day | null) => (v == null ? Infinity : v)
  return rows.sort((a, b) => k(day(a.issue.start)) - k(day(b.issue.start)) || k(day(a.issue.due)) - k(day(b.issue.due)))
}

/** ガントの期間：最も早い開始〜最も遅い終了（日付のある課題がなければ今日だけ） */
export function sheetRange(rows: SheetRow[], today: Day): { start: Day; end: Day } {
  const ds = rows.flatMap(r => [r.start, r.end]).filter((d): d is Day => d != null)
  if (!ds.length) return { start: today, end: today }
  const start = Math.min(...ds)
  return { start, end: Math.min(Math.max(...ds), start + MAX_DAYS - 1) }
}
