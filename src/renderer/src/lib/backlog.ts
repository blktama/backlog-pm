// Backlog API の返す値を画面用の型に直す／画面での変更を Backlog へ送る形に直す（通信はしない）
import type { Issue, Milestone, Priority, StatusName } from './types.ts'
import type { ApiError } from '../../../shared/bridge.ts'

// ───── Backlog API の型（使う項目だけ） ─────
export interface BUser { id: number; userId?: string | null; name: string }
export interface BProject { id: number; projectKey: string; name: string; archived?: boolean }
export interface BVersion { id: number; projectId: number; name: string; description?: string | null; startDate: string | null; releaseDueDate: string | null; archived: boolean }
/** typeId：1 文字列、2 文章、3 数値、4 日付、5 1つ選ぶリスト、6 複数選ぶリスト、7 チェックボックス、8 ラジオ */
export interface BCustomField {
  id: number
  typeId: number
  name: string
  description?: string
  required?: boolean
  /** 使う種別のID（空ならすべての種別） */
  applicableIssueTypes?: number[]
  /** リスト類の選択肢 */
  items?: { id: number; name: string }[]
  /** チェックボックス・ラジオの「その他」の入力 */
  allowInput?: boolean
}
export interface BIssue {
  id: number
  projectId?: number
  issueKey: string
  summary: string
  issueType?: { id?: number; name: string } | null
  priority?: { id: number; name: string } | null
  description?: string | null
  resolution?: { id: number; name: string } | null
  versions?: { id: number }[]
  status: { id: number; name: string; color?: string }
  assignee: BUser | null
  category?: { id?: number; name: string }[]
  milestone?: { id: number }[]
  startDate: string | null
  dueDate: string | null
  estimatedHours: number | null
  actualHours: number | null
  parentIssueId: number | null
  customFields?: { id: number; name?: string; value: unknown; otherValue?: string | null }[]
}

/** カスタム属性の対応付け（属性のID。なければnull） */
export interface FieldMap { actualStart: number | null; actualEnd: number | null; predecessors: number | null }

export const FIELD_SPEC = [
  { id: 'actualStart', name: '実績開始日', typeId: 4, label: '実績開始日（日付）' },
  { id: 'actualEnd', name: '実績終了日', typeId: 4, label: '実績終了日（日付）' },
  { id: 'predecessors', name: '先行課題', typeId: 1, label: '先行課題（文字列）' }
] as const

/** 同じ名前・同じ型の属性を自動で選ぶ（前後の空白は無視） */
export function autoMap(fields: BCustomField[]): FieldMap {
  const pick = (name: string, typeId: number) => fields.find(f => f.typeId === typeId && f.name.trim() === name)?.id ?? null
  return { actualStart: pick('実績開始日', 4), actualEnd: pick('実績終了日', 4), predecessors: pick('先行課題', 1) }
}

/**
 * 保存していた対応付けを今の属性に当てはめる。
 * 保存なし→名前で自動選択、null（「なし」を選んだ）→なし、保存した属性が消えた・型が変わった→名前で選び直す
 */
export function resolveMap(saved: Partial<FieldMap> | undefined, fields: BCustomField[]): FieldMap {
  const auto = autoMap(fields)
  const out = { ...auto }
  for (const f of FIELD_SPEC) {
    if (!saved || !(f.id in saved)) continue
    const id = saved[f.id]
    out[f.id] = id === null ? null : fields.some(x => x.id === id && x.typeId === f.typeId) ? id! : auto[f.id]
  }
  return out
}

/** '2026-12-01T00:00:00Z' や '2026-12-01' を 'YYYY-MM-DD' に。日付として読めなければnull */
export function ymd(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}

/** 状態：標準の4つ（ID 1〜4）は名前を変えていても画面の名前にそろえる。追加した状態はそのままの名前 */
export const STD_STATUS: Record<number, StatusName> = { 1: '未対応', 2: '処理中', 3: '処理済み', 4: '完了' }
/** 優先度：ID 2 高、3 中、4 低 */
const PRIORITY: Record<number, Priority> = { 2: '高', 3: '中', 4: '低' }

/** 「KAN-10, KAN-12」「KAN-10、KAN-12」などから課題キーを取り出す（重複・自分自身は除く） */
export function parseKeys(v: unknown, self?: string): string[] {
  if (typeof v !== 'string') return []
  const keys = v.toUpperCase().split(/[\s,、，;；]+/).filter(k => /^[A-Z][A-Z0-9_]*-\d+$/.test(k) && k !== self)
  return [...new Set(keys)]
}

function field(raw: BIssue, id: number | null): unknown {
  if (id == null) return undefined
  return raw.customFields?.find(f => f.id === id)?.value
}

/**
 * 課題を画面用に直す。idToKey：同じプロジェクトの課題ID→キー（親課題をキーで持つため）
 */
export function toIssue(raw: BIssue, projectKey: string, idToKey: Map<number, string>, map: FieldMap): Issue {
  return {
    key: raw.issueKey,
    projectKey,
    summary: raw.summary,
    description: raw.description || undefined,
    assignee: raw.assignee?.name ?? null,
    status: STD_STATUS[raw.status.id] ?? raw.status.name,
    statusColor: STD_STATUS[raw.status.id] ? undefined : raw.status.color,
    milestoneId: raw.milestone?.[0]?.id ?? null,
    parentKey: raw.parentIssueId != null ? idToKey.get(raw.parentIssueId) ?? null : null,
    start: ymd(raw.startDate),
    due: ymd(raw.dueDate),
    actualStart: ymd(field(raw, map.actualStart)),
    actualEnd: ymd(field(raw, map.actualEnd)),
    estimatedHours: typeof raw.estimatedHours === 'number' ? raw.estimatedHours : null,
    actualHours: typeof raw.actualHours === 'number' ? raw.actualHours : null,
    predecessors: parseKeys(field(raw, map.predecessors), raw.issueKey),
    issueType: raw.issueType?.name ?? null,
    categories: (raw.category ?? []).map(c => c.name),
    priority: raw.priority ? PRIORITY[raw.priority.id] ?? null : null,
    attrs: filterAttrs(raw),
    cf: fieldTexts(raw)
  }
}

/** カスタム属性の値を表に出す文字にする（属性の名前→文字。空は入れない） */
export function fieldTexts(raw: Pick<BIssue, 'customFields'>): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const f of raw.customFields ?? []) {
    if (!f.name) continue
    const t = fieldText(f.value, f.otherValue)
    if (t) out[f.name] = t
  }
  return Object.keys(out).length ? out : undefined
}

function fieldText(v: unknown, other?: string | null): string {
  const one = (x: unknown): string => {
    if (x == null) return ''
    if (typeof x === 'number') return String(x)
    // 日付の属性は 'YYYY-MM-DD' か 'YYYY-MM-DDT00:00:00Z' で来る。複数行の文字は1行目だけ
    if (typeof x === 'string') return /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(x) ? x.slice(0, 10).replaceAll('-', '/') : x.split('\n')[0]
    if (typeof x === 'object' && 'name' in x && typeof (x as { name: unknown }).name === 'string') return (x as { name: string }).name
    return ''
  }
  const parts = (Array.isArray(v) ? v.map(one) : [one(v)]).filter(Boolean)
  if (other) parts.push(other)
  return parts.join('、')
}

/** 属性IDごとの絞り込み用の値。文字列は前後の空白を除き、単一選択は項目名を使う */
export function filterAttrs(raw: Pick<BIssue, 'customFields'>): Record<number, string> | undefined {
  const out: Record<number, string> = {}
  for (const f of raw.customFields ?? []) {
    if (typeof f.value === 'string') {
      const value = f.value.trim()
      if (value) out[f.id] = value
      continue
    }
    const v = f.value as { name?: unknown } | null
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.name === 'string') out[f.id] = v.name
  }
  return Object.keys(out).length ? out : undefined
}

/** マイルストーン（アーカイブ済みは出さない）。期日がなければnull */
export function toMilestones(versions: BVersion[], projectKey: string): Milestone[] {
  return versions.filter(v => !v.archived).map(v => ({ id: v.id, projectKey, name: v.name, due: ymd(v.releaseDueDate), start: ymd(v.startDate), description: (v.description ?? '').trim() }))
}

/** 取得済みの課題に、差分で取った課題を重ねる（キーが同じものは置き換え、新しいものは足す） */
export function mergeIssues(base: Issue[], fresh: Issue[]): Issue[] {
  const m = new Map(fresh.map(i => [i.key, i]))
  const out = base.map(i => m.get(i.key) ?? i)
  const known = new Set(base.map(i => i.key))
  for (const i of fresh) if (!known.has(i.key)) out.push(i)
  return out
}

/** 差分取得の基準日（前回取得した日の前日。Backlogは日単位でしか指定できないため、時差や日付またぎで取りこぼさないよう1日戻す） */
export function sinceDate(fetchedAt: number): string {
  return new Date(fetchedAt - 864e5).toISOString().slice(0, 10)
}

/** プロジェクトの色（Backlogにはないので、並び順で決める） */
export const PROJECT_COLORS = ['#7FB4FF', '#7DDBB1', '#E9B872', '#C39BF5', '#F29C9C', '#8FD3E0', '#C7C26B', '#B9A6E8']

// ───── 通信エラー ─────

/** 失敗の理由を、画面に出す短い文にする */
export function errorText(e: ApiError): string {
  switch (e.kind) {
    case 'net': return 'Backlogに接続できません'
    case 'auth': return 'APIキーが使えません'
    case 'perm': return '権限がありません'
    case 'notfound': return '見つかりません（削除された可能性があります）'
    case 'limit': return 'アクセスが多すぎます。少し待ってから試してください'
    default: return e.message || `エラー（${e.status ?? '不明'}）`
  }
}

/** 取得時刻の表示（出力したHTMLの見出し）：2026/12/05 10:42 にBacklogから取得 */
export function fetchedText(at?: number): string {
  if (!at) return ''
  const d = new Date(at), p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} にBacklogから取得`
}
