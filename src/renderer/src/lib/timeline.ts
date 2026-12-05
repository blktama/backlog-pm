// 時間軸の計算（表示範囲・ズーム・ヘッダの目盛り・ミニマップ）
import { type Day, toDay, toDate, dow, isHoliday, isWeekend, fmtMD, mondayOf, addMonths, firstOfMonth } from './date.ts'
import type { Issue, Milestone } from './types.ts'

export type Zoom = 'day' | 'week' | 'month' | 'quarter'
export const ZOOMS: Zoom[] = ['day', 'week', 'month', 'quarter']
export const ZOOM_LABEL: Record<Zoom, string> = { day: '日', week: '週', month: '月', quarter: '四半期' }
/** 1日あたりの幅(px) */
export const PPD: Record<Zoom, number> = { day: 28, week: 12, month: 4, quarter: 1.5 }

export interface Range { start: Day; end: Day }

/** 全体の範囲：課題・マイルストーンの最も早い日〜最も遅い日に前後2週間の余白（左端は月曜に揃える） */
export function fullRange(issues: Issue[], milestones: Milestone[], today: Day): Range {
  const days: Day[] = [today]
  for (const i of issues) for (const s of [i.start, i.due, i.actualStart, i.actualEnd]) if (s) days.push(toDay(s))
  for (const m of milestones) if (m.due) days.push(toDay(m.due))
  return { start: mondayOf(Math.min(...days) - 14), end: Math.max(...days) + 14 }
}

/** 起点を含むように範囲を広げる（起点が範囲外でもスクロールで行けるように） */
export function includeDay(r: Range, d: Day): Range {
  return { start: Math.min(r.start, mondayOf(d)), end: Math.max(r.end, d + 14) }
}

export interface Label { x: number; text: string; strong?: boolean }
export interface Line { x: number }
export interface OffCol { x: number; w: number; holiday: boolean }

export interface Header { top: Label[]; bottom: Label[]; lines: Line[] }

/** ヘッダの目盛り（上段＝年月または年、下段＝日・週・月・四半期） */
export function header(r: Range, zoom: Zoom, ppd = PPD[zoom]): Header {
  const top: Label[] = [], bottom: Label[] = [], lines: Line[] = []
  for (let d = r.start; d <= r.end; d++) {
    const t = toDate(d), date = t.getUTCDate(), m = t.getUTCMonth(), y = t.getUTCFullYear()
    const x = (d - r.start) * ppd
    const first = d === r.start
    if (zoom === 'day' || zoom === 'week') {
      // 上段：月初（左端は月の前半なら表示）に「YYYY年M月」
      if (date === 1 || (first && date < 20)) top.push({ x: x + 6, text: `${y}年${m + 1}月` })
    } else if ((m === 0 && date === 1) || (first && m < 9)) {
      top.push({ x: x + 6, text: `${y}年` })
    }
    if (zoom === 'day') {
      bottom.push({ x: x + ppd / 2, text: String(date) })
      if (dow(d) === 1) lines.push({ x })
    } else if (zoom === 'week') {
      if (dow(d) === 1) { bottom.push({ x: x + 3, text: fmtMD(d) }); lines.push({ x }) }
    } else if (zoom === 'month') {
      if (date === 1) { bottom.push({ x: x + 4, text: `${m + 1}月` }); lines.push({ x }) }
    } else if (date === 1 && m % 3 === 0) {
      bottom.push({ x: x + 4, text: `${m + 1}〜${m + 3}月` }); lines.push({ x })
    }
  }
  return { top, bottom, lines }
}

/** 土日・祝日の網掛け（細かすぎる表示単位では出さない。モックと同じ条件） */
export function offCols(r: Range, zoom: Zoom, ppd = PPD[zoom]): OffCol[] {
  const out: OffCol[] = []
  for (let d = r.start; d <= r.end; d++) {
    const x = (d - r.start) * ppd
    if (isHoliday(d) && ppd >= 6) out.push({ x, w: ppd, holiday: true })
    else if (isWeekend(d) && ppd >= 4) out.push({ x, w: ppd, holiday: false })
  }
  return out
}

/** ミニマップの線：マイルストーンごとの期間（配下課題の最早開始〜最遅期限）を3段に詰めて並べる */
export interface MiniSpan { start: Day; end: Day; lane: number }
export function miniSpans(issues: Issue[], milestones: Milestone[]): MiniSpan[] {
  const spans: { start: Day; end: Day }[] = []
  for (const m of milestones) {
    const ds = issues.filter(i => i.milestoneId === m.id).flatMap(i => [i.start, i.due]).filter((s): s is string => !!s).map(toDay)
    if (ds.length) spans.push({ start: Math.min(...ds), end: Math.max(...ds) })
  }
  spans.sort((a, b) => a.start - b.start)
  const laneEnd = [-Infinity, -Infinity, -Infinity]
  return spans.map(s => {
    let lane = laneEnd.findIndex(e => e < s.start)
    if (lane < 0) lane = laneEnd.indexOf(Math.min(...laneEnd))
    laneEnd[lane] = s.end
    return { ...s, lane }
  })
}

/** ミニマップの月ラベル（範囲内の各月初） */
export function miniMonths(r: Range, pxPerDay = Infinity): { day: Day; text: string }[] {
  // 月の幅が狭くて重なるときは間引く（2・3・6・12か月おき）。1月は年を出す
  const step = [1, 2, 3, 6, 12].find(n => n * 30 * pxPerDay >= 36) ?? 12
  const out: { day: Day; text: string }[] = []
  for (let d = addMonths(r.start, 1); d <= r.end; d = addMonths(d, 1)) {
    const t = toDate(d), m = t.getUTCMonth() + 1
    if ((m - 1) % step) continue
    out.push({ day: d, text: m === 1 && step > 1 ? `${t.getUTCFullYear()}年` : `${m}月` })
  }
  return out
}

/** 範囲全体が幅に収まる最も細かい表示単位（収まらなければ四半期） */
export function fitZoom(r: Range, width: number): Zoom {
  return ZOOMS.find(z => (r.end - r.start + 1) * PPD[z] <= width) ?? 'quarter'
}

/** 範囲プリセット（今月／今四半期／次のマイルストーンまで／全期間）。note はメニュー右に出す期間 */
export interface Preset { id: 'month' | 'quarter' | 'ms' | 'all'; label: string; note: string; range: Range | null }
export function presets(today: Day, milestones: Milestone[], full: Range): Preset[] {
  const mon = (d: Day) => toDate(d).getUTCMonth() + 1
  const m0 = firstOfMonth(today)
  const q0 = addMonths(m0, -((mon(today) - 1) % 3))
  const next = milestones.flatMap(m => (m.due ? [toDay(m.due)] : [])).filter(d => d >= today).sort((a, b) => a - b)[0]
  return [
    { id: 'month', label: '今月', note: `${fmtMD(m0)}〜${fmtMD(addMonths(m0, 1) - 1)}`, range: { start: m0, end: addMonths(m0, 1) - 1 } },
    { id: 'quarter', label: '今四半期', note: `${fmtMD(q0)}〜${fmtMD(addMonths(q0, 3) - 1)}`, range: { start: q0, end: addMonths(q0, 3) - 1 } },
    next === undefined
      ? { id: 'ms', label: '次のマイルストーンまで', note: 'なし', range: null }
      : { id: 'ms', label: '次のマイルストーンまで', note: `〜${fmtMD(next)}`, range: { start: mondayOf(today), end: next } },
    { id: 'all', label: '全期間', note: `${fmtMD(full.start)}〜${fmtMD(full.end)}`, range: full }
  ]
}
