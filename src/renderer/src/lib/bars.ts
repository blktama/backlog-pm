// バーの期間の計算：予定・実績・見込み（日付はすべて両端を含む）
import { type Day, toDay, bizDiff, addBiz, nextBizOrSame } from './date.ts'
import type { Issue } from './types.ts'

export interface Span { start: Day; end: Day }

/** 予定：開始日〜期限日。片方だけなら1日分 */
export function planSpan(i: Issue): Span | null {
  const s = i.start ? toDay(i.start) : null, e = i.due ? toDay(i.due) : null
  if (s !== null && e !== null) return { start: Math.min(s, e), end: Math.max(s, e) }
  const d = s ?? e
  return d === null ? null : { start: d, end: d }
}

export interface Actual extends Span {
  /** 実績終了日がない（進行中） */
  running: boolean
  /** 終了（進行中なら今日）が期限日を過ぎている */
  late: boolean
}

/** 実績：実績開始日〜実績終了日（進行中は今日まで） */
export function actualSpan(i: Issue, today: Day): Actual | null {
  if (!i.actualStart) return null
  const s = toDay(i.actualStart)
  const running = !i.actualEnd
  const e = running ? Math.max(today, s) : Math.max(toDay(i.actualEnd!), s)
  const late = !!i.due && e > toDay(i.due)
  return { start: s, end: e, running, late }
}

/** 期間の営業日数（両端を含む。最低1） */
export function bizDays(s: Day, e: Day): number {
  return Math.max(1, bizDiff(s - 1, e))
}

export interface Forecast {
  /** 見込みの終了日 */
  end: Day
  /** 点線を描く範囲（実績バーの続き。描くものがなければnull） */
  draw: Span | null
}

/**
 * 見込み：終わりそうな日。課題ごとに計算し、先行課題からの波及はしない
 * - 見込み終了 ＝ 実績開始（未着手で予定開始を過ぎていれば今日／次の営業日）＋ 予定の営業日数
 * - 見込み終了を過ぎても未完了なら今日まで延ばす
 * - 完了済み・予定開始前で未着手・予定日がない課題には出さない
 */
export function forecast(i: Issue, today: Day): Forecast | null {
  if (i.actualEnd || i.status === '完了' || !i.start || !i.due) return null
  const ps = toDay(i.start), pe = toDay(i.due)
  const started = !!i.actualStart
  if (!started && today <= ps) return null
  const from = nextBizOrSame(started ? toDay(i.actualStart!) : today)
  const end = Math.max(addBiz(from, bizDays(ps, pe) - 1), today)
  const drawFrom = started ? today + 1 : nextBizOrSame(today)
  return { end, draw: drawFrom <= end ? { start: drawFrom, end } : null }
}

/** 予定終了から見た差（営業日。正＝遅れ） */
export const slip = (pe: Day, e: Day): number => bizDiff(pe, e)
