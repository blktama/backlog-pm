// AI相談の右の欄：ガント・人の画面・メンバー画面・大線表で共通（開閉・⌘J・課題キーのリンク・提案の反映）
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { AiPanel, dateInversions } from '../components/AiPanel.tsx'
import { useAi, useAiPrefs } from '../store/ai.ts'
import { conflicts, FIELD_LABEL, proposalEdits, type Proposal, type World } from '../lib/ai/tools.ts'
import { ensureExternal, fillActuals, latestIssues, saveSettled, useData } from '../store/data.ts'
import { before, type Edit } from '../lib/edit.ts'
import { modKey } from '../store/mode.ts'
import type { Row } from '../lib/tree.ts'
import type { useIssueEdit } from './useIssueEdit.tsx'

type Ed = ReturnType<typeof useIssueEdit>

export function useAiSide(o: {
  /** 会話を分ける単位（プロジェクトのキー、人の画面は「@名前」、メンバー画面は「@members」、全PJ大線表は「@planAll」） */
  threadKey: string
  /** AIの道具が見るもの（呼ばれたときの今の値で作る） */
  world: () => World
  /** 編集機能（ガント・人の画面で渡す。メンバー画面・大線表では省略可） */
  ed?: Ed
  rows?: Row[]
  selected?: ReadonlySet<string>
  setSelected?: (s: ReadonlySet<string>) => void
  scroller?: RefObject<HTMLDivElement | null>
  tableW?: number
  /** 課題キーを押したときの独自遷移（大線表など） */
  onIssue?: (key: string) => void
}) {
  const open = useAiPrefs(s => s.open)
  const width = useAiPrefs(s => s.width)
  const [reveal, setReveal] = useState<{ key: string; n: number } | null>(null)

  const worldRef = useRef(o.world)
  worldRef.current = o.world
  const world = useCallback(() => worldRef.current(), [])

  // AIパネルを開いたとき、対象メンバーの登録外プロジェクトの負荷が未読込なら自動取得しておく（0h過小評価を防ぐ）。
  // 開いた時点で読み込み中のこともあるので、読み込めたとき・メンバーが変わったときにも確かめる
  const ready = useData(s => s.ready)
  useData(s => s.meta)
  const memberSig = open ? [...o.world().members].sort().join('\n') : ''
  useEffect(() => {
    if (open && ready && memberSig) ensureExternal(memberSig.split('\n'))
  }, [open, ready, memberSig, o.threadKey])

  // 編集機能のない画面（メンバー・大線表）で反映したときの「取り消し」のトースト
  const [toast, setToast] = useState<{ id: number; text: string; undo?: Edit[] } | null>(null)
  const saving = useData(s => !!s.save?.running)
  useEffect(() => {
    // 保存中は数えない（保存が終わってから取り消しを押せるように）
    if (!toast || saving) return
    const t = setTimeout(() => setToast(null), toast.undo ? 8000 : 3000)
    return () => clearTimeout(t)
  }, [toast, saving])
  const undo = () => {
    if (!toast?.undo) return
    useData.getState().writeEdits(toast.undo)
    setToast({ id: Date.now(), text: '元に戻しました' })
  }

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
    if (o.onIssue) { o.onIssue(key); return }
    if (!o.rows || !o.setSelected) return
    if (!o.rows.some(r => r.kind === 'issue' && r.issue.key === key)) {
      o.ed?.setToast({ id: Date.now(), text: `${key} は今の条件・たたみ方では表示されていません` })
      return
    }
    o.setSelected(new Set([key]))
    setReveal(r => ({ key, n: (r?.n ?? 0) + 1 }))
  }
  const onReveal = (top: number, left: number | null) => {
    const el = o.scroller?.current
    if (!el) return
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - 120) el.scrollTop = Math.max(0, top - el.clientHeight / 3)
    if (left != null && (left < el.scrollLeft || left > el.scrollLeft + el.clientWidth - (o.tableW ?? 0) - 80)) el.scrollLeft = Math.max(0, left - 60)
  }

  /** 提案を反映する：変えてよいか → Backlogの最新の値と提案の「変更前」が同じか → 書き込み → 保存の結果 */
  const apply = async (pr: Proposal): Promise<string> => {
    const { ed, threadKey } = o
    const w = worldRef.current()
    const mark = (state: Proposal['state'], note?: string) => {
      const a = useAi.getState(), t = a.thread(threadKey)
      a.put({ ...t, proposals: { ...t.proposals, [pr.id]: { ...t.proposals[pr.id], state, note } } })
    }
    const keys = [...new Set(pr.rows.map(r => r.key))]
    const locked = keys.flatMap(k => { const why = ed ? ed.lockOf(k) : w.lockOf(k); return why ? [`${k}：${why}`] : [] })
    if (locked.length) {
      mark('failed', locked.join('\n'))
      return `反映していません。${locked.join('／')}`
    }
    const latest = await latestIssues(keys)
    const diff = conflicts(pr, latest, w.milestones)
    if (diff.length) {
      mark('stale', `Backlogで変わっていたため反映していません：${diff.join('／')}`)
      return `反映していません。提案のあとにBacklogの値が変わっていました（上書きしていません）：${diff.join('／')}。最新の値で提案し直してください`
    }
    const inverted = dateInversions(pr.rows, k => latest.get(k))
    if (inverted.length) {
      mark('stale', `日付が前後するため反映していません：${inverted.join('／')}`)
      return `反映していません。${inverted.join('／')}。開始日と期限日を合わせて提案し直してください`
    }
    const edits = proposalEdits(pr, w.milestones)
    if (ed) {
      if (!ed.editIssues(edits, `${pr.id} を反映しました（${keys.join('、')}）`)) {
        mark('failed', '変えられない課題が含まれていたため、反映していない課題があります')
        return '変えられない課題が含まれていたため、反映していない課題があります。画面で確かめてください'
      }
    } else {
      // ガント・人の画面の編集と同じく、状態を変えて実績日が空なら今日を入れ、取り消せるようにする
      const st = useData.getState()
      const cur = new Map([...st.issues, ...st.ext.issues].map(i => [i.key, i]))
      const list = fillActuals(edits.filter(e => cur.has(e.key)))
      if (list.length) {
        const back = list.map(e => before(cur.get(e.key)!, e))
        st.writeEdits(list)
        setToast({ id: Date.now(), text: `${pr.id} を反映しました（${keys.join('、')}）`, undo: back })
      }
      if (list.length < edits.length) {
        mark('failed', '見つからない課題が含まれていたため、反映していない課題があります')
        return '見つからない課題が含まれていたため、反映していない課題があります。画面で確かめてください'
      }
    }
    const failed = await saveSettled(keys)
    if (failed == null) {
      mark('applied', '保存の完了確認がタイムアウトしました（Backlog上で反映を確認してください）')
      return `${keys.join('、')} の反映を始めました（保存の完了はまだ確かめられていません）`
    }
    if (failed.length) {
      setToast(null)
      const msg = failed.map(f => `${f.key}：${f.error.message}`).join('／')
      mark('failed', `保存できませんでした：${msg}`)
      return `保存できなかった課題があります：${msg}`
    }
    mark('applied')
    return `反映しました：${pr.rows.map(r => `${r.key} の${FIELD_LABEL[r.field]}を「${r.after ?? '空'}」に`).join('、')}`
  }

  return {
    open, width, reveal, onReveal, revealIssue,
    toggle: () => useAiPrefs.getState().setOpen(!open),
    panel: (
      <>
        {open && <AiPanel projectKey={o.threadKey} world={world} selected={[...(o.selected ?? [])]} onIssue={revealIssue} apply={apply} onClose={() => useAiPrefs.getState().setOpen(false)} />}
        {toast && (
          <div key={toast.id} className="toast" role="status">
            <span className="okc"><i className="ti ti-check" /></span>
            {toast.text}
            {toast.undo && <button type="button" onClick={undo}>取り消し</button>}
          </div>
        )}
      </>
    )
  }
}
