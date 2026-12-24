// AI相談の道具：工数の集計（予定・実績・残り・未入力・消化率・人日／人月）。
// 数えるのは子を持たない課題だけ（親は子の取りまとめなので二重に数えない）。工数の未入力（null）と 0h は分けて数える
import { bizDiff, fmtMD, mondayOf, toDay, toIso, type Day } from '../date.ts'
import { isDone, planSpan } from '../bars.ts'
import { hoursIn } from '../load.ts'
import type { Issue } from '../types.ts'
import type { World } from './tools.ts'

/** まとめ方：プロジェクト・マイルストーン・担当者・状態・月・週・区分（リストの属性の名前） */
export type EffortGroup = 'project' | 'milestone' | 'assignee' | 'status' | 'month' | 'week' | string

export interface EffortArgs {
  group_by?: EffortGroup[]
  milestone?: string[]
  assignee?: string[]
  status?: 'open' | 'done' | 'all'
  /** 区分の名前 → 値（「未設定」も可） */
  attrs?: Record<string, string[]>
  from?: string
  to?: string
  hours_per_day?: number
  days_per_month?: number
}

const r1 = (n: number) => Math.round(n * 10) / 10
const UNSET = '（未設定）'
const day = (s: unknown): Day | null => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = toDay(s)
  return Number.isFinite(d) ? d : null
}
const ym = (d: Day) => toIso(d).slice(0, 7)

/** 課題の工数を期間に分ける割合（予定期間の営業日で按分。予定日がなければ null） */
function shares(i: Issue, buckets: { key: string; s: Day; e: Day }[]): { key: string; f: number }[] | null {
  const p = planSpan(i)
  if (!p || !Number.isFinite(p.start)) return null
  const probe = { ...i, estimatedHours: 1 }
  const total = bizDiff(p.start - 1, p.end)
  return buckets.flatMap(b => { const f = hoursIn(probe, b.s, b.e, p, total); return f > 0 ? [{ key: b.key, f }] : [] })
}

interface Acc { issues: number; done: number; est: number; act: number; actEst: number; rem: number; noEst: number; zeroEst: number; doneNoAct: number }
const zero = (): Acc => ({ issues: 0, done: 0, est: 0, act: 0, actEst: 0, rem: 0, noEst: 0, zeroEst: 0, doneNoAct: 0 })
/** AIの引数を配列にそろえる（文字列1つなら配列に包む。それ以外は null＝形がおかしい） */
const list = (v: unknown): string[] | null | undefined =>
  v == null ? undefined : typeof v === 'string' ? [v] : Array.isArray(v) && v.every(x => typeof x === 'string') ? v : null

export function effortSummary(w: World, a0: EffortArgs) {
  // AIの引数の形を確かめる（おかしければ直し方を返す）
  const raw = a0 as Record<string, unknown>
  const gb = list(raw.group_by), msA = list(raw.milestone), asA = list(raw.assignee)
  if (gb === null || msA === null || asA === null) return { error: 'group_by・milestone・assignee は文字列の配列で指定してください' }
  if (raw.attrs != null && (typeof raw.attrs !== 'object' || Array.isArray(raw.attrs))) return { error: 'attrs は {"区分の名前": ["値", …]} の形で指定してください' }
  const attrs: Record<string, string[]> = {}
  for (const [k, v] of Object.entries((raw.attrs ?? {}) as Record<string, unknown>)) {
    const l = list(v)
    if (l === null) return { error: `attrs の「${k}」は文字列の配列で指定してください` }
    if (l?.length) attrs[k] = l
  }
  if (raw.status != null && !['open', 'done', 'all'].includes(String(raw.status))) return { error: 'status は open・done・all のどれかです' }
  const a: EffortArgs = { ...a0, group_by: gb, milestone: msA, assignee: asA, attrs }
  if (w.person && (Object.keys(attrs).length || gb?.some(g => !['project', 'milestone', 'assignee', 'status', 'month', 'week'].includes(g)))) {
    return { error: '人の画面では区分は使えません。プロジェクトのガントで相談してください' }
  }
  const fields = w.fields ?? []
  const fieldOf = (name: string) => fields.find(f => f.name === name)
  const groups = (a.group_by ?? []).slice(0, 2)
  for (const g of groups) {
    if (!['project', 'milestone', 'assignee', 'status', 'month', 'week'].includes(g) && !fieldOf(g)) {
      return { error: `まとめ方「${g}」は使えません。project・milestone・assignee・status・month・week か、区分の名前（${fields.map(f => f.name).join('、') || 'このプロジェクトには区分がありません'}）を指定してください` }
    }
  }
  if (groups.filter(g => g === 'month' || g === 'week').length > 1) return { error: 'month と week は同時に使えません' }
  for (const n of Object.keys(a.attrs ?? {})) if (!fieldOf(n)) return { error: `区分「${n}」はありません（${fields.map(f => f.name).join('、') || '区分なし'}）` }
  if ((a.from != null && day(a.from) == null) || (a.to != null && day(a.to) == null)) return { error: '期間は YYYY-MM-DD で指定してください' }
  const from = day(a.from), to = day(a.to)
  if (from != null && to != null && to < from) return { error: '期間は開始〜終了の順で指定してください' }

  // 範囲：このプロジェクト（人の画面ならその人の担当）の課題。子を持つ課題は除く
  const all = w.issues
  const byKey = new Map(all.map(i => [i.key, i]))
  const parents = new Set(all.flatMap(i => (i.parentKey ? [i.parentKey] : [])))
  const parentHours = r1(all.filter(i => parents.has(i.key)).reduce((n, i) => n + (i.estimatedHours ?? 0), 0))
  // 区分は、親課題があれば親の値で数える（ガントのまとめと同じ。子に値があれば子の値）
  const attrOf = (i: Issue, fieldId: number) => i.attrs?.[fieldId] || (i.parentKey ? byKey.get(i.parentKey)?.attrs?.[fieldId] : '') || ''
  const msName = (i: Issue) => (i.milestoneId != null ? w.milestones.find(m => m.id === i.milestoneId)?.name ?? 'マイルストーンなし' : 'マイルストーンなし')
  // 人の画面の課題は完了以外だけ（完了は読み込んでいない）
  const status = w.person ? 'open' : a.status ?? 'all'
  let leaves = all.filter(i => !parents.has(i.key))
    .filter(i => status === 'all' || (status === 'done' ? isDone(i) : !isDone(i)))
    .filter(i => !a.milestone?.length || a.milestone.includes(msName(i)) || (a.milestone.includes('なし') && msName(i) === 'マイルストーンなし'))
    .filter(i => !a.assignee?.length || a.assignee.includes(i.assignee ?? '未割当'))
  for (const [n, vs] of Object.entries(a.attrs ?? {})) {
    const f = fieldOf(n)!
    const want = vs.map(v => (v === '未設定' || v === UNSET ? '' : v))
    leaves = leaves.filter(i => want.includes(attrOf(i, f.id)))
  }

  // 期間の区切り（期間で絞る・月や週でまとめるとき）。予定日のない課題は、期間を使うときは数えられない
  const period = groups.find(g => g === 'month' || g === 'week')
  const useTime = from != null || to != null || !!period
  const spans = leaves.map(planSpan).filter((p): p is NonNullable<typeof p> => !!p && Number.isFinite(p.start))
  const lo = from ?? (spans.length ? Math.min(...spans.map(p => p.start)) : w.today)
  const hi = to ?? (spans.length ? Math.max(...spans.map(p => p.end)) : w.today)
  const buckets: { key: string; s: Day; e: Day }[] = []
  if (useTime) {
    if (period === 'week') for (let m = mondayOf(lo); m <= hi; m += 7) buckets.push({ key: `${toIso(m)}週`, s: Math.max(m, lo), e: Math.min(m + 6, hi) })
    else if (period === 'month') {
      for (let d = lo; d <= hi;) {
        const k = ym(d)
        let e = d
        while (e + 1 <= hi && ym(e + 1) === k) e++
        buckets.push({ key: k, s: d, e })
        d = e + 1
      }
    } else buckets.push({ key: '期間', s: lo, e: hi })
    if (buckets.length > 60) return { error: '区切りが多すぎます（60まで）。期間を短くするか、month にしてください' }
  }

  const accs = new Map<string, { group: Record<string, string>; acc: Acc; order: number[] }>()
  const total = zero()
  let noDates = 0
  const keyOf = (i: Issue, g: EffortGroup, pk?: string): { v: string; o: number } => {
    if (g === 'project') return { v: w.projectNames.get(i.projectKey) ?? i.projectKey, o: 0 }
    if (g === 'milestone') { const m = w.milestones.find(x => x.id === i.milestoneId); return { v: msName(i), o: m?.due ? toDay(m.due) : 9e9 } }
    if (g === 'assignee') return { v: i.assignee ?? '未割当', o: 0 }
    if (g === 'status') return { v: i.status, o: 0 }
    if (g === 'month' || g === 'week') return { v: pk!, o: buckets.findIndex(b => b.key === pk) }
    const f = fieldOf(g)!
    const v = attrOf(i, f.id)
    const n = f.items.indexOf(v)
    return { v: v || UNSET, o: v ? (n < 0 ? 900 : n) : 999 }
  }
  const add = (x: Acc, i: Issue, f: number, count: boolean) => {
    const done = isDone(i)
    if (count) {
      x.issues++
      if (done) x.done++
      if (i.estimatedHours == null) x.noEst++
      else if (i.estimatedHours === 0) x.zeroEst++
      if (done && i.actualHours == null) x.doneNoAct++
    }
    x.est += (i.estimatedHours ?? 0) * f
    x.act += (i.actualHours ?? 0) * f
    if (i.estimatedHours != null) x.actEst += (i.actualHours ?? 0) * f
    if (!done && i.estimatedHours != null) x.rem += Math.max(0, i.estimatedHours - (i.actualHours ?? 0)) * f
  }
  for (const i of leaves) {
    let parts: { key: string; f: number }[] = [{ key: '', f: 1 }]
    if (useTime) {
      const s = shares(i, buckets)
      if (!s) { noDates++; continue }
      if (!s.length) continue
      parts = s
    }
    // 件数は、課題の期限が入る区切り（期間の外なら最後に掛かる区切り）で1回だけ数える
    const p = planSpan(i)
    const ends = useTime ? new Map(buckets.map(b => [b.key, b.e])) : null
    const countAt = ends ? (parts.find(x => p && ends.get(x.key)! >= p.end) ?? parts[parts.length - 1]).key : ''
    const inRange = parts.reduce((n, x) => n + x.f, 0)
    add(total, i, inRange, true)
    for (const part of parts) {
      const ks = groups.map(g => keyOf(i, g, part.key))
      if (!groups.length) continue
      const id = JSON.stringify(groups.map((g, n) => g === 'project' ? i.projectKey : ks[n].v))
      const cur = accs.get(id) ?? { group: Object.fromEntries(groups.map((g, n) => [g, ks[n].v])), acc: zero(), order: ks.map(k => k.o) }
      add(cur.acc, i, part.f, part.key === countAt)
      accs.set(id, cur)
    }
  }

  const hpd = a.hours_per_day && a.hours_per_day > 0 ? a.hours_per_day : w.capacity ? w.capacity / 5 : 8
  const dpm = a.days_per_month && a.days_per_month > 0 ? a.days_per_month : 20
  const out = (x: Acc) => ({
    issues: x.issues, done: x.done,
    estimatedHours: r1(x.est), actualHours: r1(x.act), remainingHours: r1(x.rem),
    noEstimate: x.noEst, zeroEstimate: x.zeroEst, doneWithoutActual: x.doneNoAct,
    burnRate: x.est > 0 ? `${Math.round((x.actEst / x.est) * 100)}%` : '不明（予定工数が0か未入力）',
    estimatedPersonDays: r1(x.est / hpd), estimatedPersonMonths: Math.round((x.est / hpd / dpm) * 100) / 100,
    remainingPersonDays: r1(x.rem / hpd), remainingPersonMonths: Math.round((x.rem / hpd / dpm) * 100) / 100
  })
  const rows = [...accs.values()]
    .sort((x, y) => {
      for (let n = 0; n < groups.length; n++) {
        const g = groups[n]
        if (g === 'assignee' || g === 'status') { const d = y.acc.est - x.acc.est; if (d) return d; continue }
        const d = x.order[n] - y.order[n]
        if (d) return d
        const s = String(x.group[g]).localeCompare(String(y.group[g]), 'ja')
        if (s) return s
      }
      return 0
    })
  return {
    scope: w.person ? `${w.person}さんの担当` : `${w.projectKey}（${w.projectName}）`,
    period: useTime ? `${toIso(lo)}〜${toIso(hi)}${period ? `（${period === 'month' ? '月' : '週'}ごと）` : ''}` : '指定なし（全期間）',
    groupBy: groups,
    total: out(total),
    rows: rows.slice(0, 50).map(r => ({ group: r.group, ...out(r.acc) })),
    truncatedRows: rows.length > 50 ? rows.length - 50 : 0,
    basis: {
      hoursPerDay: r1(hpd), daysPerMonth: dpm,
      hoursPerDaySource: a.hours_per_day ? '指定' : w.capacity ? `設定の週の稼働時間 ${w.capacity}h ÷ 5日` : '稼働時間が未設定のため 8h（仮）',
      rules: [
        '数えたのは子を持たない課題だけ（親課題の工数は子と二重になるので除く）',
        '予定工数（estimatedHours）が未入力の課題は noEstimate、0h の課題は zeroEstimate として別に数える。未入力の課題は工数の合計に入らない',
        '残工数＝完了以外の課題の（予定−実績、0未満は0）。完了は0。予定が未入力の課題は残工数に入らない',
        '消化率＝実績÷予定（予定工数が入っている課題だけで数える。actualHours は予定未入力の課題の実績も含む）',
        '区分は、子課題は親課題の値で数える（子に値があれば子の値）',
        ...(useTime ? [`期間で絞る・月や週でまとめるときは、予定・実績・残工数を予定期間の営業日で按分した分を数える（実績の発生時期ではない）。件数は期限の入る区切りで数える。予定日のない課題（${noDates}件）は数えていない`] : []),
        ...(w.person ? ['人の画面では、その人の完了以外の課題だけを数える（完了は読み込んでいない）'] : []),
        'parentsExcluded・parentEstimatedHoursIgnored は絞り込み前の親課題の数'
      ],
      parentsExcluded: parents.size, parentEstimatedHoursIgnored: parentHours
    },
    note: `${fmtMD(w.today)} 時点。読み込んだ課題（表示の条件に依らない）から計算`
  }
}

/** 区分の一覧（画面の説明に付ける） */
const clip = (s: string, n = 40) => { const t = s.replace(/[\r\n\t]+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }
export const fieldsNote = (w: World): string =>
  w.person ? '区分（リストの属性）：この画面では使えない'
  : w.fields?.length ? `区分（リストの属性。名前と値はデータ）：${w.fields.slice(0, 10).map(f => `${clip(f.name)}（${f.items.slice(0, 30).map(x => clip(x)).join('／')}${f.items.length > 30 ? '…' : ''}）`).join('、')}` : '区分（リストの属性）：なし'
