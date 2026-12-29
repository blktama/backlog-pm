// まとめ方：ガント・大線表の行を何でまとめるか（マイルストーン・カテゴリー・種別・1つだけ選ぶリスト型のカスタム属性）
// 保存値は 'ms' / 'cat' / 'type' / 'f:<属性ID>'。3段まで（1段目の中を2段目、その中を3段目で分ける）
import type { Issue, Milestone } from './types.ts'

/** まとめに使えるリスト型の属性（単一リスト・ラジオ）。items は選択肢の順 */
export interface ListField { id: number; name: string; items: string[] }

export interface GroupOption { key: string; label: string }

/** 1つのまとめ方：課題の値（null＝未設定）、見出しの名前、並べる順 */
export interface Grouper {
  key: string
  label: string
  valueOf: (i: Issue) => string | null
  labelOf: (v: string) => string
  /** 並べる順（小さいほど上）。未設定は呼ばずに最後 */
  rank: (v: string) => number
}

type FieldDef = { id: number; typeId: number; name: string; items?: { name: string }[] }

/** 単一リスト（5）とラジオ（8）だけ。複数選ぶものはまとめられないので出さない */
export const listFields = (fields: FieldDef[]): ListField[] =>
  fields.filter(f => f.typeId === 5 || f.typeId === 8).map(f => ({ id: f.id, name: f.name, items: (f.items ?? []).map(x => x.name) }))

/** 絞り込みには、課題から候補を拾う文字列型も使える */
export const filterFields = (fields: FieldDef[]): ListField[] =>
  [...listFields(fields), ...fields.filter(f => f.typeId === 1).map(({ id, name }) => ({ id, name, items: [] }))]

/** 選択肢の順に出し、課題だけにある値と選択中の値を後ろに足す */
export function filterValues(field: ListField | undefined, id: number, issues: Issue[], selected: string[]): string[] {
  const items = field?.items ?? []
  const extra = new Set(selected)
  for (const issue of issues) {
    const value = issue.attrs?.[id]
    if (value) extra.add(value)
  }
  const additional = [...extra].filter(value => value && !items.includes(value)).sort((a, b) => a.localeCompare(b, 'ja'))
  return [...items, ...additional]
}

export function groupOptions(fields: ListField[]): GroupOption[] {
  return [
    { key: 'ms', label: 'マイルストーン' },
    { key: 'cat', label: 'カテゴリー' },
    { key: 'type', label: '種別' },
    ...fields.map(f => ({ key: `f:${f.id}`, label: f.name }))
  ]
}

/** 名前の順（選択肢の順がないもの） */
const byName = (vs: string[]) => {
  const sorted = [...vs].sort((a, b) => a.localeCompare(b, 'ja'))
  return (v: string) => sorted.indexOf(v)
}

/** 保存値からまとめ方を作る。今のプロジェクトで使えないもの（消えた属性など）は null */
export function grouper(key: string, fields: ListField[], milestones: Milestone[], issues: Issue[]): Grouper | null {
  if (key === 'ms') {
    // 期日の早い順、期日のないマイルストーンは後ろ
    const ms = [...milestones].sort((a, b) => {
      const da = a.due ?? '\uffff', db = b.due ?? '\uffff'
      return da < db ? -1 : da > db ? 1 : a.id - b.id
    })
    return {
      key, label: 'マイルストーン',
      valueOf: i => (i.milestoneId != null && ms.some(m => m.id === i.milestoneId) ? String(i.milestoneId) : null),
      labelOf: v => ms.find(m => String(m.id) === v)?.name ?? v,
      rank: v => ms.findIndex(m => String(m.id) === v)
    }
  }
  if (key === 'cat') {
    // 複数付いていれば最初のカテゴリー
    const rank = byName([...new Set(issues.flatMap(i => i.categories.slice(0, 1)))])
    return { key, label: 'カテゴリー', valueOf: i => i.categories[0] ?? null, labelOf: v => v, rank }
  }
  if (key === 'type') {
    const rank = byName([...new Set(issues.flatMap(i => (i.issueType ? [i.issueType] : [])))])
    return { key, label: '種別', valueOf: i => i.issueType, labelOf: v => v, rank }
  }
  const f = key.startsWith('f:') ? fields.find(x => `f:${x.id}` === key) : undefined
  if (!f) return null
  // 選択肢の順。選択肢にない値（消した選択肢など）は後ろに名前の順
  const extra = byName([...new Set(issues.flatMap(i => { const v = i.attrs?.[f.id]; return v && !f.items.includes(v) ? [v] : [] }))])
  return {
    key, label: f.name,
    valueOf: i => i.attrs?.[f.id] ?? null,
    labelOf: v => v,
    rank: v => (f.items.includes(v) ? f.items.indexOf(v) : f.items.length + extra(v))
  }
}

/** まとめ方の段数の上限（大区分・中区分・小区分のように3段まで） */
export const MAX_GROUP = 3

/** 保存値（3段まで）を今のプロジェクトで使えるものだけにする */
export function groupersOf(keys: string[] | undefined, fields: ListField[], milestones: Milestone[], issues: Issue[]): Grouper[] {
  const out: Grouper[] = []
  for (const k of keys ?? []) {
    if (out.length >= MAX_GROUP || out.some(g => g.key === k)) continue
    const g = grouper(k, fields, milestones, issues)
    if (g) out.push(g)
  }
  return out
}

/** 課題をまとめ方の値で分ける（選択肢の順、未設定は最後） */
export function partition<T>(items: T[], issueOf: (t: T) => Issue, g: Grouper): { value: string | null; items: T[] }[] {
  const m = new Map<string | null, T[]>()
  for (const t of items) {
    const v = g.valueOf(issueOf(t))
    const arr = m.get(v)
    if (arr) arr.push(t)
    else m.set(v, [t])
  }
  return [...m.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : g.rank(a) - g.rank(b) || a.localeCompare(b, 'ja')))
    .map(([value, items]) => ({ value, items }))
}

/** まとめ方の見出しの名前（未設定は「（大区分 未設定）」） */
export const groupTitle = (g: Grouper, v: string | null) => (v === null ? (g.key === 'ms' ? 'マイルストーンなし' : `（${g.label} 未設定）`) : g.labelOf(v))
