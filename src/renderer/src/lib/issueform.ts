// 課題の編集画面の値と、Backlogの課題（取得した形・更新の項目）との変換（通信はしない）
import type { BCustomField, BIssue } from './backlog.ts'
import type { Form } from '../../../shared/writes.ts'
import { parseHours } from './edit.ts'

/** カスタム属性の値：1つの値（文字・数値・日付・選んだ選択肢のID）か、複数選んだ選択肢のID */
export type CustomValue = string | string[]

/** 複数選ぶ種類（複数リスト・チェックボックス） */
export const isMulti = (f: BCustomField): boolean => f.typeId === 6 || f.typeId === 7
/** 「その他」を入れられる種類（チェックボックス・ラジオで、許可されているとき） */
export const hasOther = (f: BCustomField): boolean => (f.typeId === 7 || f.typeId === 8) && !!f.allowInput

/** その種別で使う属性か（使う種別の指定がなければすべて） */
export const applies = (f: BCustomField, typeId: number): boolean => !f.applicableIssueTypes?.length || f.applicableIssueTypes.includes(typeId)

/** 編集画面の値 */
export interface IssueFields {
  summary: string
  description: string
  statusId: number
  resolutionId: number | null
  assigneeId: number | null
  issueTypeId: number
  priorityId: number
  categoryIds: number[]
  milestoneId: number | null
  /** 2つ目からのマイルストーン（画面には出さず、送るときに残す） */
  moreMilestones: number[]
  versionIds: number[]
  parentIssueId: number | null
  startDate: string
  dueDate: string
  /** 時間は入力のまま持つ（数でない入力は保存の前に止める） */
  estimatedHours: string
  actualHours: string
  custom: Record<number, CustomValue>
  /** 「その他」の入力 */
  other: Record<number, string>
}

const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : '')
const hours = (n: number | null | undefined) => (n == null ? '' : String(n))

/** カスタム属性の値を、画面の値にする */
export function customValue(f: BCustomField, v: unknown): CustomValue {
  if (isMulti(f)) return Array.isArray(v) ? v.map(x => String((x as { id: number }).id)) : []
  if (v == null) return ''
  if (f.typeId === 5 || f.typeId === 8) return typeof v === 'object' && 'id' in (v as object) ? String((v as { id: number }).id) : ''
  if (f.typeId === 4) return day(String(v))
  return String(v)
}

/** 取得した課題を、編集画面の値にする */
export function fieldsOf(raw: BIssue, defs: BCustomField[]): IssueFields {
  const custom: Record<number, CustomValue> = {}
  const other: Record<number, string> = {}
  for (const f of defs) {
    const c = raw.customFields?.find(x => x.id === f.id)
    custom[f.id] = customValue(f, c?.value)
    if (hasOther(f)) other[f.id] = c?.otherValue ?? ''
  }
  return {
    summary: raw.summary,
    description: raw.description ?? '',
    statusId: raw.status.id,
    resolutionId: raw.resolution?.id ?? null,
    assigneeId: raw.assignee?.id ?? null,
    issueTypeId: raw.issueType?.id ?? 0,
    priorityId: raw.priority?.id ?? 3,
    categoryIds: (raw.category ?? []).flatMap(c => (c.id != null ? [c.id] : [])),
    milestoneId: raw.milestone?.[0]?.id ?? null,
    moreMilestones: (raw.milestone ?? []).slice(1).map(m => m.id),
    versionIds: (raw.versions ?? []).map(v => v.id),
    parentIssueId: raw.parentIssueId ?? null,
    startDate: day(raw.startDate),
    dueDate: day(raw.dueDate),
    estimatedHours: hours(raw.estimatedHours),
    actualHours: hours(raw.actualHours),
    custom,
    other
  }
}

const sameSet = (a: (string | number)[], b: (string | number)[]) => a.length === b.length && a.every(x => b.includes(x))
const emptyValue = (v: CustomValue | undefined) => (Array.isArray(v) ? v.length === 0 : !(v ?? '').trim())

/** カスタム属性1つを項目にする */
function customEntry(f: BCustomField, v: CustomValue | undefined, out: Form): void {
  if (isMulti(f)) out[`customField_${f.id}[]`] = Array.isArray(v) ? v : []
  else out[`customField_${f.id}`] = typeof v === 'string' ? v.trim() : ''
}

/** 入力の誤り（保存の前に止める）。なければ null */
export function checkFields(v: IssueFields, defs: BCustomField[]): string | null {
  if (!v.summary.trim()) return '件名を入れてください'
  if (/[\r\n]/.test(v.summary)) return '件名に改行は入れられません'
  if (parseHours(v.estimatedHours) === undefined) return '予定時間は数で入れてください（例：8、2.5）'
  if (parseHours(v.actualHours) === undefined) return '実績時間は数で入れてください（例：8、2.5）'
  if (v.startDate && v.dueDate && v.dueDate < v.startDate) return '予定の終わりが始まりより前です'
  return missingRequired(defs, v.custom, v.issueTypeId) ?? badNumber(defs, v.custom, v.issueTypeId)
}

/** 必須のカスタム属性で、入っていないもの（その種別で使うものだけ）。なければ null */
export function missingRequired(defs: BCustomField[], custom: Record<number, CustomValue>, typeId: number): string | null {
  const f = defs.find(f => f.required && applies(f, typeId) && emptyValue(custom[f.id]))
  return f ? `「${f.name}」を入れてください` : null
}

/** 数値の属性に数でない値が入っているもの。なければ null */
export function badNumber(defs: BCustomField[], custom: Record<number, CustomValue>, typeId: number): string | null {
  const f = defs.find(f => f.typeId === 3 && applies(f, typeId) && typeof custom[f.id] === 'string' && (custom[f.id] as string).trim() !== '' && !/^-?\d+(\.\d+)?$/.test((custom[f.id] as string).trim()))
  return f ? `「${f.name}」は数で入れてください` : null
}

/**
 * 変えた項目だけを、Backlogの更新の項目にする（ほかの人が同時に変えた項目を上書きしないように）。
 * コメントは入れたときだけ送る
 */
export function changedForm(before: IssueFields, after: IssueFields, defs: BCustomField[], comment = ''): Form {
  const f: Form = {}
  // 件名は前後の空白、詳細は改行の形（Backlogは \r\n、入力欄は \n）の違いだけなら変えていない
  if (after.summary.trim() !== before.summary.trim()) f.summary = after.summary.trim()
  if (lf(after.description) !== lf(before.description)) f.description = after.description
  if (after.statusId !== before.statusId) f.statusId = String(after.statusId)
  if (after.resolutionId !== before.resolutionId) f.resolutionId = after.resolutionId == null ? '' : String(after.resolutionId)
  if (after.assigneeId !== before.assigneeId) f.assigneeId = after.assigneeId == null ? '' : String(after.assigneeId)
  if (after.issueTypeId !== before.issueTypeId) f.issueTypeId = String(after.issueTypeId)
  if (after.priorityId !== before.priorityId) f.priorityId = String(after.priorityId)
  if (!sameSet(after.categoryIds, before.categoryIds)) f['categoryId[]'] = after.categoryIds.map(String)
  // 2つ目からのマイルストーンは画面に出さないが、送るときは残す（外さないように）
  if (after.milestoneId !== before.milestoneId) f['milestoneId[]'] = [...(after.milestoneId == null ? [] : [after.milestoneId]), ...before.moreMilestones].map(String)
  if (!sameSet(after.versionIds, before.versionIds)) f['versionId[]'] = after.versionIds.map(String)
  if (after.parentIssueId !== before.parentIssueId) f.parentIssueId = after.parentIssueId == null ? '' : String(after.parentIssueId)
  if (after.startDate !== before.startDate) f.startDate = after.startDate
  if (after.dueDate !== before.dueDate) f.dueDate = after.dueDate
  const h = (s: string) => { const n = parseHours(s); return n == null ? '' : String(n) }
  if (h(after.estimatedHours) !== h(before.estimatedHours)) f.estimatedHours = h(after.estimatedHours)
  if (h(after.actualHours) !== h(before.actualHours)) f.actualHours = h(after.actualHours)
  for (const d of defs) {
    const a = after.custom[d.id], b = before.custom[d.id]
    const same = Array.isArray(a) || Array.isArray(b) ? sameSet((a ?? []) as string[], (b ?? []) as string[]) : sameText(d, a ?? '', b ?? '')
    if (!same) customEntry(d, a, f)
    if (hasOther(d) && (after.other[d.id] ?? '') !== (before.other[d.id] ?? '')) f[`customField_${d.id}_otherValue`] = after.other[d.id] ?? ''
  }
  if (comment.trim()) f.comment = comment
  return f
}

const lf = (s: string) => s.replace(/\r\n?/g, '\n')
/** 文字の属性が同じか（前後の空白・改行の形の違いは同じ。数値は 5 と 5.0 も同じ） */
function sameText(d: BCustomField, a: string, b: string): boolean {
  const x = lf(a).trim(), y = lf(b).trim()
  if (d.typeId === 3 && x !== '' && y !== '' && Number.isFinite(Number(x))) return Number(x) === Number(y)
  return x === y
}

/** 追加のときのカスタム属性（その種別で使うもので、入れたものだけ） */
export function customDraftForm(defs: BCustomField[], custom: Record<number, CustomValue>, other: Record<number, string>, typeId: number): Form {
  const f: Form = {}
  for (const d of defs) {
    if (!applies(d, typeId)) continue
    if (!emptyValue(custom[d.id])) customEntry(d, custom[d.id], f)
    if (hasOther(d) && other[d.id]?.trim()) f[`customField_${d.id}_otherValue`] = other[d.id].trim()
  }
  return f
}
