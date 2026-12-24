// 滞留：期限日を過ぎて、処理済み・完了になっていない課題（左メニューでプロジェクト名を赤くする）
import { type Day, bizDiff, toDay } from './date.ts'
import type { Issue } from './types.ts'
import { isDone } from './bars.ts'

/** 期限日の翌日から今日までの営業日がこの数以上なら滞留（既定値） */
export const STALL_DAYS = 3
export const clampStallDays = (n: number): number => (Number.isFinite(n) ? Math.min(30, Math.max(1, Math.round(n))) : STALL_DAYS)

export function isStalled(i: Pick<Issue, 'status' | 'due'>, today: Day, days = STALL_DAYS): boolean {
  return !!i.due && !isDone(i) && bizDiff(toDay(i.due), today) >= clampStallDays(days)
}

/** プロジェクトキーごとの滞留の件数（無いプロジェクトは入れない。子を持つ親課題は子で数えるので除く） */
export function stalledByProject(
  issues: (Pick<Issue, 'status' | 'due' | 'projectKey'> & Partial<Pick<Issue, 'key' | 'parentKey'>>)[],
  today: Day,
  days = STALL_DAYS
): Record<string, number> {
  const parents = new Set<string>()
  for (const i of issues) if (i.parentKey) parents.add(i.parentKey)
  const out: Record<string, number> = {}
  for (const i of issues) {
    if (i.key && parents.has(i.key)) continue
    if (isStalled(i, today, days)) out[i.projectKey] = (out[i.projectKey] ?? 0) + 1
  }
  return out
}
