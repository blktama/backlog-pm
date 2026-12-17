// 課題の変更（画面で変えた項目だけを持つ）と、それをBacklogの更新・追加の項目に直す処理（通信はしない）
import type { Issue, StatusName } from './types.ts'
import type { Form } from '../../../shared/writes.ts'

/** 書き換えられる項目 */
export const EDIT_FIELDS = ['start', 'due', 'assignee', 'status', 'estimatedHours', 'actualHours', 'milestoneId', 'parentKey', 'predecessors', 'actualStart', 'actualEnd', 'cf'] as const
export type EditField = (typeof EDIT_FIELDS)[number]

/**
 * 課題の変更。key と、変える項目だけを持つ。
 * cf：リストの属性（属性ID→名前と選択肢の名前。null＝空にする）。変える属性だけを持ち、ほかの属性はそのまま
 */
export type Edit = { key: string } & Partial<Pick<Issue, Exclude<EditField, 'cf'>>> & { cf?: Record<number, CfChange> }
/** リストの属性の変更（name：属性名。value：選択肢の名前、null＝空） */
export interface CfChange { name: string; value: string | null }

/** Backlogの状態（プロジェクトごと）・種別 */
export interface StatusDef { id: number; name: StatusName; color?: string }
export interface TypeDef { id: number; name: string }
/** プロジェクトの、書き込みに使う情報 */
export interface ProjectMeta {
  projectId: number
  users: { id: number; name: string }[]
  statuses: StatusDef[]
  types: TypeDef[]
  /** 先行課題の属性ID（対応付けが「なし」ならnull） */
  predField: number | null
  /** 実績開始日・実績終了日の属性ID（対応付けが「なし」ならnull） */
  actualStartField: number | null
  actualEndField: number | null
  /** 課題キー→課題ID（親課題の指定に使う） */
  idOf: (key: string) => number | undefined
  /** カスタム属性の定義（リストの属性の書き込みに使う） */
  fields?: { id: number; name: string; typeId: number; items?: { id: number; name: string }[] }[]
}

/** まとめて変えられるリストの属性か（単一リスト・ラジオ） */
export const isListField = (f: { typeId: number }) => f.typeId === 5 || f.typeId === 8

/**
 * 属性がその課題の種別で使えるか（属性の「使う種別」が空ならすべて）。
 * 種別が分からない課題は使えるものとする（送ってBacklogに任せる）
 */
export function fieldApplies(f: { applicableIssueTypes?: number[] }, i: Pick<Issue, 'issueType'>, types: TypeDef[]): boolean {
  if (!f.applicableIssueTypes?.length) return true
  const t = types.find(x => x.name === i.issueType)
  return !t || f.applicableIssueTypes.includes(t.id)
}

/** 優先度（Backlogで決まっているID） */
export const PRIORITY_ID = { 高: 2, 中: 3, 低: 4 } as const

/** 変更に入っている項目 */
export const fieldsOf = (e: Edit): EditField[] => EDIT_FIELDS.filter(f => f in e)

/** 課題に変更を重ねる */
export function applyEdit(i: Issue, e: Edit): Issue {
  const out: Issue = { ...i }
  for (const f of fieldsOf(e)) {
    if (f === 'cf') {
      // 表示用の文字（属性名で引く）と、まとめ方に使う値（属性IDで引く）の両方を変える
      const attrs: Record<number, string> = { ...i.attrs }, cf: Record<string, string> = { ...i.cf }
      for (const [id, c] of Object.entries(e.cf!)) {
        if (c.value == null) { delete attrs[Number(id)]; delete cf[c.name] }
        else { attrs[Number(id)] = c.value; cf[c.name] = c.value }
      }
      out.attrs = Object.keys(attrs).length ? attrs : undefined
      out.cf = Object.keys(cf).length ? cf : undefined
    } else (out as unknown as Record<string, unknown>)[f] = e[f]
  }
  return out
}

/** 課題のリストの属性の今の値 */
export const cfValue = (i: Pick<Issue, 'attrs' | 'cf'>, id: number, name: string): string | null => i.attrs?.[id] ?? i.cf?.[name] ?? null

/** 変更した項目の、今の値（取り消し・失敗したときに戻すため） */
export function before(i: Issue, e: Edit): Edit {
  const out: Edit = { key: i.key }
  for (const f of fieldsOf(e)) {
    if (f === 'cf') out.cf = Object.fromEntries(Object.entries(e.cf!).map(([id, c]) => [id, { name: c.name, value: cfValue(i, Number(id), c.name) }]))
    else (out as Record<string, unknown>)[f] = i[f]
  }
  return out
}

/** 状態を変えたら実績日を入れる状態か：処理中→実績開始日、処理済み・完了→実績終了日 */
export const actualFor = (status: string): 'actualStart' | 'actualEnd' | null =>
  status === '処理中' ? 'actualStart' : status === '処理済み' || status === '完了' ? 'actualEnd' : null

/**
 * 状態を変える変更に、空の実績日（今日）を足す。属性を対応付けていなければ足さない。
 * 同じ変更で実績日も変えているときは、そちらを優先する
 */
export function withActuals(e: Edit, cur: Pick<Issue, 'actualStart' | 'actualEnd'>, m: Pick<ProjectMeta, 'actualStartField' | 'actualEndField'>, todayIso: string): Edit {
  if (!('status' in e) || !e.status) return e
  const f = actualFor(e.status)
  if (!f || f in e || cur[f]) return e
  if ((f === 'actualStart' ? m.actualStartField : m.actualEndField) == null) return e
  return { ...e, [f]: todayIso }
}

/** 2つの変更をまとめる（後のほうが勝つ） */
export const mergeEdit = (a: Edit, b: Edit): Edit => (a.cf && b.cf ? { ...a, ...b, cf: { ...a.cf, ...b.cf } } : { ...a, ...b })

const same = (a: unknown, b: unknown) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i]) : a === b)

/** 課題が変更どおりの値になっているか（通信が切れたとき、保存されたかを確かめる） */
export const applied = (i: Issue, e: Edit): boolean =>
  fieldsOf(e).every(f => (f === 'cf' ? Object.entries(e.cf!).every(([id, c]) => cfValue(i, Number(id), c.name) === c.value) : same(i[f], e[f])))

class EditError extends Error {}

/** 変更をBacklogの更新の項目にする。担当者・状態・親課題が見つからなければ例外 */
export function editForm(e: Edit, m: ProjectMeta): Form {
  const f: Form = {}
  const num = (v: number | null | undefined) => (v == null ? '' : String(v))
  if ('start' in e) f.startDate = e.start ?? ''
  if ('due' in e) f.dueDate = e.due ?? ''
  if ('assignee' in e) {
    if (e.assignee == null) f.assigneeId = ''
    else {
      const u = m.users.find(x => x.name === e.assignee)
      if (!u) throw new EditError(`担当者「${e.assignee}」はこのプロジェクトのメンバーではありません`)
      f.assigneeId = String(u.id)
    }
  }
  if ('status' in e) {
    const s = m.statuses.find(x => x.name === e.status)
    if (!s) throw new EditError(`状態「${e.status}」が見つかりません`)
    f.statusId = String(s.id)
  }
  if ('estimatedHours' in e) f.estimatedHours = num(e.estimatedHours)
  if ('actualHours' in e) f.actualHours = num(e.actualHours)
  if ('milestoneId' in e) f['milestoneId[]'] = e.milestoneId == null ? [] : [String(e.milestoneId)]
  if ('parentKey' in e) {
    if (e.parentKey == null) f.parentIssueId = ''
    else {
      const id = m.idOf(e.parentKey)
      if (id === undefined) throw new EditError(`親課題 ${e.parentKey} が見つかりません`)
      f.parentIssueId = String(id)
    }
  }
  if ('actualStart' in e) {
    if (m.actualStartField == null) throw new EditError('「実績開始日」の属性が対応付けられていません（設定画面）')
    f[`customField_${m.actualStartField}`] = e.actualStart ?? ''
  }
  if ('actualEnd' in e) {
    if (m.actualEndField == null) throw new EditError('「実績終了日」の属性が対応付けられていません（設定画面）')
    f[`customField_${m.actualEndField}`] = e.actualEnd ?? ''
  }
  if ('predecessors' in e) {
    if (m.predField == null) throw new EditError('「先行課題」の属性が対応付けられていません（設定画面）')
    f[`customField_${m.predField}`] = (e.predecessors ?? []).join(',')
  }
  if (e.cf) {
    for (const [id, { name, value: v }] of Object.entries(e.cf)) {
      const def = m.fields?.find(x => x.id === Number(id) && isListField(x))
      if (!def) throw new EditError(`属性「${name}」が見つかりません`)
      if (v == null) f[`customField_${def.id}`] = ''
      else {
        const it = def.items?.find(x => x.name === v)
        if (!it) throw new EditError(`属性「${name}」に「${v}」の選択肢がありません`)
        f[`customField_${def.id}`] = String(it.id)
      }
    }
  }
  return f
}
export { EditError }

/** 追加する課題の入力 */
export interface Draft {
  summary: string
  /** 詳細説明（空なら送らない） */
  description?: string
  typeId: number
  priority: keyof typeof PRIORITY_ID
  assignee: string | null
  milestoneId: number | null
  parentKey: string | null
  start: string | null
  due: string | null
  estimatedHours: number | null
  /** カスタム属性（送る形のまま） */
  custom?: Form
}

/** 追加の項目にする（空の項目は送らない） */
export function draftForm(d: Draft, m: ProjectMeta): Form {
  const f: Form = { projectId: String(m.projectId), summary: d.summary.trim(), issueTypeId: String(d.typeId), priorityId: String(PRIORITY_ID[d.priority]) }
  if (d.description?.trim()) f.description = d.description
  const e: Edit = { key: '' }
  if (d.assignee) e.assignee = d.assignee
  if (d.milestoneId != null) e.milestoneId = d.milestoneId
  if (d.parentKey) e.parentKey = d.parentKey
  if (d.start) e.start = d.start
  if (d.due) e.due = d.due
  if (d.estimatedHours != null) e.estimatedHours = d.estimatedHours
  return { ...f, ...editForm(e, m), ...d.custom }
}

/**
 * 親課題にできる課題か（Backlogは1階層まで）。
 * 親にする課題は親を持たず、子にする課題は子を持たない。自分自身は不可
 */
export function canParent(child: Issue, parent: Issue, all: Issue[]): boolean {
  if (child.key === parent.key || child.projectKey !== parent.projectKey) return false
  if (parent.parentKey) return false
  return !all.some(i => i.parentKey === child.key)
}

/** 工数の入力（空なら未設定、数でなければ undefined＝受け付けない）。0.25 単位までに丸めない（Backlogは小数2桁まで） */
export function parseHours(s: string): number | null | undefined {
  const t = s.trim().replace(/[０-９．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  if (t === '') return null
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return undefined
  return Number(t)
}
