// AI相談の右の欄：プロジェクトのガントと人の画面で共通（開閉・⌘J・課題キーのリンク・提案の反映）
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { AiPanel } from '../components/AiPanel.tsx'
import { useAi, useAiPrefs } from '../store/ai.ts'
import { conflicts, proposalEdits, type Proposal, type World } from '../lib/ai/tools.ts'
import { latestIssues, saveSettled } from '../store/data.ts'
import { modKey } from '../store/mode.ts'
import type { Row } from '../lib/tree.ts'
import type { useIssueEdit } from './useIssueEdit.tsx'

type Ed = ReturnType<typeof useIssueEdit>

export function useAiSide(o: {
  /** 会話を分ける単位（プロジェクトのキー、人の画面は「@名前」） */
  threadKey: string
  /** AIの道具が見るもの（呼ばれたときの今の値で作る） */
  world: () => World
  ed: Ed
  rows: Row[]
  selected: ReadonlySet<string>
  setSelected: (s: ReadonlySet<string>) => void
  scroller: RefObject<HTMLDivElement | null>
  tableW: number
}) {
  const open = useAiPrefs(s => s.open)
  const width = useAiPrefs(s => s.width)
  const [reveal, setReveal] = useState<{ key: string; n: number } | null>(null)

  // Ctrl+J（MacはCommand+J）で開け閉め
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!modKey(e) || e.altKey || e.repeat || e.shiftKey || e.code !== 'KeyJ') return
      e.preventDefault()
      const ap = useAiPrefs.getState()
      ap.setOpen(!ap.open)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  /** 課題キーのリンク：その課題を選び、ガントで見える位置へ（条件で隠れていれば知らせる） */
  const revealIssue = (key: string) => {
    if (!o.rows.some(r => r.kind === 'issue' && r.issue.key === key)) {
      o.ed.setToast({ id: Date.now(), text: `${key} は今の条件・たたみ方では表示されていません` })
      return
    }
    o.setSelected(new Set([key]))
    setReveal(r => ({ key, n: (r?.n ?? 0) + 1 }))
  }
  const onReveal = (top: number, left: number | null) => {
    const el = o.scroller.current
    if (!el) return
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - 120) el.scrollTop = Math.max(0, top - el.clientHeight / 3)
    if (left != null && (left < el.scrollLeft || left > el.scrollLeft + el.clientWidth - o.tableW - 80)) el.scrollLeft = Math.max(0, left - 60)
  }

  const worldRef = useRef(o.world)
  worldRef.current = o.world
  const world = useCallback(() => worldRef.current(), [])

  /** 提案を反映する：変えてよいか → Backlogの最新の値と提案の「変更前」が同じか → 書き込み → 保存の結果 */
  const apply = async (pr: Proposal): Promise<string> => {
    const { ed, threadKey } = o
    const mark = (state: Proposal['state'], note?: string) => {
      const a = useAi.getState(), t = a.thread(threadKey)
      a.put({ ...t, proposals: { ...t.proposals, [pr.id]: { ...t.proposals[pr.id], state, note } } })
    }
    const keys = [...new Set(pr.rows.map(r => r.key))]
    const locked = keys.flatMap(k => { const why = ed.lockOf(k); return why ? [`${k}：${why}`] : [] })
    if (locked.length) {
      mark('failed', locked.join('\n'))
      return `反映していません。${locked.join('／')}`
    }
    const latest = await latestIssues(keys)
    const diff = conflicts(pr, latest)
    if (diff.length) {
      mark('stale', `Backlogで変わっていたため反映していません：${diff.join('／')}`)
      return `反映していません。提案のあとにBacklogの値が変わっていました（上書きしていません）：${diff.join('／')}。最新の値で提案し直してください`
    }
    if (!ed.editIssues(proposalEdits(pr), `${pr.id} を反映しました（${keys.join('、')}）`)) {
      mark('failed', '変えられない課題が含まれていたため、反映していない課題があります')
      return '変えられない課題が含まれていたため、反映していない課題があります。画面で確かめてください'
    }
    mark('applied')
    const failed = await saveSettled(keys)
    if (failed == null) return `${keys.join('、')} の反映を始めました（保存の完了はまだ確かめられていません）`
    if (failed.length) {
      const msg = failed.map(f => `${f.key}：${f.error.message}`).join('／')
      mark('failed', `保存できませんでした：${msg}`)
      return `保存できなかった課題があります：${msg}`
    }
    return `反映しました：${pr.rows.map(r => `${r.key} の${r.field === 'assignee' ? '担当者' : r.field === 'start' ? '開始日' : '期限日'}を「${r.after ?? '空'}」に`).join('、')}`
  }

  return {
    open, width, reveal, onReveal, revealIssue,
    toggle: () => useAiPrefs.getState().setOpen(!open),
    panel: open ? (
      <AiPanel projectKey={o.threadKey} world={world} selected={[...o.selected]} onIssue={revealIssue} apply={apply} onClose={() => useAiPrefs.getState().setOpen(false)} />
    ) : null
  }
}
