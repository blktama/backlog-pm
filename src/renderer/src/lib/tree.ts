// ガントの行の組み立て：マイルストーン → 親課題 → 子課題のツリー、フィルタ、ソート、フラット表示
import { type Day, toDay } from './date.ts'
import type { Issue, Milestone, StatusName } from './types.ts'
import { isDone } from './bars.ts'
import { groupTitle, partition, type Grouper } from './grouping.ts'

export type SortKey = 'due' | 'start' | 'actualEnd' | 'key' | 'assignee' | 'status'
export const SORT_LABEL: Record<SortKey, string> = { due: '完了予定日', start: '開始日', actualEnd: '実績終了日', key: '課題キー', assignee: '担当者', status: '状態' }

export interface Filters {
  /** 担当者（フルネーム。'未割当' と '自分' も可）。null＝条件なし */
  assignees: string[] | null
  /** 状態。null＝条件なし */
  statuses: StatusName[] | null
  /** 状態の条件に加えて「直近7日（今日を含む）に完了した課題」も含める（名前は保存値との互換のため据え置き） */
  doneThisWeek: boolean
  sort: { key: SortKey; asc: boolean } | null
  /** マイルストーンのID（0＝マイルストーンなし）。null＝条件なし。古い保存値にはないので省略可 */
  milestones?: number[] | null
  /** 種別の名前 */
  types?: string[] | null
  /** キーワード（件名・課題キーに含む） */
  keyword?: string | null
  /** 入力もれ（どれかに当たる）：予定日なし・実績開始日なし・実績終了日なし */
  missing?: Missing[] | null
  /** リストの属性（大区分など）。属性ID→選んだ値（''＝未設定）。属性ごとはAND、値はOR */
  attrs?: Record<string, string[]> | null
}

/** 入力もれの条件 */
export type Missing = 'plan' | 'halfPlan' | 'noHours' | 'actualStart' | 'actualEnd' | 'overdue'
export const MISSING_LABEL: Record<Missing, string> = {
  plan: '予定日なし',
  halfPlan: '開始・期限の片方なし',
  noHours: '予定時間なし',
  actualStart: '実績開始日なし',
  actualEnd: '実績終了日なし',
  overdue: '期日越え'
}
/** 入力もれに当たるか（予定日なし＝開始日も期限日も無い、期日越え＝未完了でマイルストーン期日を越えている） */
export const isMissing = (
  i: Pick<Issue, 'start' | 'due' | 'actualStart' | 'actualEnd'> & Partial<Pick<Issue, 'estimatedHours' | 'status'>>,
  m: Missing,
  msDue?: string | null
): boolean =>
  m === 'plan' ? !i.start && !i.due
    : m === 'halfPlan' ? Boolean(i.start) !== Boolean(i.due)
    : m === 'noHours' ? i.estimatedHours == null
    : m === 'actualStart' ? !i.actualStart
    : m === 'actualEnd' ? !i.actualEnd
    : !!i.due && !(i.status && isDone({ status: i.status })) && !!msDue && i.due > msDue

export const NO_FILTERS: Filters = { assignees: null, statuses: null, doneThisWeek: false, sort: null, milestones: null, types: null, keyword: null, missing: null, attrs: null }

export type Row =
  | { kind: 'ms'; id: string; milestone: Milestone | null; count: number; collapsed: boolean; issues: Issue[] }
  /** まとめ方（大区分など）の見出し。depth 1 は2段目、2 は3段目。issues：中の課題（括弧の期間を出すため） */
  | { kind: 'grp'; id: string; label: string; none: boolean; depth: 0 | 1 | 2; count: number; collapsed: boolean; issues: Issue[] }
  /** プロジェクトの見出し（人の画面で、プロジェクトごとにまとめるとき） */
  | { kind: 'proj'; id: string; name: string; color: string; count: number; collapsed: boolean }
  | {
      kind: 'issue'
      issue: Issue
      /** 0＝親（または子を持たない課題）、1＝子 */
      depth: 0 | 1
      /** 表示対象の子の数（0なら開閉の印を出さない） */
      childCount: number
      collapsed: boolean
      /** 条件に合わないが、子が合うので文脈として薄く出す */
      dim: boolean
      /** 親の工数＝子の合計（子がない課題は自分の値） */
      est: number | null
      act: number | null
      sum: boolean
      /** 親なら、表示対象の子（閉じたときのまとめの帯に使う） */
      kids?: Issue[]
    }

export interface BuildOptions {
  flat: boolean
  /** たたんだ親課題のキーとマイルストーンの行ID（'ms:<id>' / 'ms:none'） */
  collapsed: ReadonlySet<string>
  today: Day
  /** 「自分」のフルネーム */
  me: string
  /** 状態の並び順（プロジェクトの状態の順。なければ標準の4つ） */
  statusOrder?: readonly string[]
  /** まとめ方（なし・マイルストーン1段だけ＝今までどおりマイルストーンごと） */
  group?: Grouper[]
}

/** 標準の状態の順 */
export const STD_STATUS_ORDER: readonly string[] = ['未対応', '処理中', '処理済み', '完了']

/**
 * そのプロジェクトで効く条件にする。状態はプロジェクトごとに追加できるので、
 * このプロジェクトにない状態は外す（条件自体は消さずに持っておき、別のプロジェクトでは効く）。
 * 効く状態がひとつも残らなければ、状態では絞らない
 */
export function effectiveFilters(f: Filters, statusNames: readonly string[]): Filters {
  if (!f.statuses) return f
  const eff = f.statuses.filter(s => statusNames.includes(s))
  if (eff.length === f.statuses.length) return f
  return { ...f, statuses: eff.length ? eff : null }
}

const NONE = 'ms:none'
export const msRowId = (m: Milestone | null) => (m ? `ms:${m.id}` : NONE)

/** 条件に合うか（担当者・状態・マイルストーン・種別・キーワードのAND。各条件の中はOR） */
export function matches(i: Issue, f: Filters, today: Day, me: string, msDueOf?: (i: Issue) => string | null): boolean {
  if (f.assignees) {
    const who = i.assignee ?? '未割当'
    const ok = f.assignees.some(a => a === who || (a === '自分' && who === me))
    if (!ok) return false
  }
  if (f.statuses) {
    // 直近7日＝今日と、その前の6日（実績終了日で判定）
    const doneThisWeek = f.doneThisWeek && i.status === '完了' && !!i.actualEnd && toDay(i.actualEnd) >= today - 6 && toDay(i.actualEnd) <= today
    if (!f.statuses.includes(i.status) && !doneThisWeek) return false
  }
  if (f.milestones && !f.milestones.includes(i.milestoneId ?? 0)) return false
  if (f.types && !f.types.includes(i.issueType ?? '')) return false
  // 知らない値（新しい版で書き出した設定など）は無視する
  const miss = f.missing?.filter(m => m in MISSING_LABEL)
  if (miss?.length && !miss.some(m => isMissing(i, m, msDueOf?.(i)))) return false
  const kw = f.keyword?.trim().toLowerCase()
  if (kw && !i.summary.toLowerCase().includes(kw) && !i.key.toLowerCase().includes(kw)) return false
  if (f.attrs) {
    for (const [id, vs] of Object.entries(f.attrs)) {
      if (vs?.length && !vs.includes(i.attrs?.[Number(id)] ?? '')) return false
    }
  }
  return true
}

/** 課題キーの比較（プロジェクト→番号の数値順） */
export function compareKey(a: string, b: string): number {
  const [pa, na] = a.split('-'), [pb, nb] = b.split('-')
  return pa === pb ? Number(na) - Number(nb) : pa < pb ? -1 : 1
}

/** 並べ替えの比較。日付・担当者が未設定のものは昇順・降順にかかわらず末尾。同順位はキー順 */
export function comparator(sort: Filters['sort'], statusOrder: readonly string[] = STD_STATUS_ORDER): (a: Issue, b: Issue) => number {
  const key = sort?.key ?? 'start'
  const dir = sort ? (sort.asc ? 1 : -1) : 1
  // 状態はプロジェクトの状態の順（知らない状態は後ろ）
  const rank = (s: string) => { const n = statusOrder.indexOf(s); return n < 0 ? statusOrder.length : n }
  const val = (i: Issue): string | number | null =>
    key === 'due' ? i.due : key === 'start' ? i.start : key === 'actualEnd' ? i.actualEnd : key === 'assignee' ? i.assignee : key === 'status' ? rank(i.status) : null
  return (a, b) => {
    if (key !== 'key') {
      const va = val(a), vb = val(b)
      if (va === null && vb !== null) return 1
      if (vb === null && va !== null) return -1
      if (va !== null && vb !== null && va !== vb) return (va < vb ? -1 : 1) * dir
    } else {
      return compareKey(a.key, b.key) * dir
    }
    return compareKey(a.key, b.key)
  }
}

const sum = (xs: (number | null)[]): number | null => (xs.some(x => x !== null) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null)

/** 課題に割り当てがなければ、親課題のマイルストーンの期日を使う */
export function msDueResolver(issues: readonly Issue[], milestones: readonly Milestone[]): (i: Issue) => string | null {
  const byKey = new Map(issues.map(i => [i.key, i]))
  const msDueMap = new Map(milestones.map(m => [`${m.projectKey}|${m.id}`, m.due]))
  return i => {
    const mid = i.milestoneId ?? (i.parentKey ? byKey.get(i.parentKey)?.milestoneId ?? null : null)
    return mid != null ? msDueMap.get(`${i.projectKey}|${mid}`) ?? null : null
  }
}

export function buildRows(issues: Issue[], milestones: Milestone[], f: Filters, o: BuildOptions): Row[] {
  const msDueOf = msDueResolver(issues, milestones)
  const ok = (i: Issue) => matches(i, f, o.today, o.me, msDueOf)
  const cmp = comparator(f.sort, o.statusOrder)
  const keys = new Set(issues.map(i => i.key))
  const children = new Map<string, Issue[]>()
  for (const i of issues) if (i.parentKey && keys.has(i.parentKey)) children.set(i.parentKey, [...(children.get(i.parentKey) ?? []), i])
  const isTop = (i: Issue) => !i.parentKey || !keys.has(i.parentKey)
  const hours = (i: Issue) => {
    const kids = children.get(i.key)
    return kids ? { est: sum(kids.map(k => k.estimatedHours)), act: sum(kids.map(k => k.actualHours)), sum: true } : { est: i.estimatedHours, act: i.actualHours, sum: false }
  }

  // フラット表示：親子を崩して、条件に合う課題を一列に並べる
  if (o.flat) {
    return issues.filter(ok).sort(cmp).map(i => ({ kind: 'issue', issue: i, depth: 0, childCount: 0, collapsed: false, dim: false, ...hours(i) }))
  }

  // まとめの中の行：親（期限などの順）→子。条件に合わない親は、合う子があれば薄く出す
  const blockOf = (tops: Issue[]): Row[] => {
    const block: Row[] = []
    for (const p of [...tops].sort(cmp)) {
      const kids = (children.get(p.key) ?? []).filter(ok).sort(cmp)
      if (!ok(p) && kids.length === 0) continue
      const collapsed = o.collapsed.has(p.key)
      block.push({ kind: 'issue', issue: p, depth: 0, childCount: kids.length, collapsed, dim: !ok(p), ...hours(p), ...(kids.length ? { kids } : {}) })
      if (!collapsed) for (const k of kids) block.push({ kind: 'issue', issue: k, depth: 1, childCount: 0, collapsed: false, dim: false, ...hours(k) })
    }
    return block
  }
  // 見出しに出す件数と、括弧の期間に使う課題（たたんでいても中の全部）
  const familyOf = (tops: Issue[]): Issue[] => tops.flatMap(p => {
    const kids = (children.get(p.key) ?? []).filter(ok)
    return ok(p) || kids.length ? [p, ...kids] : []
  })

  // まとめ方を選んでいるとき：1段目（マイルストーンなら今までの見出し）→2段目→3段目→親→子。子は親のまとめに入れる
  const g = o.group ?? []
  if (g.length && !(g.length === 1 && g[0].key === 'ms')) {
    const rows: Row[] = []
    // depth：何段目のまとめ方か。shown：上に出した見出しの段数（字下げに使う。段を飛ばしたときは depth より少ない）
    const level = (tops: Issue[], depth: 0 | 1 | 2 | 3, prefix: string, shown: 0 | 1 | 2 | 3 = depth) => {
      const gr = g[depth]
      if (!gr) { rows.push(...blockOf(tops)); return }
      const parts = partition(tops, i => i, gr)
      // 2段目・3段目がみな未設定なら（その区分は使っていない）、「未設定」の見出しを挟まずに次の段へ
      if (depth > 0 && parts.length === 1 && parts[0].value === null) { level(tops, (depth + 1) as 1 | 2 | 3, prefix, shown); return }
      for (const { value, items } of parts) {
        const fam = familyOf(items)
        if (!fam.length) continue
        if (depth === 0 && gr.key === 'ms') {
          const m = value === null ? null : milestones.find(x => String(x.id) === value) ?? null
          const id = msRowId(m)
          const collapsed = o.collapsed.has(id)
          rows.push({ kind: 'ms', id, milestone: m, count: fam.length, collapsed, issues: fam })
          if (!collapsed) level(items, 1, id, 1)
          continue
        }
        const id = `${prefix}g:${gr.key}=${value ?? ''}`
        const collapsed = o.collapsed.has(id)
        rows.push({ kind: 'grp', id, label: groupTitle(gr, value), none: value === null, depth: Math.min(shown, 2) as 0 | 1 | 2, count: fam.length, collapsed, issues: fam })
        if (!collapsed) level(items, (depth + 1) as 1 | 2 | 3, `${id}/`, (shown + 1) as 1 | 2 | 3)
      }
    }
    level(issues.filter(isTop), 0, '')
    return rows
  }

  // ツリー表示：マイルストーン（期日順、未設定は最後）ごとに親→子
  const groups: (Milestone | null)[] = [...milestones].sort((a, b) => {
    // 期日のないマイルストーンは、期日のあるものの後ろ
    const da = a.due ?? '\uffff', db = b.due ?? '\uffff'
    return da < db ? -1 : da > db ? 1 : a.id - b.id
  })
  groups.push(null)
  const rows: Row[] = []
  for (const m of groups) {
    // 「マイルストーンなし」には、未設定と、対象外のマイルストーンに付いた課題を入れる
    const inGroup = (i: Issue) => (m ? i.milestoneId === m.id : i.milestoneId === null || !milestones.some(x => x.id === i.milestoneId))
    const tops = issues.filter(i => isTop(i) && inGroup(i))
    const fam = familyOf(tops)
    if (!fam.length) continue
    const id = msRowId(m)
    const collapsed = o.collapsed.has(id)
    rows.push({ kind: 'ms', id, milestone: m, count: fam.length, collapsed, issues: fam })
    if (!collapsed) rows.push(...blockOf(tops))
  }
  return rows
}

/** 開け閉めできる行のID（マイルストーン・まとめ・プロジェクトの見出しと、子を持つ課題）。「全部閉じる」で使う。全部開いた行から集める */
export function collapsibleIds(rows: Row[]): string[] {
  return rows.flatMap(r => (r.kind === 'issue' ? (r.childCount > 0 ? [r.issue.key] : []) : [r.id]))
}
