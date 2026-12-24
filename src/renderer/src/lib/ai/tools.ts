// AI相談の道具：AIは質問の解釈と提案だけを受け持ち、負荷・日付の計算、変えてよいかの確認はここ（アプリ側）で行う。
// AIには、この結果（決まった項目の小さなJSON）だけを渡す。課題の詳細説明・コメントは送らない
import { addBiz, bizDiff, fmtMD, isOff, mondayOf, nextBizOrSame, toDay, toIso, type Day } from '../date.ts'
import { isDone, planSpan } from '../bars.ts'
import { hoursIn } from '../load.ts'
import type { Issue, Milestone } from '../types.ts'

/** 道具が見るもの（今の相談のプロジェクトと、負荷を数えるための全プロジェクトの課題） */
export interface World {
  today: Day
  /** 相談しているプロジェクト（変更の提案はこのプロジェクトの課題だけ） */
  projectKey: string
  projectName: string
  /** このプロジェクトの課題（表示の条件に依らず、読み込んだもの全部） */
  issues: Issue[]
  /** 負荷を数える課題（読み込んだ全プロジェクトと、人に登録した人の登録外の課題） */
  cross: Issue[]
  milestones: Milestone[]
  /** このプロジェクトのメンバー（担当者に選べる人） */
  members: string[]
  /** 1人あたりの週の稼働時間。未入力（null）なら余裕は「不明」 */
  capacity: number | null
  /** メンバー別の週の稼働時間（未設定なら capacity） */
  memberCapacity?: Record<string, number>
  /** 件名もAIに送るか（送らないときは課題キーだけ） */
  sendSummary: boolean
  projectNames: Map<string, string>
  /** 変えられない理由（変えられるなら null） */
  lockOf: (key: string) => string | null
  /** 人の画面：その人の名前（issues はその人の全プロジェクトの課題、projectKey は会話の単位） */
  person?: string
  /** 課題のプロジェクトごとのメンバー（人の画面のように、いくつものプロジェクトにまたがるとき） */
  membersOf?: (projectKey: string) => string[]
  /** 課題のプロジェクトごとの状態名一覧 */
  statusesOf?: (projectKey: string) => string[]
  /** 区分（リストの属性：大区分など）。工数の集計のまとめ方・絞り込みに使う（プロジェクトの画面だけ） */
  fields?: { id: number; name: string; items: string[] }[]
}

/** 課題のプロジェクトで担当者に選べる人 */
export const membersFor = (w: World, projectKey: string): string[] => w.membersOf?.(projectKey) ?? w.members
/** 後続・子を探す範囲（相談の課題と、全プロジェクトの課題） */
const pool = (w: World): Issue[] => [...new Map([...w.cross, ...w.issues].map(i => [i.key, i])).values()]
/** 「このプロジェクト」か「この人」か（AIへの返事の文言） */
const scope = (w: World) => (w.person ? `${w.person}さんの担当` : 'このプロジェクト')

/** 負荷に数えるか：担当者・予定日があり、済んでおらず、子を持たない（親は子の取りまとめなので二重に数えない） */
function countable(all: Issue[]): Issue[] {
  const parents = new Set(all.flatMap(i => (i.parentKey ? [i.parentKey] : [])))
  return all.filter(i => !!i.assignee && !isDone(i) && !parents.has(i.key) && !!planSpan(i) && Number.isFinite(planSpan(i)!.start))
}

const iso = (d: Day) => toIso(d)
const day = (s: unknown): Day | null => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = toDay(s)
  return Number.isFinite(d) ? d : null
}
/** [s, e] の営業日の数 */
const biz = (s: Day, e: Day) => (e < s ? 0 : bizDiff(s - 1, e))
const r1 = (n: number) => Math.round(n * 10) / 10

const label = (w: World, i: Issue) => (w.sendSummary ? i.summary : undefined)

/** 課題の短い説明（AIに渡す形） */
export function brief(w: World, i: Issue) {
  const ms = i.milestoneId != null ? w.milestones.find(m => m.id === i.milestoneId) : undefined
  const succ = pool(w).filter(x => x.predecessors.includes(i.key)).map(x => x.key)
  return {
    key: i.key, summary: label(w, i), project: i.projectKey, assignee: i.assignee, status: i.status,
    start: i.start, due: i.due, estimatedHours: i.estimatedHours, actualHours: i.actualHours,
    milestone: ms ? { name: ms.name, due: ms.due } : null, parent: i.parentKey,
    predecessors: i.predecessors, successors: succ,
    children: pool(w).filter(x => x.parentKey === i.key).map(x => x.key)
  }
}

/** 課題を探す（このプロジェクトの課題。キーを指定すれば、負荷で出たほかのプロジェクトの課題も） */
export function getIssues(w: World, a: { keys?: string[]; query?: string; assignee?: string; limit?: number }) {
  const lim = Math.min(Math.max(1, Number(a.limit) || 20), 50)
  let list: Issue[]
  if (a.keys?.length) {
    const all = new Map(pool(w).map(i => [i.key, i]))
    list = a.keys.flatMap(k => (all.get(k) ? [all.get(k)!] : []))
  } else {
    const q = (a.query ?? '').trim().toLowerCase()
    list = w.issues.filter(i => (!a.assignee || i.assignee === a.assignee) && (!q || i.key.toLowerCase().includes(q) || (w.sendSummary && i.summary.toLowerCase().includes(q))))
  }
  return { count: list.length, issues: list.slice(0, lim).map(i => brief(w, i)), truncated: list.length > lim }
}

/** 稼働枠（週の稼働時間 × 期間の営業日 ÷ 5）。未入力なら null。メンバー別設定があれば優先 */
const capIn = (w: World, s: Day, e: Day, name?: string) => {
  const c = (name ? w.memberCapacity?.[name] : undefined) ?? w.capacity
  return c == null ? null : r1((c * biz(s, e)) / 5)
}

const COVERAGE = '数えた課題：左メニューにあるプロジェクトの課題と、「人」に登録した人の登録外プロジェクトの課題（済んだ課題・親課題は除く。予定工数を予定期間の営業日に均等に割り振る）'

/**
 * 期間の負荷（人×週）。工数が未入力の課題がある週や、稼働時間が未設定のときは、余裕を「不明」にする（余裕ありとは言わない）
 */
export function workload(w: World, a: { from?: string; to?: string; people?: string[] }) {
  if ((a.from != null && day(a.from) == null) || (a.to != null && day(a.to) == null)) return { error: '期間は YYYY-MM-DD で指定してください' }
  const from = day(a.from) ?? w.today, to = day(a.to) ?? from + 27
  if (to < from || to - from > 190) return { error: '期間は開始〜終了の順で、半年以内にしてください' }
  const items = countable(w.cross)
  const people = a.people?.length ? a.people : [...new Set(items.filter(i => { const p = planSpan(i)!; return p.start <= to && p.end >= from }).map(i => i.assignee!))]
  const weeks: Day[] = []
  for (let m = mondayOf(from); m <= to; m += 7) weeks.push(m)
  const rows = people.map(name => {
    const mine = items.filter(i => i.assignee === name)
    const ws = weeks.map(m => {
      const s = Math.max(m, from), e = Math.min(m + 6, to)
      const on = mine.filter(i => { const p = planSpan(i)!; return p.start <= e && p.end >= s })
      const hours = r1(on.reduce((n, i) => n + hoursIn(i, s, e), 0))
      const unest = on.filter(i => !i.estimatedHours)
      const cap = capIn(w, s, e, name)
      return {
        week: `${fmtMD(s)}〜${fmtMD(e)}`, hours, capacity: cap,
        free: cap == null ? '不明（稼働時間が未設定）' : unest.length ? `不明（工数未入力の課題が${unest.length}件）` : r1(cap - hours),
        issues: on.map(i => ({ key: i.key, summary: label(w, i), project: i.projectKey, hours: i.estimatedHours ? r1(hoursIn(i, s, e)) : '工数未入力' }))
          .sort((x, y) => (typeof y.hours === 'number' ? y.hours : 0) - (typeof x.hours === 'number' ? x.hours : 0)).slice(0, 10)
      }
    })
    return { person: name, totalHours: r1(ws.reduce((n, c) => n + c.hours, 0)), weeks: ws }
  }).sort((x, y) => y.totalHours - x.totalHours)
  return { period: `${iso(from)}〜${iso(to)}`, capacityPerWeek: w.capacity ?? '未設定', people: rows, note: COVERAGE }
}

/** 課題の担当者の候補：このプロジェクトのメンバーごとに、課題の期間に抱えている時間と余裕（分からなければ不明） */
export function assigneeCandidates(w: World, a: { key?: string }) {
  const is = w.issues.find(i => i.key === a.key)
  if (!is) return { error: `${a.key} は${scope(w)}の課題に見つかりません` }
  // 変えられない課題（登録外のプロジェクトでメンバーを読み込み中など）は、候補を出す前に理由を返す
  const lock = w.lockOf(is.key)
  if (lock) return { error: `${is.key} は今は変えられません（${lock}）` }
  if (!membersFor(w, is.projectKey).length) return { error: `${is.projectKey} のメンバーをまだ読み込めていません。少し待ってからもう一度試してください` }
  const p = planSpan(is)
  const s = p?.start ?? w.today, e = p?.end ?? w.today + 13
  const items = countable(w.cross).filter(i => i.key !== is.key)
  const list = membersFor(w, is.projectKey).map(name => {
    const on = items.filter(i => { if (i.assignee !== name) return false; const q = planSpan(i)!; return q.start <= e && q.end >= s })
    const hours = r1(on.reduce((n, i) => n + hoursIn(i, s, e), 0))
    const unest = on.filter(i => !i.estimatedHours).length
    const cap = capIn(w, s, e, name)
    return {
      name, current: is.assignee === name, hoursInPeriod: hours, overlapping: on.length, unestimated: unest, capacity: cap,
      free: cap == null ? '不明（稼働時間が未設定）' : unest ? `不明（工数未入力の課題が${unest}件）` : r1(cap - hours),
      overlappingIssues: on.slice(0, 6).map(i => ({ key: i.key, summary: label(w, i), project: i.projectKey, start: i.start, due: i.due, hours: i.estimatedHours ? r1(hoursIn(i, s, e)) : '工数未入力' }))
    }
  }).sort((x, y) => x.hoursInPeriod - y.hoursInPeriod)
  return {
    issue: brief(w, is), period: `${iso(s)}〜${iso(e)}`, needHours: is.estimatedHours ?? '工数未入力',
    candidates: list, note: `${COVERAGE}。候補は ${is.projectKey} のメンバー`
  }
}

/** 日付を変えたときの後続・マイルストーン・子への影響（動かさず、知らせるだけ） */
export function dateImpacts(w: World, is: Issue, start: Day | null, due: Day | null): string[] {
  const out: string[] = []
  const end = due ?? start
  if (end != null) {
    for (const s of pool(w).filter(x => x.predecessors.includes(is.key))) {
      const sp = planSpan(s)
      if (sp && sp.start <= end) out.push(`後続 ${s.key} は ${fmtMD(sp.start)} 開始の予定で、新しい期限 ${fmtMD(end)} より前に始まります（${s.key} は動かしません）`)
    }
    const ms = is.milestoneId != null ? w.milestones.find(m => m.id === is.milestoneId) : undefined
    if (ms?.due && toDay(ms.due) < end) out.push(`マイルストーン「${ms.name}」の期日 ${fmtMD(toDay(ms.due))} を過ぎます（マイルストーンは動かしません）`)
  }
  if (start != null) {
    for (const k of is.predecessors) {
      const pr = w.cross.find(x => x.key === k) ?? w.issues.find(x => x.key === k)
      const pp = pr && planSpan(pr)
      if (pp && pp.end >= start) out.push(`先行 ${k} の期限 ${fmtMD(pp.end)} より前に始まります`)
    }
  }
  const kids = pool(w).filter(x => x.parentKey === is.key)
  if (kids.length && (start != null || due != null)) out.push(`子課題 ${kids.map(k => k.key).join('・')} の日程は動かしません`)
  return out
}

/**
 * 日程を動かす案：作業期間（営業日）を保ち、指定の日以降で、先行課題の期限の翌営業日以降の最初の営業日から始める。
 * 後続・マイルストーンへの影響は示すだけで、動かす案には入れない
 */
export function planReschedule(w: World, a: { key?: string; earliest_start?: string; due?: string }) {
  const is = w.issues.find(i => i.key === a.key)
  if (!is) return { error: `${a.key} は${scope(w)}の課題に見つかりません` }
  const p = planSpan(is)
  if (!p) return { error: `${is.key} には予定日がありません。開始日・期限日を指定して提案してください` }
  const dur = Math.max(1, biz(p.start, p.end))
  const want = day(a.earliest_start)
  const notes: string[] = []
  let base = want ?? p.start
  const preds = is.predecessors.flatMap(k => { const x = w.cross.find(i => i.key === k) ?? w.issues.find(i => i.key === k); const s = x && planSpan(x); return s ? [{ key: k, end: s.end, done: isDone(x!) }] : [] })
  const predEnd = Math.max(-Infinity, ...preds.filter(q => !q.done).map(q => q.end))
  if (Number.isFinite(predEnd) && base <= predEnd) {
    base = predEnd + 1
    notes.push(`先行課題の期限（${fmtMD(predEnd)}）の後から始めるよう調整しました`)
  }
  const start = nextBizOrSame(base)
  let due = dur <= 1 ? start : addBiz(start, dur - 1)
  const fixedDue = day(a.due)
  if (fixedDue != null) {
    if (fixedDue < start) return { error: '期限が開始より前になります' }
    due = fixedDue
    notes.push(`期限は指定の ${fmtMD(fixedDue)} にしました（作業期間 ${biz(start, due)} 営業日）`)
  }
  if (isOff(base)) notes.push('休日を避けて、次の営業日から始めます')
  return {
    issue: brief(w, is),
    current: { start: iso(p.start), due: iso(p.end), businessDays: dur },
    proposed: { start: iso(start), due: iso(due), businessDays: biz(start, due) },
    predecessors: preds.map(q => ({ key: q.key, due: iso(q.end), done: q.done })),
    impacts: dateImpacts(w, is, start, due),
    notes
  }
}

// ───── 変更の提案 ─────

export type ChangeField = 'assignee' | 'start' | 'due' | 'estimatedHours' | 'status' | 'milestone' | 'predecessors'
export interface ProposalRow {
  key: string
  summary: string
  field: ChangeField
  before: string | null
  after: string | null
  /** マイルストーンの照合と反映に使う。null は割り当てなし */
  beforeId?: number | null
  afterId?: number | null
}
export interface Proposal {
  id: string
  /** AIが付けた説明 */
  title: string
  rows: ProposalRow[]
  warnings: string[]
  /** 作った時刻（ms）。この後に利用者が話してから、反映してよい */
  at: number
  state: 'open' | 'applied' | 'stale' | 'dismissed' | 'failed'
  /** 反映できなかった・古くなった理由 */
  note?: string
}

export const FIELD_LABEL: Record<ChangeField, string> = {
  assignee: '担当者',
  start: '開始日',
  due: '期限日',
  estimatedHours: '予定時間',
  status: '状態',
  milestone: 'マイルストーン',
  predecessors: '先行課題'
}

const STD_STATUSES = ['未対応', '処理中', '処理済み', '完了']
const fmtPreds = (ps: string[]) => (ps.length ? ps.join(', ') : null)
const proposalPreds = (r: ProposalRow) => r.after ? r.after.split(', ') : []
const msNameOf = (ms: Milestone[], pk: string, id: number | null) => (id == null ? null : ms.find(m => m.projectKey === pk && m.id === id)?.name ?? `ID ${id}`)

/** 選んだ変更を全部重ね、変更した課題からたどれる先行関係に循環がないかを確かめる */
export function validatePredecessorChanges(issues: readonly Pick<Issue, 'key' | 'predecessors'>[], rows: readonly ProposalRow[]): string | null {
  const changes = rows.filter(r => r.field === 'predecessors')
  if (!changes.length) return null
  const graph = new Map(issues.map(i => [i.key, i.predecessors]))
  for (const r of changes) graph.set(r.key, proposalPreds(r))

  const done = new Set<string>()
  const visiting = new Set<string>()
  for (const r of changes) {
    if (done.has(r.key)) continue
    const stack = [{ key: r.key, next: 0 }]
    visiting.add(r.key)
    while (stack.length) {
      const frame = stack[stack.length - 1]
      const predecessors = graph.get(frame.key) ?? []
      if (frame.next === predecessors.length) {
        visiting.delete(frame.key)
        done.add(frame.key)
        stack.pop()
        continue
      }
      const key = predecessors[frame.next++]
      if (visiting.has(key)) return `先行課題が循環します（${frame.key} → ${key}）`
      if (!done.has(key)) {
        visiting.add(key)
        stack.push({ key, next: 0 })
      }
    }
  }
  return null
}

/** 変更の案を確かめて差分にする（AIは書き込めない。ここで作った差分を、利用者が承認したときだけ反映する） */
export function buildProposal(w: World, a: { changes?: unknown; title?: unknown }, id: string, at: number): Proposal | { error: string } {
  if (!Array.isArray(a.changes) || !a.changes.length) return { error: 'changes が空です' }
  if (a.changes.length > 30) return { error: '一度に提案できるのは30件までです' }
  const rows: ProposalRow[] = []
  const warnings: string[] = []
  const errors: string[] = []
  const seen = new Set<string>()
  const all = pool(w)
  const projectOf = new Map(all.map(i => [i.key, i.projectKey]))
  for (const c of a.changes as Record<string, unknown>[]) {
    if (!c || typeof c !== 'object') { errors.push('changes の形が違います'); continue }
    const key = String(c.key ?? '')
    // 同じ課題を2回入れると、見せる差分と書く値がずれるので断る
    if (seen.has(key)) { errors.push(`${key} が2回入っています。1つにまとめてください`); continue }
    seen.add(key)
    const is = w.issues.find(i => i.key === key)
    if (!is) { errors.push(`${key} は${scope(w)}の課題ではありません`); continue }
    const lock = w.lockOf(key)
    if (lock) { errors.push(`${key}：${lock}`); continue }
    const summary = is.summary
    if ('assignee' in c) {
      const v = c.assignee == null || c.assignee === '' ? null : String(c.assignee)
      if (v != null && !membersFor(w, is.projectKey).includes(v)) errors.push(`${v} は ${is.projectKey} のメンバーではありません（メンバー：${membersFor(w, is.projectKey).join('、')}）`)
      else if (v !== is.assignee) rows.push({ key, summary, field: 'assignee', before: is.assignee, after: v })
    }
    if ('status' in c && c.status != null && c.status !== '') {
      const v = String(c.status)
      const allowed = w.statusesOf?.(is.projectKey) ?? STD_STATUSES
      if (!allowed.includes(v)) errors.push(`${key} の状態「${v}」は ${is.projectKey} にありません（${allowed.join('、')}）`)
      else if (v !== is.status) rows.push({ key, summary, field: 'status', before: is.status, after: v })
    }
    if ('estimatedHours' in c) {
      const raw = c.estimatedHours
      if (raw === null) {
        if (is.estimatedHours != null) rows.push({ key, summary, field: 'estimatedHours', before: String(is.estimatedHours), after: null })
      } else {
        const n = typeof raw === 'number' || (typeof raw === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim()))
          ? Number(raw) : NaN
        if (!Number.isFinite(n) || n < 0 || n > 999999) errors.push(`${key} の予定時間「${String(raw)}」は 0 以上の数にしてください`)
        else {
          const rounded = Math.round(n * 100) / 100
          if (rounded !== is.estimatedHours) rows.push({ key, summary, field: 'estimatedHours', before: is.estimatedHours == null ? null : String(is.estimatedHours), after: String(rounded) })
        }
      }
    }
    if ('milestone' in c) {
      const raw = c.milestone
      const candidates = typeof raw === 'string' ? w.milestones.filter(m => m.projectKey === is.projectKey && m.name === raw) : []
      const clear = raw === null || (candidates.length === 0 && (raw === '' || raw === 'なし'))
      if (!clear && candidates.length !== 1) errors.push(`${key} のマイルストーン「${String(raw)}」を ${is.projectKey} で一つに特定できません`)
      else {
        const beforeId = is.milestoneId
        const afterId = clear ? null : candidates[0].id
        if (afterId !== beforeId) {
          const before = msNameOf(w.milestones, is.projectKey, beforeId)
          const after = clear ? null : candidates[0].name
          rows.push({ key, summary, field: 'milestone', before, after, beforeId, afterId })
        }
      }
    }
    if ('predecessors' in c) {
      const raw = c.predecessors
      const arr: unknown[] | null = raw === null ? [] : Array.isArray(raw) ? raw : null
      if (!arr) errors.push(`${key} の先行課題は課題キーの配列で指定してください`)
      else {
        const valid = (k: unknown): k is string => typeof k === 'string' && /^[A-Z][A-Z0-9_]*-\d+$/.test(k) && k !== key && projectOf.get(k) === is.projectKey
        const predecessors = arr.filter(valid)
        if (predecessors.length !== arr.length) errors.push(`${key} の先行課題は同じプロジェクトの有効な別課題キーにしてください`)
        else {
          const before = fmtPreds(is.predecessors)
          const after = fmtPreds([...new Set(predecessors)])
          if (before !== after) rows.push({ key, summary, field: 'predecessors', before, after })
        }
      }
    }
    let ns: Day | null | undefined, nd: Day | null | undefined
    for (const f of ['start', 'due'] as const) {
      if (!(f in c)) continue
      const raw = c[f]
      const v = raw == null || raw === '' ? null : day(raw)
      if (raw != null && raw !== '' && v == null) { errors.push(`${key} の${FIELD_LABEL[f]}「${String(raw)}」は日付（YYYY-MM-DD）ではありません`); continue }
      if (f === 'start') ns = v
      else nd = v
      const after = v == null ? null : iso(v)
      if (after !== is[f]) rows.push({ key, summary, field: f, before: is[f], after })
    }
    const s2 = ns !== undefined ? ns : is.start ? toDay(is.start) : null
    const d2 = nd !== undefined ? nd : is.due ? toDay(is.due) : null
    if (s2 != null && d2 != null && s2 > d2) errors.push(`${key} の開始日が期限日より後になります`)
    else if (ns !== undefined || nd !== undefined) warnings.push(...dateImpacts(w, is, s2, d2))
  }
  if (errors.length) return { error: errors.join('\n') }
  if (!rows.length) return { error: '今の値から変わる項目がありません' }
  const cycle = validatePredecessorChanges(all, rows)
  if (cycle) return { error: cycle }
  return { id, title: String(a.title ?? '').slice(0, 200), rows, warnings: [...new Set(warnings)], at, state: 'open' }
}

/** 反映の直前に読み直したBacklogの値と、提案の「変更前」が同じか。違う項目を返す（他の人が先に変えた） */
export function conflicts(
  p: Proposal,
  latest: Map<string, Pick<Issue, 'assignee' | 'start' | 'due'> & Partial<Pick<Issue, 'estimatedHours' | 'status' | 'milestoneId' | 'predecessors' | 'projectKey'>>>,
  milestones: Milestone[] = []
): string[] {
  return p.rows.flatMap(r => {
    const now = latest.get(r.key)
    if (!now) return [`${r.key} をBacklogから読み直せませんでした`]
    let cur: string | null = null
    if (r.field === 'milestone') {
      if (r.beforeId === undefined || r.afterId === undefined || now.milestoneId === undefined) {
        return [`${r.key} のマイルストーンのIDを確認できませんでした`]
      }
      if (now.milestoneId === r.beforeId) return []
      cur = msNameOf(milestones, now.projectKey ?? r.key.slice(0, r.key.lastIndexOf('-')), now.milestoneId)
      const after = now.milestoneId === null ? 'なし' : `${cur}（ID ${now.milestoneId}）`
      return [`${r.key} のマイルストーンは、Backlogでは「${after}」に変わっています`]
    }
    if (r.field === 'assignee' || r.field === 'start' || r.field === 'due') cur = now[r.field]
    else if (r.field === 'estimatedHours') cur = now.estimatedHours == null ? null : String(now.estimatedHours)
    else if (r.field === 'status') cur = now.status ?? null
    else if (r.field === 'predecessors') cur = fmtPreds(now.predecessors ?? [])
    return cur === r.before ? [] : [`${r.key} の${FIELD_LABEL[r.field]}は、Backlogでは「${cur ?? 'なし'}」に変わっています（提案の変更前は「${r.before ?? 'なし'}」）`]
  })
}

/** 提案を、課題ごとの変更（書き込む形）にする */
export function proposalEdits(p: Proposal, _milestones?: Milestone[]): {
  key: string
  assignee?: string | null
  start?: string | null
  due?: string | null
  estimatedHours?: number | null
  status?: Issue['status']
  milestoneId?: number | null
  predecessors?: string[]
}[] {
  const by = new Map<string, Record<string, unknown>>()
  for (const r of p.rows) {
    const cur = by.get(r.key) ?? {}
    if (r.field === 'estimatedHours') cur.estimatedHours = r.after == null ? null : Number(r.after)
    else if (r.field === 'milestone') {
      if (r.afterId === undefined) continue
      cur.milestoneId = r.afterId
    } else if (r.field === 'predecessors') cur.predecessors = proposalPreds(r)
    else cur[r.field] = r.after
    by.set(r.key, cur)
  }
  return [...by].map(([key, v]) => ({ key, ...v }))
}
