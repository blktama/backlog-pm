// バーの期間の計算：予定・実績・見込み（日付はすべて両端を含む）
import { type Day, toDay, bizDiff, addBiz, nextBizOrSame } from './date.ts'
import type { Issue } from './types.ts'

export interface Span { start: Day; end: Day }

/** 済んだ課題（処理済み・完了）。処理済みも完了と同じく終わったものとして描く */
export const isDone = (i: Pick<Issue, 'status'>): boolean => i.status === '完了' || i.status === '処理済み'

/** 予定：開始日〜期限日。片方だけなら1日分 */
export function planSpan(i: Issue): Span | null {
  const s = i.start ? toDay(i.start) : null, e = i.due ? toDay(i.due) : null
  if (s !== null && e !== null) return { start: Math.min(s, e), end: Math.max(s, e) }
  const d = s ?? e
  return d === null ? null : { start: d, end: d }
}

export interface Actual extends Span {
  /** 実績終了日がなく、まだ済んでいない（進行中。今日まで延ばす） */
  running: boolean
  /** 実績終了日が入っている（済んでいても入っていなければ false） */
  ended: boolean
  /** 終了（進行中なら今日）が期限日を過ぎている */
  late: boolean
}

/**
 * 実績：実績開始日〜実績終了日（進行中は今日まで）。
 * 済んだ課題（処理済み・完了）で実績終了日がなければ、今日まで延ばさず予定の終わり（今日より先なら今日）まで描き、遅れの色にはしない
 */
export function actualSpan(i: Issue, today: Day): Actual | null {
  if (!i.actualStart) return null
  const s = toDay(i.actualStart)
  const ended = !!i.actualEnd
  const running = !ended && !isDone(i)
  const e = ended ? Math.max(toDay(i.actualEnd!), s)
    : running ? Math.max(today, s)
    : Math.max(s, Math.min(today, i.due ? toDay(i.due) : s))
  const late = (ended || running) && !!i.due && e > toDay(i.due)
  return { start: s, end: e, running, ended, late }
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
 * - 済んだ課題（処理済み・完了）・予定開始前で未着手・予定日がない課題には出さない
 */
export function forecast(i: Issue, today: Day): Forecast | null {
  if (i.actualEnd || isDone(i) || !i.start || !i.due) return null
  const ps = toDay(i.start), pe = toDay(i.due)
  // 処理中なのに実績開始日が空（Backlogの画面で状態だけ変えたなど）は、予定どおり始めたものとして数える
  // （今日から始めたとみなすと、処理中なのに見込みが大きく延びてしまうため）
  const started = !!i.actualStart || i.status === '処理中'
  if (!started && today <= ps) return null
  const from = nextBizOrSame(i.actualStart ? toDay(i.actualStart) : started ? ps : today)
  const end = Math.max(addBiz(from, bizDays(ps, pe) - 1), today)
  const drawFrom = started ? today + 1 : nextBizOrSame(today)
  return { end, draw: drawFrom <= end ? { start: drawFrom, end } : null }
}

/** 予定終了から見た差（営業日。正＝遅れ） */
export const slip = (pe: Day, e: Day): number => bizDiff(pe, e)
