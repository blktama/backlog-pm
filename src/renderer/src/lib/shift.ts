// 日程の変更（バーのドラッグ・←→キー）：一緒に動かす課題の集め方と、新しい日付の計算
import { type Day, toDay, toIso, addBiz, bizDiff, fmtMD, nextBizOrSame } from './date.ts'
import type { Issue } from './types.ts'

/** move＝期間を保って移動、start＝開始日だけ、end＝期限日だけ */
export type Edge = 'move' | 'start' | 'end'
/** biz＝営業日単位（既定）、cal＝暦日単位（Shift） */
export type Unit = 'biz' | 'cal'
/** main＝つかんだ課題（と選択中の課題）、child＝その子、succ＝後続 */
export type Kind = 'main' | 'child' | 'succ'
/** 先行→後続の連動：all＝すべて同量連動、push＝余裕を保ち衝突する後続だけ玉突き押し出し */
export type Cascade = 'all' | 'push'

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
export function planShift(issues: Issue[], keys: string[], edge: Edge, n: number, unit: Unit, alone: boolean, cascade: Cascade = 'all'): ShiftItem[] {
  if (n === 0) return []
  const byKey = new Map(issues.map(i => [i.key, i]))
  if (cascade !== 'push' || alone || edge === 'start') {
    const out: ShiftItem[] = []
    for (const t of collectTargets(issues, keys, edge, alone)) {
      const i = byKey.get(t.key)
      if (!i || (!i.start && !i.due)) continue
      const c = shifted(i, t.kind === 'main' ? edge : 'move', n, unit)
      if (c.start !== i.start || c.due !== i.due) out.push({ ...c, kind: t.kind })
    }
    return out
  }
  // 衝突のみ押し出しモード：まず選択課題（と移動時は子）を動かし、ぶつかる後続だけ後ろへ玉突きで押し出す
  const kidsMap = new Map<string, string[]>()
  const nextMap = new Map<string, string[]>()
  for (const i of issues) {
    if (i.parentKey) kidsMap.set(i.parentKey, [...(kidsMap.get(i.parentKey) ?? []), i.key])
    for (const p of i.predecessors) nextMap.set(p, [...(nextMap.get(p) ?? []), i.key])
  }
  const baseKinds = new Map<string, Kind>(keys.map(key => [key, 'main']))
  if (edge === 'move') {
    for (const k of keys) {
      for (const c of (kidsMap.get(k) ?? []).sort()) if (!baseKinds.has(c)) baseKinds.set(c, 'child')
    }
  }
  const base: ShiftItem[] = []
  const queue: string[] = []
  const endOf = (i: Pick<DateChange, 'start' | 'due'>) => i.due ?? i.start
  const baseChanges = new Map<string, ShiftItem>()
  for (const [key, kind] of baseKinds) {
    const i = byKey.get(key)
    if (!i || (!i.start && !i.due)) continue
    const c = { ...shifted(i, kind === 'main' ? edge : 'move', n, unit), kind }
    if (c.start === i.start && c.due === i.due) continue
    base.push(c)
    baseChanges.set(key, c)
    if (endOf(c)! > endOf(i)!) queue.push(key)
  }
  if (!queue.length) return base

  // 押し出し元からたどれる課題を集め、先行課題と親の移動量がそろってから各課題を動かす
  const incoming = new Map(queue.map(key => [key, 0]))
  const outgoing = new Map<string, { key: string; kind: 'succ' | 'child' }[]>()
  for (let pos = 0; pos < queue.length; pos++) {
    const key = queue[pos]
    const targets: { key: string; kind: 'succ' | 'child' }[] = []
    const add = (target: string, kind: 'succ' | 'child') => {
      const i = byKey.get(target)
      if (!i || !endOf(i)) return
      if (baseKinds.has(target) && !(endOf(baseChanges.get(target) ?? i)! > endOf(i)!)) return
      if (!incoming.has(target)) queue.push(target)
      incoming.set(target, (incoming.get(target) ?? 0) + 1)
      targets.push({ key: target, kind })
    }
    for (const s of nextMap.get(key) ?? []) add(s, 'succ')
    if (!baseKinds.has(key)) for (const c of kidsMap.get(key) ?? []) add(c, 'child')
    outgoing.set(key, targets)
  }

  const ready = queue.filter(key => incoming.get(key) === 0)
  const moves = new Map<string, { amount: number; kind: 'succ' | 'child' }>()
  const pushed: ShiftItem[] = []
  for (let pos = 0; pos < ready.length; pos++) {
    const key = ready[pos]
    const i = byKey.get(key)!
    const move = moves.get(key)
    const changed = move ? { ...shifted(i, 'move', move.amount, unit), kind: move.kind } : baseChanges.get(key)
    if (move && changed) pushed.push(changed)
    const end = endOf(changed ?? i)!
    for (const t of outgoing.get(key)!) {
      const count = incoming.get(t.key)! - 1
      incoming.set(t.key, count)
      if (count === 0) ready.push(t.key)
      if (baseKinds.has(t.key) || end <= endOf(i)!) continue
      const target = byKey.get(t.key)!
      const minStart = unit === 'cal' ? toDay(end) + 1 : nextBizOrSame(toDay(end) + 1)
      const start = toDay((target.start ?? target.due)!)
      const delta = t.kind === 'child' ? move!.amount : amount(start, minStart - start, unit)
      const current = moves.get(t.key)
      if (delta > 0 && (!current || delta > current.amount || (delta === current.amount && t.kind === 'succ'))) {
        moves.set(t.key, { amount: delta, kind: t.kind })
      }
    }
  }
  // 循環があれば連動分を捨て、利用者が直接指定した移動とその子の移動だけを返す
  return ready.length === queue.length ? [...base, ...pushed.sort((a, b) => a.key.localeCompare(b.key))] : base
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
