// メンバー画面の負荷：人×週のヒートマップ（課題数・予定時間）の集計
import { type Day, bizDiff, isoWeek, toDate } from './date.ts'
import { isDone, planSpan } from './bars.ts'
import type { Issue, StatusName } from './types.ts'

export type Metric = 'count' | 'hours' | 'remain'

export interface LoadFilters {
  /** プロジェクトキー。null＝すべて */
  projects: string[] | null
  /** 状態。null＝すべて */
  statuses: StatusName[] | null
}

/**
 * 負荷に数える課題：条件に合い、担当者と予定日があり、子を持たない課題
 * （子を持つ親は子の取りまとめなので、二重に数えないよう除く）
 */
export function loadIssues(all: Issue[], f: LoadFilters): Issue[] {
  const parents = new Set(all.flatMap(i => (i.parentKey ? [i.parentKey] : [])))
  return all.filter(i =>
    (!f.projects || f.projects.includes(i.projectKey)) &&
    (!f.statuses || f.statuses.includes(i.status)) &&
    !!i.assignee && validSpan(i) && !parents.has(i.key))
}

/** 条件に合い担当者がいるが予定日未設定の子なし課題の件数（メンバー別） */
export function noPlanByMember(all: Issue[], f: LoadFilters): Map<string, number> {
  const parents = new Set(all.flatMap(i => (i.parentKey ? [i.parentKey] : [])))
  const out = new Map<string, number>()
  for (const i of all) {
    if (f.projects && !f.projects.includes(i.projectKey)) continue
    if (f.statuses && !f.statuses.includes(i.status)) continue
    if (!i.assignee || parents.has(i.key) || validSpan(i)) continue
    out.set(i.assignee, (out.get(i.assignee) ?? 0) + 1)
  }
  return out
}

/** 課題の残工数（完了・処理済みは0、予定未入力は0、予定−実績の0以上） */
export function remainingHours(i: Pick<Issue, 'status' | 'estimatedHours' | 'actualHours'>): number {
  if (isDone(i) || i.estimatedHours == null) return 0
  return Math.max(0, i.estimatedHours - (i.actualHours ?? 0))
}

/** 予定日があり、日付として読める（形式の崩れた日付で集計や時間軸が壊れないように） */
function validSpan(i: Issue): boolean {
  const p = planSpan(i)
  return !!p && Number.isFinite(p.start) && Number.isFinite(p.end)
}

/** 起点の週（月曜）から n 週の月曜 */
export function weekStarts(monday: Day, n: number): Day[] {
  return Array.from({ length: n }, (_, k) => monday + k * 7)
}

/** 週の見出し（W52 と 12/21）。月日はモックどおり2桁ずつ */
export function weekLabel(monday: Day): { week: string; date: string } {
  const t = toDate(monday)
  return { week: `W${isoWeek(monday)}`, date: `${String(t.getUTCMonth() + 1).padStart(2, '0')}/${String(t.getUTCDate()).padStart(2, '0')}` }
}

/** 課題の予定期間が [s, e] に掛かるか */
export function overlaps(i: Issue, s: Day, e: Day): boolean {
  const p = planSpan(i)
  return !!p && p.start <= e && p.end >= s
}

/**
 * 予定時間（または残工数）のうち [s, e] に入る分。工数を予定期間の営業日に均等に割り振る
 * （期間がすべて休日なら暦日で割る）
 */
export function hoursIn(i: Issue, s: Day, e: Day, p = planSpan(i), total = p ? bizDiff(p.start - 1, p.end) : 0, useRemain = false): number {
  const base = useRemain ? remainingHours(i) : i.estimatedHours
  if (!p || !base) return 0
  const a = Math.max(p.start, s), b = Math.min(p.end, e)
  if (a > b) return 0
  if (total === 0) return (base * (b - a + 1)) / (p.end - p.start + 1)
  return (base * bizDiff(a - 1, b)) / total
}

export interface HeatCell {
  /** 期間が掛かる課題（開始日順） */
  issues: Issue[]
  /** 予定時間（h） */
  hours: number
  /** 残工数（h） */
  remainHours: number
  /** プロジェクトごとの件数（出てくる順） */
  byProject: [string, number][]
  /** 予定工数が入っていない課題の数（予定時間に数えられない分） */
  noHours: number
}

/** 人×週の集計。members の並び順で返す */
export function heat(issues: Issue[], members: string[], weeks: Day[]): Map<string, HeatCell[]> {
  // 課題ごとの期間と営業日数は先に1回だけ数える（週×人の数だけ数え直さない）
  const pre = new Map(issues.map(i => {
    const p = planSpan(i)!
    return [i, { p, total: bizDiff(p.start - 1, p.end) }]
  }))
  const out = new Map<string, HeatCell[]>()
  for (const m of members) {
    const mine = issues.filter(i => i.assignee === m).sort((a, b) => pre.get(a)!.p.start - pre.get(b)!.p.start || a.key.localeCompare(b.key))
    out.set(m, weeks.map(w => {
      const hit = mine.filter(i => pre.get(i)!.p.start <= w + 6 && pre.get(i)!.p.end >= w)
      const by = new Map<string, number>()
      for (const i of hit) by.set(i.projectKey, (by.get(i.projectKey) ?? 0) + 1)
      const hours = hit.reduce((h, i) => h + hoursIn(i, w, w + 6, pre.get(i)!.p, pre.get(i)!.total, false), 0)
      const remainHours = hit.reduce((h, i) => h + hoursIn(i, w, w + 6, pre.get(i)!.p, pre.get(i)!.total, true), 0)
      return { issues: hit, hours, remainHours, byProject: [...by], noHours: hit.filter(i => i.estimatedHours == null).length }
    }))
  }
  return out
}

/** 色の濃さの段階。課題数はそのまま、予定時間・残工数は週稼働時間÷5（既定40hなら8h）で1段 */
export function level(c: HeatCell, metric: Metric, capacity?: number | null): number {
  if (metric === 'count') return c.issues.length
  const unit = (capacity && capacity > 0 ? capacity : 40) / 5
  return (metric === 'remain' ? c.remainHours : c.hours) / unit
}

/** セルの色（モックと同じ式：0は地の色、それ以外は段階ごとに濃く） */
export function shade(lv: number): { background: string; color: string } {
  if (lv <= 0) return { background: 'var(--heat0)', color: 'var(--tx3)' }
  return { background: `color-mix(in srgb, var(--act) ${(Math.min(0.08 + lv * 0.11, 0.96) * 100).toFixed(1)}%, transparent)`, color: lv >= 5 ? 'var(--on-ink)' : 'var(--tx)' }
}

/** 正方形のヒートマップの色（0＝地の色、1〜4＝だんだん濃く。GitHubの草のような5段階） */
export const SQ_COLORS = ['var(--sq0)', 'var(--sq1)', 'var(--sq2)', 'var(--sq3)', 'var(--sq4)']
/** 値（課題数、または予定時間÷8h）を5段階に：0／1／2〜3／4〜5／6以上 */
export function bucket(lv: number): number {
  return lv <= 0 ? 0 : lv <= 1 ? 1 : lv <= 3 ? 2 : lv <= 5 ? 3 : 4
}

/** 並び順：スペースのメンバー順、そこにいない担当者は後ろに名前順 */
export function memberOrder(space: string[], issues: Issue[]): string[] {
  const seen = new Set(issues.flatMap(i => (i.assignee ? [i.assignee] : [])))
  return [...space.filter(m => seen.has(m)), ...[...seen].filter(m => !space.includes(m)).sort()]
}

