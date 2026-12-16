// 表の列：選べる列の定義（並び順・見出し・幅）と、差異の表示
import { type Day } from './date.ts'
import { actualSpan, planSpan, slip, isDone } from './bars.ts'
import type { Issue } from './types.ts'

/** 選べる列（件名とチェック欄は常に出す） */
export type ColId = 'key' | 'assignee' | 'status' | 'hours' | 'start' | 'end' | 'diff' | 'milestone' | 'type' | 'category' | 'priority' | CustomColId
/** カスタム属性の列：'f:<属性の名前>'（名前で持つので、同じ名前の属性があるプロジェクトならどれでも出る） */
export type CustomColId = `f:${string}`
export const isCustomCol = (id: string): id is CustomColId => id.startsWith('f:')
export const customCol = (name: string): CustomColId => `f:${name}`
/** カスタム属性の列の幅 */
export const CUSTOM_W = 96

/** 並び順どおり。menu は列メニューでの名前 */
export const COL_DEFS: { id: Exclude<ColId, CustomColId>; label: string; menu: string; width: number }[] = [
  { id: 'key', label: 'キー', menu: 'キー', width: 66 },
  { id: 'assignee', label: '担当', menu: '担当', width: 52 },
  { id: 'status', label: '状態', menu: '状態', width: 78 },
  { id: 'hours', label: '工数h', menu: '工数h（予定/実績）', width: 56 },
  { id: 'start', label: '開始', menu: '開始（予定/実績）', width: 58 },
  { id: 'end', label: '終了', menu: '終了（予定/実績）', width: 58 },
  { id: 'diff', label: '差異', menu: '差異', width: 56 },
  { id: 'milestone', label: 'マイルストーン', menu: 'マイルストーン', width: 104 },
  { id: 'type', label: '種別', menu: '種別', width: 58 },
  { id: 'category', label: 'カテゴリー', menu: 'カテゴリー', width: 68 },
  { id: 'priority', label: '優先度', menu: '優先度', width: 56 }
]

export const DEFAULT_COLUMNS: ColId[] = ['assignee', 'status', 'hours']
export const CHECK_W = 32
export const NAME_W = 220
/** 件名列の幅の範囲（表とガントの境目のドラッグで変える） */
export const NAME_MIN = 120
export const NAME_MAX = 640

/** 表に出す列（決まった列の順、カスタム属性の列は選んだ順で後ろ）。たたんだときはキーと件名だけ */
export function visibleCols(columns: ColId[], folded: boolean): ColId[] {
  if (folded) return ['key']
  return [...COL_DEFS.filter(d => columns.includes(d.id)).map(d => d.id), ...columns.filter(isCustomCol)]
}

/** 列の見出しと幅（件名・チェック以外） */
export const colDef = (id: ColId): { label: string; width: number } =>
  isCustomCol(id) ? { label: id.slice(2), width: CUSTOM_W } : COL_DEFS.find(d => d.id === id)!

/**
 * 差異（終了の予定と実績の差、営業日）。
 * 完了していれば「+2日」「-1日」「±0」、予定開始を過ぎて未着手なら「未着手」、それ以外は空
 */
export function diffCell(is: Issue, today: Day): { text: string; tone: 'late' | 'muted' | null } {
  const ps = planSpan(is), ac = actualSpan(is, today)
  if (ps && ac && ac.ended) {
    const d = slip(ps.end, ac.end)
    return { text: d > 0 ? `+${d}日` : d < 0 ? `${d}日` : '±0', tone: d > 0 ? 'late' : null }
  }
  if (ps && !ac && !isDone(is) && today > ps.start) return { text: '未着手', tone: 'muted' }
  return { text: '', tone: null }
}
