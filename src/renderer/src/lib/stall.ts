// 滞留：期限日を過ぎて、処理済み・完了になっていない課題（左メニューでプロジェクト名を赤くする）
import { type Day, bizDiff, toDay } from './date.ts'
import type { Issue } from './types.ts'
import { isDone } from './bars.ts'

/** 期限日の翌日から今日までの営業日がこの数以上なら滞留 */
export const STALL_DAYS = 3

export function isStalled(i: Pick<Issue, 'status' | 'due'>, today: Day): boolean {
  return !!i.due && !isDone(i) && bizDiff(toDay(i.due), today) >= STALL_DAYS
}

/** プロジェクトキーごとの滞留の件数（無いプロジェクトは入れない） */
export function stalledByProject(issues: Pick<Issue, 'status' | 'due' | 'projectKey'>[], today: Day): Record<string, number> {
  const out: Record<string, number> = {}
  for (const i of issues) if (isStalled(i, today)) out[i.projectKey] = (out[i.projectKey] ?? 0) + 1
  return out
}
