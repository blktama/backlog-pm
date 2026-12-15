// 親課題の日付は子から計算する（親自身の予定・実績は使わない）。
// 予定＝子の一番早い開始日〜一番遅い期限日。実績開始＝子の一番早い実績開始日、実績終了＝子が全部終わっていれば一番遅い実績終了日
import type { Issue } from './types.ts'

const min = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null
const max = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null

/** 子を持つ課題のキー → 子 */
export function childrenOf<T extends Pick<Issue, 'key' | 'parentKey'>>(issues: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const i of issues) if (i.parentKey) m.set(i.parentKey, [...(m.get(i.parentKey) ?? []), i])
  return m
}

/** 子の日付から親の日付を出す */
export function rollupDates(kids: Pick<Issue, 'start' | 'due' | 'actualStart' | 'actualEnd'>[]): Pick<Issue, 'start' | 'due' | 'actualStart' | 'actualEnd'> {
  return {
    start: min(kids.map(k => k.start ?? k.due)),
    due: max(kids.map(k => k.due ?? k.start)),
    actualStart: min(kids.map(k => k.actualStart)),
    actualEnd: kids.length && kids.every(k => k.actualEnd) ? max(kids.map(k => k.actualEnd)) : null
  }
}

/**
 * 表示用：子を持つ親の日付を子から計算したものに置き換える（ほかの課題はそのまま、同じオブジェクト）。
 * 子は渡した課題の中から探すので、条件で絞る前のプロジェクトの課題を渡す
 */
export function rollupParents<T extends Issue>(issues: T[]): T[] {
  const kids = childrenOf(issues)
  if (!kids.size) return issues
  return issues.map(i => {
    const k = kids.get(i.key)
    if (!k) return i
    const out = { ...i, ...rollupDates(k) }
    KIDS.set(out, k.length)
    return out
  })
}

// 子から計算した親（表示用に作ったもの）と、その子の数
const KIDS = new WeakMap<object, number>()
/** 子から日付を計算した親なら子の数（そうでなければ undefined） */
export const kidsOf = (i: object): number | undefined => KIDS.get(i)
