// マイルストーンの編集（ガント・人の画面で共通）：編集画面（名前・日付・説明・完了・削除）と、◆のドラッグで期日を動かす
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MilestoneDialog } from '../components/Edit.tsx'
import { changeMilestone, useData, type MilestoneChange } from '../store/data.ts'
import { errorText } from '../lib/backlog.ts'
import { fmtMD, toDay, toIso, type Day } from '../lib/date.ts'
import type { Milestone } from '../lib/types.ts'
import type { Toast } from './useIssueEdit.tsx'

/** ストアにある今のマイルストーン（再取得などで変わっていても、今の値で書く） */
function current(m: Milestone): Milestone | null {
  const st = useData.getState()
  return [...st.milestones, ...(st.ext.milestones ?? [])].find(x => x.id === m.id && x.projectKey === m.projectKey) ?? null
}
const asForm = (m: Milestone) => ({ name: m.name, start: m.start ?? '', due: m.due ?? '', description: m.description ?? '' })

export function useMilestoneEdit(o: {
  setToast: (t: Toast | null) => void
  /** 1日の幅（px） */
  ppd: number
  projectName: (projectKey: string) => string
  /** 変えられないときの理由（読み込み中など）。変えられるなら null */
  lockOf?: (projectKey: string) => string | null
}) {
  const [editing, setEditing] = useState<Milestone | null>(null)
  const [msDrag, setMsDrag] = useState<{ projectKey: string; id: number; day: Day } | null>(null)
  const oRef = useRef(o)
  oRef.current = o
  /** 保存中（終わるまで次の◆のドラッグ・取り消しを受けない。古い値で書いたり順序が入れ替わったりしないように） */
  const saving = useRef(false)
  /** ドラッグ中の後始末（画面を離れたら、保存せずにやめる） */
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])

  const denied = (m: Milestone) => {
    const why = oRef.current.lockOf?.(m.projectKey)
    if (why) oRef.current.setToast({ id: Date.now(), err: true, text: why })
    return !!why
  }
  const onEditMs = (m: Milestone) => {
    if (!denied(m)) setEditing(m)
  }

  /** 期日を変えて、トーストの「取り消し」で前の期日に戻す */
  const moveDue = async (m: Milestone, day: Day) => {
    const was = current(m) ?? m
    const due = toIso(day)
    if (was.start && was.start > due) {
      oRef.current.setToast({ id: Date.now(), err: true, text: `期日を開始日（${fmtMD(toDay(was.start))}）より前にはできません。編集画面で開始日も直してください` })
      return
    }
    saving.current = true
    const r = await changeMilestone(was, { kind: 'due', due }).finally(() => { saving.current = false })
    if (!r.ok) {
      oRef.current.setToast({ id: Date.now(), err: true, text: `「${was.name}」の期日を変えられませんでした：${errorText(r.error)}` })
      return
    }
    oRef.current.setToast({
      id: Date.now(),
      text: `「${was.name}」の期日を ${was.due ? fmtMD(toDay(was.due)) : '未設定'} → ${fmtMD(day)} にしました`,
      undoFn: () => {
        const now = current(was)
        if (!now || saving.current) return
        saving.current = true
        // 押したらすぐ取り消しボタンを消す（二度押しで二重に送らないように）
        oRef.current.setToast({ id: Date.now(), text: '元に戻しています…' })
        void changeMilestone(now, { kind: 'due', due: was.due ?? '' }).then(u => {
          saving.current = false
          oRef.current.setToast(u.ok ? { id: Date.now(), text: '元に戻しました' } : { id: Date.now(), err: true, text: `元に戻せませんでした：${errorText(u.error)}` })
        })
      }
    })
  }

  /** ◆を左右にドラッグ（1日単位）。動かさずに離したら何もしない。Esc・フォーカス外れで中止 */
  const onMsDown = (e: React.PointerEvent, m: Milestone) => {
    if (e.button !== 0 || !m.due) return
    e.preventDefault()
    e.stopPropagation()
    if (denied(m)) return
    if (saving.current) {
      oRef.current.setToast({ id: Date.now(), text: '前の変更を保存しています。終わってから動かしてください' })
      return
    }
    const x0 = e.clientX, d0 = toDay(m.due)
    let day = d0
    const move = (ev: PointerEvent) => {
      const n = Math.round((ev.clientX - x0) / oRef.current.ppd)
      if (d0 + n === day) return
      day = d0 + n
      setMsDrag({ projectKey: m.projectKey, id: m.id, day })
    }
    const cancel = () => {
      off()
      setMsDrag(null)
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { ev.preventDefault(); cancel() }
    }
    const off = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', end)
      removeEventListener('pointercancel', end)
      removeEventListener('keydown', onKey)
      removeEventListener('blur', cancel)
      stopDrag.current = null
    }
    const end = (ev: PointerEvent) => {
      off()
      setMsDrag(null)
      if (ev.type === 'pointerup' && day !== d0) void moveDue(m, day)
    }
    stopDrag.current = off
    addEventListener('pointermove', move)
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
    addEventListener('keydown', onKey)
    addEventListener('blur', cancel)
  }

  const run = async (m: Milestone, c: MilestoneChange, done: string) => {
    const r = await changeMilestone(current(m) ?? m, c)
    if (!r.ok) return errorText(r.error)
    setEditing(null)
    oRef.current.setToast({ id: Date.now(), text: done })
    return null
  }
  const st = useData.getState()
  const issueCount = editing ? [...st.issues, ...st.ext.issues].filter(i => i.projectKey === editing.projectKey && i.milestoneId === editing.id).length : 0
  const before = editing ? asForm(editing) : undefined
  const layer: ReactNode = editing && (
    <MilestoneDialog
      projectName={o.projectName(editing.projectKey)}
      initial={before}
      issueCount={issueCount}
      onCancel={() => setEditing(null)}
      onSubmit={d => run(editing, { kind: 'edit', ...d, before }, `マイルストーン「${d.name.trim()}」を保存しました`)}
      onArchive={() => run(editing, { kind: 'archive' }, `マイルストーン「${editing.name}」を完了（アーカイブ）にしました。Backlogで戻せます`)}
      onDelete={() => run(editing, { kind: 'delete' }, `マイルストーン「${editing.name}」を削除しました`)}
    />
  )
  return { onEditMs, onMsDown, msDrag, layer }
}
