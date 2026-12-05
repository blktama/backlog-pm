// 日程の変更（バーのドラッグ・←→キー）：一緒に動かす課題の集め方と、新しい日付の計算
import { type Day, toDay, toIso, addBiz, bizDiff, fmtMD } from './date.ts'
import type { Issue } from './types.ts'

/** move＝期間を保って移動、start＝開始日だけ、end＝期限日だけ */
export type Edge = 'move' | 'start' | 'end'
/** biz＝営業日単位（既定）、cal＝暦日単位（Shift） */
export type Unit = 'biz' | 'cal'
/** main＝つかんだ課題（と選択中の課題）、child＝その子、succ＝後続 */
export type Kind = 'main' | 'child' | 'succ'

/** Backlogへ書き込む内容（予定の開始日・期限日） */
export interface DateChange { key: string; start: string | null; due: string | null }

export interface ShiftItem extends DateChange { kind: Kind }

/**
 * 一緒に動かす課題を集める（並びは main → 見つけた順）
 * - 移動：選んだ課題＋その子＋後続（後続の子・後続も、たどれるだけ）
 * - 期限の変更：選んだ課題＋後続（子は動かさない）
 * - 開始の変更・alone（Alt）：選んだ課題だけ
 */
export function collectTargets(issues: Issue[], keys: string[], edge: Edge, alone: boolean): { key: string; kind: Kind }[] {
  const out = keys.map(key => ({ key, kind: 'main' as Kind }))
  if (alone || edge === 'start') return out
  const kids = new Map<string, string[]>(), next = new Map<string, string[]>()
  const push = (m: Map<string, string[]>, k: string, v: string) => m.set(k, [...(m.get(k) ?? []), v])
  for (const i of issues) {
    if (i.parentKey) push(kids, i.parentKey, i.key)
    for (const p of i.predecessors) push(next, p, i.key)
  }
  const main = new Set(keys), seen = new Set(keys), queue = [...keys]
  while (queue.length) {
    const k = queue.shift()!
    const add = (c: string, kind: Kind) => {
      if (seen.has(c)) return
      seen.add(c)
      out.push({ key: c, kind })
      queue.push(c)
    }
    // 期限だけ変える課題の子はそのまま。それ以外（移動する課題）は子も一緒に動く
    if (!(main.has(k) && edge === 'end')) for (const c of kids.get(k) ?? []) add(c, 'child')
    for (const s of next.get(k) ?? []) add(s, 'succ')
  }
  return out
}

/**
 * カーソルの移動量（暦日）を、動かす量に直す。
 * 営業日単位では、基準の日から dd 日先までにある営業日の数（土日祝をまたぐ分は数えない）
 */
export function amount(ref: Day, dd: number, unit: Unit): number {
  return unit === 'cal' ? dd : bizDiff(ref, ref + dd)
}

/** 1件の新しい日付。開始・期限の片側だけ変えるときは、開始が期限を越えないように止める */
export function shifted(i: Issue, edge: Edge, n: number, unit: Unit): DateChange {
  const f = (iso: string) => toIso(unit === 'cal' ? toDay(iso) + n : addBiz(toDay(iso), n))
  if (edge === 'move' || !i.start || !i.due) {
    // 片方しか日付がない課題は、端をつかんでも移動として扱う
    return { key: i.key, start: i.start && f(i.start), due: i.due && f(i.due) }
  }
  const s = toDay(i.start), e = toDay(i.due)
  if (edge === 'start') return { key: i.key, start: toIso(Math.min(toDay(f(i.start)), e)), due: i.due }
  return { key: i.key, start: i.start, due: toIso(Math.max(toDay(f(i.due)), s)) }
}

/** ドラッグ（またはキー操作）1回分の変更。日付が変わらない課題は含めない */
export function planShift(issues: Issue[], keys: string[], edge: Edge, n: number, unit: Unit, alone: boolean): ShiftItem[] {
  if (n === 0) return []
  const byKey = new Map(issues.map(i => [i.key, i]))
  const out: ShiftItem[] = []
  for (const t of collectTargets(issues, keys, edge, alone)) {
    const i = byKey.get(t.key)
    if (!i || (!i.start && !i.due)) continue
    const c = shifted(i, t.kind === 'main' ? edge : 'move', n, unit)
    if (c.start !== i.start || c.due !== i.due) out.push({ ...c, kind: t.kind })
  }
  return out
}

/** 動かす量の表示（+3営業日／-2日／±0） */
export function fmtAmount(n: number, unit: Unit): string {
  const u = unit === 'cal' ? '日' : '営業日'
  return n > 0 ? `+${n}${u}` : n < 0 ? `${n}${u}` : '±0'
}

/** 件数の表示（3件 ＋ 子2件 ＋ 後続1件）。1件だけなら空 */
export function fmtCount(items: { kind: Kind }[]): string {
  const c = (k: Kind) => items.filter(i => i.kind === k).length
  if (items.length <= 1) return ''
  return [`${c('main')}件`, c('child') && `子${c('child')}件`, c('succ') && `後続${c('succ')}件`].filter(Boolean).join(' ＋ ')
}

/** 変更後のトーストの文 */
export function doneMessage(items: ShiftItem[], edge: Edge, n: number, unit: Unit): string {
  const first = items[0]
  const who = items.length > 1 ? `${first.key} ほか${items.length - 1}件` : first.key
  if (edge === 'move') return `${who}を ${fmtAmount(n, unit)} 動かしました`
  const label = edge === 'start' ? '開始' : '期限'
  const day = edge === 'start' ? first.start : first.due
  if (items.length === 1 && day) return `${who} の${label}を ${fmtMD(toDay(day))} にしました`
  // 後続も一緒に動いたときは期限だけの話ではないので「動かしました」
  if (items.some(i => i.kind !== 'main')) return `${who}を ${fmtAmount(n, unit)} 動かしました`
  return `${who}の${label}を ${fmtAmount(n, unit)} ずらしました`
}
