// 先行課題の候補：同じプロジェクトの課題のうち、自分と、先行にすると循環になる課題（自分の後続。たどった先も）を除く
import type { Issue } from './types.ts'

/** self の後続（self を先行に持つ課題と、その後続をたどったもの全部） */
export function successorsOf(self: string, issues: Pick<Issue, 'key' | 'predecessors'>[]): Set<string> {
  const out = new Set<string>()
  const todo = [self]
  for (let k = todo.pop(); k !== undefined; k = todo.pop()) {
    for (const i of issues) if (i.predecessors?.includes(k) && !out.has(i.key) && i.key !== self) { out.add(i.key); todo.push(i.key) }
  }
  return out
}

/** 先行課題に選べる課題（自分・後続を除く） */
export function predCandidates<T extends Pick<Issue, 'key' | 'predecessors'>>(self: string, issues: T[]): T[] {
  const succ = successorsOf(self, issues)
  return issues.filter(i => i.key !== self && !succ.has(i.key))
}
