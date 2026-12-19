// 大線表の集計（通信・描画はしない）：工程＝マイルストーンごとに、予定の期間・進み・見込み・イナズマ線の位置を出す
import { toDay, type Day } from './date.ts'
import { forecast, isDone, planSpan } from './bars.ts'
import type { Issue, Milestone } from './types.ts'
import { groupTitle, partition, type Grouper } from './grouping.ts'

export { isDone }

/** 工程の中の大きな課題（親課題、または親が同じ工程にない課題） */
export interface PhaseItem {
  key: string
  summary: string
  assignee: string | null
  start: Day
  end: Day
  /** 進み（0〜1） */
  progress: number
  /** イナズマ線の折れる先（2段目のまとめ。なければ期間×進み） */
  at?: number
  /** 課題の予定の最後の日（2段目のまとめ） */
  work?: Day | null
  /** 中の課題が属しているマイルストーンのID（行の上の白抜き◆・クリックで強調） */
  ms: number[]
  /** まとめ（2段目・3段目）を開いたときの行：次の段のまとめ、最後の段なら中の大きな課題（親課題か、親がまとめにない課題） */
  kids?: PhaseItem[]
}

export interface Phase {
  /** マイルストーンのID、まとめ方の値（'g:<値>'）。マイルストーンなし・未設定をまとめた行は null */
  id: number | string | null
  name: string
  start: Day
  end: Day
  /** マイルストーンの期日（◆を描く。なければnull） */
  due: Day | null
  done: number
  all: number
  /** 進み（0〜1）：済んだ課題の予定時間の割合。予定時間がひとつもなければ件数の割合 */
  progress: number
  /** 課題の予定の最後の日（課題に予定がなければ null）。ここから期日までは「課題がまだない期間」 */
  work: Day | null
  /** 見込みの終わり（予定の終わりより後になりそうなときだけ） */
  forecast: Day | null
  /** 備考（マイルストーンの説明） */
  memo: string
  items: PhaseItem[]
  /** 中の課題が属しているマイルストーンのID */
  ms: number[]
  /** イナズマ線の折れる先（課題の予定でいうと、どの日の分まで済んだか） */
  at: number
}

/**
 * 進み：予定時間の重みで、済んだ分の割合。
 * 予定時間のない課題は、予定時間のある課題の平均として数える（ひとつもなければ1件＝1）
 */
export function progressOf(issues: Issue[]): number {
  if (!issues.length) return 0
  const known = issues.map(i => i.estimatedHours).filter((h): h is number => h != null && h > 0)
  const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1
  const w = (i: Issue) => (i.estimatedHours != null && i.estimatedHours > 0 ? i.estimatedHours : avg)
  const total = issues.reduce((a, i) => a + w(i), 0)
  return total > 0 ? issues.filter(isDone).reduce((a, i) => a + w(i), 0) / total : 0
}

/**
 * 課題の見込みの終わり。実績開始日を入れない運用でも、処理中の課題は予定どおりに始めたものとして数える
 * （「今日から始める」とみなすと、処理中なのに見込みが大きく延びてしまうため）
 */
function issueForecast(i: Issue, today: Day): Day | null {
  if (isDone(i)) return null
  const j = i.status === '処理中' && !i.actualStart && i.start ? { ...i, actualStart: i.start } : i
  return forecast(j, today)?.end ?? null
}

/** 工程1つ（期間・進み・見込み・大きな課題）。m：マイルストーン（期日・開始日・備考）。期間が出せなければ null */
/** 課題が属しているマイルストーンのID（重なりなし） */
const msOf = (list: Issue[]): number[] => [...new Set(list.flatMap(i => (i.milestoneId != null ? [i.milestoneId] : [])))]

function makePhase(id: number | string | null, name: string, list: Issue[], today: Day, m?: Milestone): Phase | null {
  const spans = list.map(planSpan).filter(s => s != null)
  const due = m?.due ? toDay(m.due) : null
  const mStart = m?.start ? toDay(m.start) : null
  const starts = [...spans.map(s => s.start), ...(mStart != null ? [mStart] : [])]
  const ends = [...spans.map(s => s.end), ...(due != null ? [due] : [])]
  if (!starts.length && !ends.length) return null
  // 開始：マイルストーンの開始日があればそれ、なければ課題の最初の開始。期日しかなければ期日の1日
  const start = mStart ?? (spans.length ? Math.min(...spans.map(s => s.start)) : Math.min(...ends))
  // 終わり：期日と課題の最後の期限の遅いほう（課題の予定が期日を越えていれば、帯も◆を越えて見せる）
  // 期日も課題の期限もなく開始日だけなら、開始日の1日として出す
  const end = ends.length ? Math.max(...ends) : start
  const fcs = list.map(i => issueForecast(i, today)).filter((d): d is Day => d != null)
  const fc = fcs.length ? Math.max(...fcs) : null
  // 大きな課題：親課題か、親がこの工程にない課題
  const keys = new Set(list.map(i => i.key))
  const items: PhaseItem[] = []
  for (const i of list) {
    if (i.parentKey && keys.has(i.parentKey)) continue
    const fam = [i, ...list.filter(c => c.parentKey === i.key)]
    const ss = fam.map(planSpan).filter(s => s != null)
    if (!ss.length) continue
    items.push({ key: i.key, summary: i.summary, assignee: i.assignee, start: Math.min(...ss.map(s => s.start)), end: Math.max(...ss.map(s => s.end)), progress: progressOf(fam.length > 1 ? fam.slice(1) : fam), ms: msOf(fam) })
  }
  items.sort((a, b) => a.start - b.start || a.end - b.end)
  const progress = progressOf(list)
  const s0 = Math.min(start, end)
  return {
    id, name, start: s0, end, due,
    done: list.filter(isDone).length, all: list.length,
    progress,
    work: spans.length ? Math.max(...spans.map(s => s.end)) : null,
    at: s0 > today || progress >= 1 ? today + 0.5 : earnedDay(list, today) ?? zigDay(s0, end, progress, today),
    forecast: fc != null && fc > end ? fc : null,
    memo: m?.description ?? '',
    items,
    ms: msOf(list)
  }
}

/** マイルストーンごとの課題（対象外のマイルストーンに付いた課題は「なし」＝null） */
function byMilestone(issues: Issue[], milestones: Milestone[]): Map<number | null, Issue[]> {
  const byMs = new Map<number | null, Issue[]>()
  for (const i of issues) {
    const k = i.milestoneId != null && milestones.some(m => m.id === i.milestoneId) ? i.milestoneId : null
    const arr = byMs.get(k)
    if (arr) arr.push(i)
    else byMs.set(k, [i])
  }
  return byMs
}

/** 工程の一覧（ガントと同じく期日の早い順。期日のない工程はその後ろ、マイルストーンなしは最後）。課題がひとつもない工程は期日だけで出す */
export function buildPhases(issues: Issue[], milestones: Milestone[], today: Day): Phase[] {
  const byMs = byMilestone(issues, milestones)
  const out: Phase[] = []
  for (const m of milestones) {
    const p = makePhase(m.id, m.name, byMs.get(m.id) ?? [], today, m)
    if (p) out.push(p)
  }
  // 期日で並べる（課題の予定が期日を越えていても順番は変えない。2026-12-19）。期日がなければ終わりの早い順
  out.sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.end - b.end || a.start - b.start)
  const loose = byMs.get(null)
  if (loose?.length) {
    const p = makePhase(null, 'マイルストーンなし', loose, today)
    if (p) out.push({ ...p, due: null })
  }
  return out
}

/** 課題の親（親が同じ一覧にあれば親。親のまとめに子を入れるため） */
const topOf = (list: Issue[]) => {
  const byKey = new Map(list.map(i => [i.key, i]))
  return (i: Issue) => (i.parentKey ? byKey.get(i.parentKey) : undefined) ?? i
}

/** 工程の中を2段目（さらに3段目）で分ける（開いたときの行を、大きな課題の代わりにまとめにする） */
function subItems(list: Issue[], [g, ...rest]: Grouper[], today: Day): PhaseItem[] {
  const parts = partition(list, topOf(list), g)
  // この段がみな未設定なら（その区分は使っていない）、「未設定」の行を挟まずに次の段（なければ中の大きな課題）を出す
  if (parts.length === 1 && parts[0].value === null) return rest.length ? subItems(list, rest, today) : makePhase(null, '', list, today)?.items ?? []
  return parts.flatMap(({ value, items }) => {
    const p = makePhase(null, groupTitle(g, value), items, today)
    return p ? [{ key: `g:${value ?? ''}`, summary: p.name, assignee: null, start: p.start, end: p.end, progress: p.progress, at: p.at, work: p.work, ms: p.ms, kids: rest.length ? subItems(items, rest, today) : p.items }] : []
  })
}

/**
 * まとめ方で工程を作る。1段目がマイルストーン（またはなし）なら今までどおりマイルストーンごと、
 * それ以外は1段目の値ごと（選択肢の順、未設定は最後。子は親のまとめに入る）。
 * 2段目があれば、開いたときの行は2段目のまとめ（なければ大きな課題）
 */
export function buildGroupPhases(issues: Issue[], milestones: Milestone[], g: Grouper[], today: Day): Phase[] {
  const [g1, ...rest] = g
  let groups: { phase: Phase; list: Issue[] }[]
  if (!g1 || g1.key === 'ms') {
    const byMs = byMilestone(issues, milestones)
    groups = buildPhases(issues, milestones, today).map(p => ({ phase: p, list: byMs.get(p.id as number | null) ?? [] }))
  } else {
    groups = partition(issues, topOf(issues), g1).flatMap(({ value, items }) => {
      const p = makePhase(value === null ? null : `g:${value}`, groupTitle(g1, value), items, today)
      return p ? [{ phase: p, list: items }] : []
    })
  }
  return groups.map(({ phase, list }) => (rest.length ? { ...phase, items: subItems(list, rest, today) } : phase))
}

/**
 * 課題の予定でいうと、どの日の分まで済んだか（アーンドスケジュール）。
 * 済んだ量（予定時間の重み）が、予定を日割りで積み上げた量に追いつく日。
 * today を渡すと：今日の終わりまでの予定の量だけ済んでいれば今日（予定どおり）。遅れていれば、予定の量が済んだ量に
 * 届いている期間の最後（予定のない期間を遅れに数えない）。進んでいれば、済んだ量に予定が届く最初の日。
 * 工程の帯（マイルストーンの期日まで伸びる）ではなく課題の予定で測るので、まだ課題になっていない期間に引っ張られない。
 * 親（子を持つ課題）は子と二重に数えないよう除く。予定日のない課題は数えない。数える課題がなければ null
 */
export function earnedDay(list: Issue[], today?: Day): number | null {
  const parents = new Set(list.flatMap(i => (i.parentKey ? [i.parentKey] : [])))
  const leaves = list.flatMap(i => { const s = planSpan(i); return s && !parents.has(i.key) ? [{ i, s }] : [] })
  if (!leaves.length) return null
  const known = leaves.map(x => x.i.estimatedHours).filter((h): h is number => h != null && h > 0)
  const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1
  const w = (i: Issue) => (i.estimatedHours != null && i.estimatedHours > 0 ? i.estimatedHours : avg)
  const total = leaves.reduce((a, x) => a + w(x.i), 0)
  const earned = leaves.filter(x => isDone(x.i)).reduce((a, x) => a + w(x.i), 0)
  // 位置 x（その日の始まり＝日、終わり＝日＋1）までに予定していた量
  const planned = (x: number) => leaves.reduce((a, { i, s }) => a + w(i) * Math.min(1, Math.max(0, (x - s.start) / (s.end - s.start + 1))), 0)
  const first = Math.min(...leaves.map(x => x.s.start)), last = Math.max(...leaves.map(x => x.s.end)) + 1
  const eps = total * 1e-6
  // 今日の終わりまでに予定していた量だけ済んでいれば、予定どおり＝今日。
  // （済んだ課題と、まだ始まらない課題のあいだに予定のない期間があっても、遅れには見せない）
  if (today != null) {
    const due = planned(today + 1)
    if (Math.abs(due - earned) <= eps) return today + 0.5
    // 遅れ：予定の量が済んだ量に届いている間（予定のない期間）の最後まで。進み：済んだ量に届く最初の日
    if (due > earned) return lastAtOrBelow(planned, earned + eps, first, today + 1)
  }
  if (earned <= 0) return first
  if (earned >= total) return last
  let lo = first, hi = last
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2
    if (planned(mid) < earned) lo = mid
    else hi = mid
  }
  return hi
}

/** planned(x) ≤ v となる最後の x（lo〜hi の範囲。planned は増える一方） */
function lastAtOrBelow(planned: (x: number) => number, v: number, lo: number, hi: number): number {
  if (planned(lo) > v) return lo
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2
    if (planned(mid) <= v) lo = mid
    else hi = mid
  }
  // 日の境目のごく近くなら境目にそろえる（計算の誤差）
  const r = Math.round(lo)
  return Math.abs(lo - r) < 1e-3 ? r : lo
}

/** イナズマ線の折れる先：始まっていて終わっていない工程は「開始＋期間×進み」、それ以外は今日（その日の終わりまでを1日と数える） */
export function zigDay(s: Day, e: Day, progress: number, today: Day): number {
  if (s > today || progress >= 1) return today + 0.5
  return s + (e - s + 1) * progress
}

/** プロジェクト全体（全プロジェクトの大線表の1行） */
export interface ProjectLine {
  start: Day
  end: Day
  done: number
  all: number
  forecast: Day | null
  /** 今の工程（始まっていて、まだ済んでいない工程のうち期日の早いもの。始まる前・全部済んだならnull） */
  current: Phase | null
  /** 進んだ位置（イナズマ線の折れる先） */
  at: number
  phases: Phase[]
}

export function projectLine(phases: Phase[], today: Day): ProjectLine | null {
  if (!phases.length) return null
  const start = Math.min(...phases.map(p => p.start)), end = Math.max(...phases.map(p => p.end))
  // 課題のない工程は進みが測れないので、今の工程にしない
  const current = phases.find(p => p.id != null && p.all > 0 && p.start <= today && p.progress < 1) ?? null
  const fcs = phases.map(p => p.forecast).filter((d): d is Day => d != null)
  const fc = fcs.length ? Math.max(...fcs) : null
  return {
    start, end,
    done: phases.reduce((a, p) => a + p.done, 0),
    all: phases.reduce((a, p) => a + p.all, 0),
    forecast: fc != null && fc > end ? fc : null,
    current,
    at: current ? current.at : today + 0.5,
    phases
  }
}
