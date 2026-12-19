// スケジュールの気づき：マイルストーンと課題の予定・担当の食い違い（判定や一覧は作らず、画面で色・札として見せる元）
import { toDay, type Day } from './date.ts'
import { isDone, planSpan } from './bars.ts'
import type { Issue, Milestone } from './types.ts'

export interface Gaps {
  /** 予定の期限がマイルストーンの期日を越えている課題 → そのマイルストーンの期日（越えた部分を色で見せる） */
  over: Map<string, Day>
  /** 期日が近いマイルストーン（期日を過ぎたものも含む）の課題で、開始日も期限日もない */
  noPlan: Map<string, Day>
  /** 期日が近いマイルストーンの課題で、担当者がいない */
  noAssignee: Set<string>
  /** マイルストーンごとの件数（近いマイルストーンだけ） */
  byMs: Map<number, { noPlan: number; noAssignee: number }>
}

/** 「近い」の既定（週）。設定で変えられる */
export const NEAR_WEEKS = 4
/** 週の値を1〜52に収める（設定の読み込みで変な値が来ても） */
export const clampWeeks = (w: unknown): number => (typeof w === 'number' && Number.isFinite(w) ? Math.min(52, Math.max(1, Math.round(w))) : NEAR_WEEKS)

/**
 * 期日越えは距離に関係なく（日付がはっきり入っている以上、矛盾なので）。
 * 予定なし・担当なしは、期日が今日から weeks 週以内（過ぎたものも含む）のマイルストーンだけ
 * （先のマイルストーンは課題だけ起こして予定・担当を未定にしておくのがふつうなので、知らせない）。
 * 済んだ課題（処理済み・完了）と、子を持つ親課題（子で見る）は数えない。
 * 課題にマイルストーンがなければ親のマイルストーンを使う（ガントで親の下に出るのと同じ）。
 * issues は条件で絞る前の全課題を渡す（親子の判定が崩れないように）。shown を渡すと、マイルストーンごとの件数はその課題だけで数える
 */
export function scheduleGaps(issues: Issue[], milestones: Milestone[], today: Day, weeks = NEAR_WEEKS, shown?: ReadonlySet<string>): Gaps {
  const due = new Map(milestones.flatMap(m => (m.due ? [[m.id, toDay(m.due)] as const] : [])))
  const byKey = new Map(issues.map(i => [i.key, i]))
  const parents = new Set(issues.flatMap(i => (i.parentKey ? [i.parentKey] : [])))
  const limit = today + weeks * 7
  const g: Gaps = { over: new Map(), noPlan: new Map(), noAssignee: new Set(), byMs: new Map() }
  for (const i of issues) {
    if (isDone(i) || parents.has(i.key)) continue
    const msId = i.milestoneId ?? (i.parentKey ? byKey.get(i.parentKey)?.milestoneId ?? null : null)
    const d = msId != null ? due.get(msId) : undefined
    if (d === undefined) continue
    const ps = planSpan(i)
    if (ps && ps.end > d) g.over.set(i.key, d)
    if (d > limit) continue
    const c = g.byMs.get(msId!) ?? { noPlan: 0, noAssignee: 0 }
    const n = !shown || shown.has(i.key) ? 1 : 0
    if (!i.start && !i.due) { g.noPlan.set(i.key, d); c.noPlan += n }
    if (!i.assignee) { g.noAssignee.add(i.key); c.noAssignee += n }
    if (c.noPlan || c.noAssignee) g.byMs.set(msId!, c)
  }
  return g
}
