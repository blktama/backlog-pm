// 課題の編集（バーのドラッグ・←→キー・予定を引く・セル・操作バー・右クリック・行のドラッグ・追加・詳細とコメント・編集画面）。
// プロジェクトのガントと人の画面で共通。課題ごとに、その課題のプロジェクトの選択肢で変える（プロジェクトをまたぐ変更はしない）
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import type { DragPreview, EditCol, EditingCell } from '../components/GanttBody.tsx'
import { EditIssueDialog } from '../components/IssueDialog.tsx'
import { ActionBar, AddIssueDialog, cfIdOf, RowMenu, ValuePicker, type PickData, type PickKind, type PickValue } from '../components/Edit.tsx'
import { IssuePeek, PEEK_WIDTH } from '../components/Comments.tsx'
import { SaveToast } from '../components/states.tsx'
import { Menu, MenuItem } from '../components/Menu.tsx'
import { successorsOf } from '../lib/preds.ts'
import { createIssue, fillActuals, useData, useIssues } from '../store/data.ts'
import { DEMO, modKey } from '../store/mode.ts'
import type { CustomValue } from '../lib/issueform.ts'
import { type Day, dow, fmtMD, toDay, toIso } from '../lib/date.ts'
import { bizDays, planSpan } from '../lib/bars.ts'
import { amount, doneMessage, fmtAmount, fmtCount, planShift, type Cascade, type Edge, type ShiftItem, type Unit } from '../lib/shift.ts'
import { useUi } from '../store/ui.ts'
import { before, canParent, cfValue, fieldApplies, isListField, parseHours, type Draft, type Edit } from '../lib/edit.ts'
import { childrenOf, rollupParents } from '../lib/rollup.ts'
import { errorText } from '../lib/backlog.ts'
import type { Issue } from '../lib/types.ts'

/** プロジェクトごとにずらす（子・後続は同じプロジェクトの中だけで探す。ほかのプロジェクトの課題は動かさない） */
function shiftByProject(issues: Issue[], keys: string[], edge: Edge, n: number, unit: Unit, alone: boolean, cascade: Cascade = 'all'): ShiftItem[] {
  const pkOf = (k: string) => k.slice(0, k.lastIndexOf('-'))
  return [...new Set(keys.map(pkOf))].flatMap(pk =>
    planShift(issues.filter(i => i.projectKey === pk), keys.filter(k => pkOf(k) === pk), edge, n, unit, alone, cascade))
}

/** undoFn：課題の日付以外（マイルストーンなど）を戻すとき */
export type Toast = { id: number; text: string; undo?: Edit[]; undoFn?: () => void; file?: string; err?: boolean }

export interface EditOpts {
  /** 編集の対象になるプロジェクト（ずらすときの子・後続もこの中で探す） */
  projectKeys: ReadonlySet<string>
  /** 表示している課題（親は子から計算した日付）。選択の順・←→で動かす対象 */
  shown: Issue[]
  selected: ReadonlySet<string>
  setSelected: (s: ReadonlySet<string>) => void
  /** バーを動かさずに離したとき（選ぶ／外す） */
  toggleSelect: (key: string) => void
  scroller: RefObject<HTMLDivElement | null>
  wrapRef: RefObject<HTMLDivElement | null>
  /** 表の幅（スクロールの端の計算に使う） */
  tableRef: RefObject<number>
  /** ドラッグ中（行の選択・パンと取り合わないように） */
  dragRef: MutableRefObject<boolean>
  ppd: number
  names: Map<string, string>
  msNames: Map<number, string>
  /** ほかのメニューが開いている（←→で日付を動かさない） */
  menuOpen: boolean
  /** 行の右クリック「○○さんの抱えている課題」（無ければ出さない） */
  onPerson?: (name: string) => void
  /** 課題のBacklogのページ（なし＝登録したプロジェクトのスペースから作る） */
  urlOf?: (key: string) => string | null
  /** 課題を追加したときのトーストの補足（今の条件では出ない、など） */
  addedNote?: (i: Issue) => string
  initialToast?: Toast | null
}

/** 変えた課題の表し方（1件ならキーと空白、複数なら件数） */
const who = (keys: string[]) => (keys.length === 1 ? `${keys[0]} ` : `${keys.length}件`)

export function useIssueEdit(o: EditOpts) {
  const { projectKeys, shown, selected, scroller, wrapRef, tableRef, dragRef, ppd, names, msNames } = o
  const allIssues = useIssues(s => s.issues)
  // 登録外の課題（人の画面）。書き込みに要る情報を読んだプロジェクトの分は、登録したプロジェクトと同じように変えられる
  const extIssues = useData(s => s.ext.issues)
  // 生の値（Backlogの値）。書き込み・取り消し・ずらしの計算はこちらで行う
  const raw = useMemo(() => [...allIssues, ...extIssues].filter(i => projectKeys.has(i.projectKey)), [allIssues, extIssues, projectKeys])
  const rawByKey = useMemo(() => new Map(raw.map(i => [i.key, i])), [raw])
  const metas = useData(s => s.meta)
  const loads = useData(s => s.load)
  const regMilestones = useData(s => s.milestones)
  const extMilestones = useData(s => s.ext.milestones)
  const milestones = useMemo(() => [...regMilestones, ...(extMilestones ?? [])], [regMilestones, extMilestones])
  const projects = useData(s => s.projects)
  const save = useData(s => s.save)

  // ───── プロジェクトごとの選択肢と、変えられない理由 ─────
  const dataByProject = useMemo(() => {
    const m = new Map<string, PickData>()
    for (const pk of projectKeys) {
      const meta = metas[pk], ld = loads[pk]
      if (!meta || ld?.state !== 'ok') continue
      m.set(pk, { meta, milestones: milestones.filter(x => x.projectKey === pk), issues: raw.filter(i => i.projectKey === pk), names, fields: ld.fields ?? [] })
    }
    return m
  }, [projectKeys, metas, loads, milestones, raw, names])
  const projectOf = (key: string) => rawByKey.get(key)?.projectKey ?? key.slice(0, key.lastIndexOf('-'))
  const dataFor = (key: string) => dataByProject.get(projectOf(key)) ?? null
  /** 変えられない理由（変えられるなら null）。読み込みの途中・失敗のあと・登録外の課題は表示だけ */
  const lockOf = (key: string): string | null => {
    const pk = projectOf(key), ld = loads[pk]
    if (!projectKeys.has(pk)) return 'この画面では、ほかのプロジェクトの課題は変えられません'
    if (ld?.error) return 'Backlogから読み込めなかったので、今は変更できません。右上の再取得を押してください'
    if (ld?.state !== 'ok' || !metas[pk]) return '読み込みが終わるまで変更できません'
    return null
  }
  const lockRef = useRef(lockOf)
  lockRef.current = lockOf
  const urlOf = (key: string) => {
    if (o.urlOf) return o.urlOf(key)
    const host = projects.find(p => p.key === projectOf(key))?.host
    return host && !DEMO ? `https://${host}/view/${encodeURIComponent(key)}` : null
  }

  // ───── トースト ─────
  const [toast, setToast] = useState<Toast | null>(o.initialToast ?? null)
  // マウスを乗せている間は消さない（取り消しを押そうとしている途中で消えないように）
  const [toastHold, setToastHold] = useState(false)
  useEffect(() => {
    // 保存中は数えない（保存が終わってから取り消しを押せるように）
    if (!toast || toastHold || save?.running) return
    const t = setTimeout(() => setToast(null), toast.undo || toast.undoFn || toast.file ? 8000 : 3000)
    return () => clearTimeout(t)
  }, [toast, toastHold, save?.running])
  const deny = (key: string) => {
    const why = lockOf(key)
    if (why) setToast({ id: Date.now(), err: true, text: why })
    return !!why
  }

  // ───── 日程の変更（バーのドラッグ・←→キー）。変えたらトーストを出し、「取り消し」で元の日付に戻す ─────
  // ←→キーを続けて押したときは、1つのトースト（取り消しで最初の日付に戻る）にまとめる
  const nudgeRef = useRef<{ sig: string; total: number; toastId: number } | null>(null)
  const apply = (keys0: string[], edge: Edge, n: number, unit: Unit, alone: boolean, nudge?: string) => {
    const keys = keys0.filter(k => !lockRef.current(k))
    // 押した時点ではなく、反映する時点の課題で計算する（再取得で変わっていても古い値で上書きしない）
    const st = useIssues.getState()
    const cur = [...st.issues, ...st.ext.issues].filter(i => projectKeys.has(i.projectKey))
    const curByKey = new Map(cur.map(i => [i.key, i]))
    const items = shiftByProject(cur, keys, edge, n, unit, alone, useUi.getState().cascadeMode).filter(c => !lockRef.current(c.key))
    if (!items.length) return
    const prev = nudge && nudgeRef.current?.sig === nudge && toast?.id === nudgeRef.current.toastId ? toast : null
    const was = new Map<string, Edit>((prev?.undo ?? []).map(c => [c.key, c]))
    for (const c of items) if (!was.has(c.key)) was.set(c.key, { key: c.key, start: curByKey.get(c.key)!.start, due: curByKey.get(c.key)!.due })
    useData.getState().writeEdits(items.map(({ key, start, due }) => ({ key, start, due })))
    const total = prev ? nudgeRef.current!.total + n : n
    const id = prev ? prev.id : Date.now()
    nudgeRef.current = nudge ? { sig: nudge, total, toastId: id } : null
    setToast({ id, text: doneMessage(items, edge, total, unit), undo: [...was.values()] })
  }
  // 保存に失敗したら、続けて押した分のまとめをやめる（失敗した移動を数えたり、取り消しで戻したりしない）
  const failedCount = save?.failed.length ?? 0
  useEffect(() => {
    if (!failedCount) return
    nudgeRef.current = null
    setToast(null)
  }, [failedCount])
  const undo = () => {
    if (toast?.undoFn) {
      toast.undoFn()
      return
    }
    if (!toast?.undo) return
    useData.getState().writeEdits(toast.undo)
    nudgeRef.current = null
    setToast({ id: Date.now(), text: '元に戻しました' })
  }
  const undoRef = useRef(undo)
  undoRef.current = undo
  // ⌘Z / Ctrl+Z で直前の変更を取り消す（入力欄やダイアログ表示中はブラウザ標準の取り消しを優先）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!modKey(e) || e.shiftKey || e.altKey || e.repeat || e.key.toLowerCase() !== 'z') return
      const el = document.activeElement as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      if (document.querySelector('[role="dialog"]')) return
      if (!toast?.undo && !toast?.undoFn) return
      e.preventDefault()
      undoRef.current()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [toast])

  // ドラッグ中の状態（動かす量が変わったときだけ更新）と、カーソル横の表示の位置
  type Drag = { grab: Issue; keys: string[]; edge: Edge; n: number; unit: Unit; alone: boolean }
  const [drag, setDrag] = useState<Drag | null>(null)
  const [pill, setPill] = useState<{ x: number; y: number } | null>(null)
  const endBarDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => endBarDrag.current?.(), [])
  const cascadeMode = useUi(s => s.cascadeMode)
  const dragItems = useMemo(() => (drag ? shiftByProject(raw, drag.keys, drag.edge, drag.n, drag.unit, drag.alone, cascadeMode) : []), [drag, raw, cascadeMode])
  // 動かした後の表示（親は動かした後の子から計算し直す）
  const after = useMemo(() => {
    if (!drag) return null
    const moved = new Map(dragItems.map(c => [c.key, c]))
    return new Map(rollupParents(raw.map(i => (moved.has(i.key) ? { ...i, start: moved.get(i.key)!.start, due: moved.get(i.key)!.due } : i))).map(i => [i.key, i]))
  }, [drag, dragItems, raw])
  const preview = useMemo<DragPreview | null>(() => {
    if (!drag || !after) return null
    const items: DragPreview['items'] = new Map()
    for (const c of dragItems) {
      const sp = planSpan(after.get(c.key)!)
      if (sp) items.set(c.key, { kind: c.kind, ...sp })
    }
    // 子が動いた親（親自身の値は使わないので、子から計算した範囲で）
    for (const [pk, kids] of childrenOf(raw)) {
      if (!kids.some(k => items.has(k.key)) && !drag.keys.includes(pk)) continue
      const sp = after.get(pk) && planSpan(after.get(pk)!)
      if (sp) items.set(pk, { kind: drag.keys.includes(pk) ? 'main' : 'child', ...sp })
    }
    return { edge: drag.edge, items }
  }, [drag, dragItems, after, raw])

  const onBarDown = (e: React.PointerEvent, is: Issue, edge: Edge) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey) return
    if (lockRef.current(is.key)) return
    // 文字の選択が始まらないようにし、動きはウィンドウ全体で受ける
    e.preventDefault()
    // 上で標準の動きを止めるとフォーカスが入力欄やボタンに残り、選んだあとの Space がそちらに効くので外す
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused !== document.body) focused.blur()
    // 離したことが届かなかった前回のドラッグが残っていれば片付ける
    endBarDrag.current?.()
    const el = scroller.current!, wrap = wrapRef.current!
    const ps = planSpan(is)!
    // 動かす量を数える基準の日（つかんだ側の端）
    const ref = edge === 'end' ? ps.end : ps.start
    // 選択中の課題をつかんだら選択中の全件（変えられる課題だけ）、そうでなければその課題だけ
    // ほかのプロジェクトの課題はいっしょに動かさない。端のドラッグでは子を持つ親（日付は子から計算する）は除く
    const pk = projectOf(is.key), parents = childrenOf(raw)
    const keys = selected.has(is.key)
      ? shown.filter(i => selected.has(i.key) && i.projectKey === pk && !lockRef.current(i.key) && (edge === 'move' || i.key === is.key || !parents.has(i.key))).map(i => i.key)
      : [is.key]
    const x0 = e.clientX, sl0 = el.scrollLeft, z = ppd
    let cx = x0, cy = e.clientY, shift = e.shiftKey, alt = e.altKey, started = false, raf = 0
    let last: Drag | null = null
    const update = () => {
      if (!started) {
        // 少し動かすまではドラッグにしない（クリックと区別する）
        if (Math.abs(cx - x0) < 4) return
        started = true
        dragRef.current = true
        // 前の変更のトーストは閉じる（中止したときに古い「取り消し」が出直さないように）
        setToast(null)
        setToastHold(false)
        document.documentElement.classList.add(edge === 'move' ? 'drag-move' : 'drag-edge')
      }
      const unit: Unit = shift ? 'cal' : 'biz'
      let n = amount(ref, Math.round((cx - x0 + el.scrollLeft - sl0) / z), unit)
      // 端のドラッグは、つかんだ課題の開始と期限が入れ替わる手前で止める（後続も同じ量だけ動くように）
      if (edge === 'end') n = Math.max(n, amount(ps.end, ps.start - ps.end, unit))
      if (edge === 'start') n = Math.min(n, amount(ps.start, ps.end - ps.start, unit))
      if (!last || last.n !== n || last.unit !== unit || last.alone !== alt) {
        last = { grab: is, keys, edge, n, unit, alone: alt }
        setDrag(last)
      }
      const r = wrap.getBoundingClientRect()
      setPill({ x: cx - r.left, y: cy - r.top })
    }
    // 時間軸の左右の端に近づいたら自動でスクロール（端に近いほど速く）
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (!started) return
      const r = el.getBoundingClientRect(), L = r.left + (tableRef.current ?? 0)
      const v = cx < L + 40 ? -Math.ceil((L + 40 - cx) / 4) : cx > r.right - 40 ? Math.ceil((cx - r.right + 40) / 4) : 0
      if (!v) return
      const b = el.scrollLeft
      el.scrollLeft += v
      if (el.scrollLeft !== b) update()
    }
    raf = requestAnimationFrame(tick)
    const move = (ev: PointerEvent) => {
      cx = ev.clientX
      cy = ev.clientY
      shift = ev.shiftKey
      alt = ev.altKey
      update()
    }
    // Shift・Alt は押した／離した瞬間に反映。Esc で中止
    const key = (ev: KeyboardEvent) => {
      if (ev.type === 'keydown' && ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        end(false)
      } else if (ev.key === 'Shift' || ev.key === 'Alt') {
        ev.preventDefault()
        shift = ev.shiftKey
        alt = ev.altKey
        if (started) update()
      }
    }
    const end = (commit: boolean) => {
      cancelAnimationFrame(raf)
      endBarDrag.current = null
      dragRef.current = false
      document.documentElement.classList.remove('drag-move', 'drag-edge')
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', cancel)
      removeEventListener('blur', cancel)
      removeEventListener('keydown', key, true)
      removeEventListener('keyup', key, true)
      setDrag(null)
      setPill(null)
      if (commit && last && last.n !== 0) apply(last.keys, last.edge, last.n, last.unit, last.alone)
    }
    const up = (ev: PointerEvent) => {
      if (ev.button !== 0) return
      // 動かさずに離したらクリック：先頭のチェックを押したのと同じく、その課題を選ぶ／外す
      if (!started) o.toggleSelect(is.key)
      end(true)
    }
    const cancel = () => end(false)
    endBarDrag.current = cancel
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', cancel)
    addEventListener('blur', cancel)
    addEventListener('keydown', key, true)
    addEventListener('keyup', key, true)
  }

  // 予定日のない課題の行で、時間軸をドラッグして予定を引く（離したら開始日〜期限日を入れる。Esc で中止）
  // 引いている範囲（本体に渡す。日が変わったときだけ更新）と、カーソル横の表示の位置（本体は描き直さない）は分けて持つ
  const [drawing, setDrawing] = useState<{ key: string; a: Day; b: Day } | null>(null)
  const [drawPill, setDrawPill] = useState<{ x: number; y: number } | null>(null)
  const onDrawDown = (e: React.PointerEvent, is: Issue, d0: Day) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey) return
    if (lockRef.current(is.key)) return
    e.preventDefault()
    endBarDrag.current?.()
    const hit = e.currentTarget as HTMLElement, wrap = wrapRef.current!
    // 時間軸の左端の日（押した日と押した位置から逆算）。離した日もカーソルの下の日にそろえる
    const base = d0 - Math.floor((e.clientX - hit.getBoundingClientRect().left) / ppd)
    const x0 = e.clientX
    let b = d0, started = false, shownNow = false
    const at = (cx: number, cy: number) => {
      // 少し動かすまでは引かない（クリックで1日だけの予定が入らないように）
      if (!started) {
        if (Math.abs(cx - x0) < 4) return
        started = true
        dragRef.current = true
        document.documentElement.classList.add('drag-edge')
      }
      const nb = base + Math.floor((cx - hit.getBoundingClientRect().left) / ppd)
      if (nb !== b || !shownNow) {
        b = nb
        shownNow = true
        setDrawing({ key: is.key, a: d0, b })
      }
      const r = wrap.getBoundingClientRect()
      setDrawPill({ x: cx - r.left, y: cy - r.top })
    }
    const move = (ev: PointerEvent) => at(ev.clientX, ev.clientY)
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(false) } }
    const end = (commit: boolean) => {
      endBarDrag.current = null
      dragRef.current = false
      document.documentElement.classList.remove('drag-edge')
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', cancel)
      removeEventListener('blur', cancel)
      removeEventListener('keydown', key, true)
      setDrawing(null)
      setDrawPill(null)
      if (!commit || !started) return
      const s = Math.min(d0, b), t = Math.max(d0, b)
      editIssues([{ key: is.key, start: toIso(s), due: toIso(t) }], `${is.key} の予定を ${fmtMD(s)}〜${fmtMD(t)} にしました`)
    }
    const up = (ev: PointerEvent) => { if (ev.button === 0) end(true) }
    const cancel = () => end(false)
    endBarDrag.current = cancel
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', cancel)
    addEventListener('blur', cancel)
    addEventListener('keydown', key, true)
  }

  // ───── 課題の編集（セル・操作バー・右クリック・行のドラッグ・追加） ─────
  /** 変える（すぐ画面に出してBacklogへ書き込む）。トーストの「取り消し」で前の値に戻す */
  const editIssues = (edits: Edit[], text: string): boolean => {
    const st = useIssues.getState()
    const cur = new Map([...st.issues, ...st.ext.issues].map(i => [i.key, i]))
    // 自動で入れる実績日も、取り消しで元に戻るよう先に足しておく
    const list = fillActuals(edits.filter(e => cur.has(e.key) && !lockRef.current(e.key)))
    if (!list.length) return false
    const undoList = list.map(e => before(cur.get(e.key)!, e))
    useData.getState().writeEdits(list)
    nudgeRef.current = null
    setToastHold(false)
    setToast({ id: Date.now(), text, undo: undoList })
    return list.length === edits.length
  }
  const pickText = (kind: PickKind, keys: string[], v: PickValue) => {
    const w = who(keys)
    if (kind === 'assignee') return `${w}の担当者を${v === null ? '未割当' : names.get(String(v)) ?? String(v)}にしました`
    if (kind === 'status') return `${w}を「${v}」にしました`
    if (kind === 'milestone') return v === null ? `${w}をマイルストーンなしにしました` : `${w}を「${msNames.get(v as number) ?? ''}」に移しました`
    if (cfIdOf(kind) != null) return `${w}の${cfName(kind, keys[0])}を${v === null ? '空に' : `「${v}」に`}しました`
    return v === null ? `${w}を親から外しました` : `${w}を ${v} の子にしました`
  }
  /** リストの属性の名前（属性IDから） */
  const cfName = (kind: PickKind, key: string) => dataFor(key)?.fields.find(f => f.id === cfIdOf(kind))?.name ?? ''
  const applyPick = (kind: PickKind, keys: string[], v: PickValue) => {
    if (cfIdOf(kind) != null) {
      // リストの属性：値が変わらない課題は送らない
      // 属性を使わない種別の課題は送らない（Backlogが受け付けないため）
      const name = cfName(kind, keys[0]), id = cfIdOf(kind)!
      const d = dataFor(keys[0]), def = d?.fields.find(f => f.id === id)
      let skipped = 0
      const edits = keys.flatMap((k): Edit[] => {
        const i = rawByKey.get(k)
        if (!i || !name || !def) return []
        if (!fieldApplies(def, i, d!.meta.types)) { skipped++; return [] }
        return cfValue(i, id, name) === v ? [] : [{ key: k, cf: { [id]: { name, value: v as string | null } } }]
      })
      const note = skipped ? `（${skipped}件は種別が「${name}」の対象外のため変えていません）` : ''
      if (edits.length) editIssues(edits, pickText(kind, edits.map(e => e.key), v) + note)
      else if (keys.length) setToast({ id: Date.now(), text: skipped ? `選んだ課題は種別が「${name}」の対象外です` : '変わる課題はありませんでした' })
      return
    }
    const field = ({ assignee: 'assignee', status: 'status', milestone: 'milestoneId', parent: 'parentKey' } as const)[kind as 'assignee' | 'status' | 'milestone' | 'parent']
    // 値が変わらない課題は送らない。親は1階層まで・同じプロジェクトの中だけなので、付けられない課題は外す
    const parent = kind === 'parent' && v !== null ? rawByKey.get(v as string) : undefined
    const edits = keys.flatMap((k): Edit[] => {
      const i = rawByKey.get(k)
      if (!i || i[field] === v) return []
      if (kind === 'parent' && v !== null && (!parent || parent.projectKey !== i.projectKey || !canParent(i, parent, raw.filter(x => x.projectKey === i.projectKey)))) return []
      return [{ key: k, [field]: v }]
    })
    if (edits.length) editIssues(edits, pickText(kind, edits.map(e => e.key), v))
    else if (keys.length) setToast({ id: Date.now(), text: kind === 'parent' && v !== null ? '親にできない課題です（親子は1階層まで）' : '変わる課題はありませんでした' })
  }
  // 開いている選択肢（セル・操作バー）と、編集中のセル
  const [pick, setPick] = useState<{ kind: PickKind; keys: string[]; x: number; y: number; anchor?: HTMLElement; above?: boolean } | null>(null)
  const [editing, setEditing] = useState<EditingCell | null>(null)
  const closePick = useCallback(() => {
    setPick(null)
    setEditing(e => (e?.col === 'hours' ? e : null))
  }, [])
  const onCellClick = (e: React.MouseEvent, is: Issue, col: EditCol, sum: boolean) => {
    if (dragRef.current || deny(is.key)) return
    const r = e.currentTarget.getBoundingClientRect()
    if (col === 'hours') {
      // 親課題の工数は子の合計なので、ここでは変えない
      if (sum) return
      setPick(null)
      setEditing({ key: is.key, col, part: e.clientY - r.top < r.height / 2 ? 'est' : 'act' })
      return
    }
    setEditing({ key: is.key, col })
    setPick({ kind: col, keys: [is.key], x: r.left, y: r.bottom + 4, anchor: e.currentTarget as HTMLElement })
  }
  const onHoursCommit = (is: Issue, est: string, act: string) => {
    setEditing(null)
    const e = parseHours(est), a = parseHours(act)
    if (e === undefined || a === undefined) {
      setToast({ id: Date.now(), text: '工数は数で入れてください（例：8、2.5）', err: true })
      return
    }
    const cur = rawByKey.get(is.key) ?? is
    const edit: Edit = { key: is.key }
    if (e !== cur.estimatedHours) edit.estimatedHours = e
    if (a !== cur.actualHours) edit.actualHours = a
    if (Object.keys(edit).length > 1) editIssues([edit], `${is.key} の工数を変えました`)
  }
  const endEdit = useCallback(() => setEditing(null), [])
  // Esc で選択を解除（入力中・メニューやダイアログ・ドラッグ中は、そちらを優先）
  useEffect(() => {
    if (!selected.size) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[role="menu"], [role="dialog"], .dlg, .pop')) return
      o.setSelected(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, o.setSelected])
  // 選択中の課題（変えられるものだけ、表示の順）。操作バーは同じプロジェクトの課題だけのときに出す
  const selKeys = useMemo(() => shown.filter(i => selected.has(i.key) && !lockOf(i.key)).map(i => i.key),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, selected, loads, metas, projectKeys])
  const selProjects = new Set(selKeys.map(projectOf))
  const pickOf = (keys: string[]) => keys.flatMap(k => rawByKey.get(k) ?? [])
  // 行の右クリック。選択中の行なら、選択中のうち同じプロジェクトの全件
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; keys: string[] } | null>(null)
  const closeRowMenu = useCallback(() => setRowMenu(null), [])
  const onRowMenu = (e: React.MouseEvent, is: Issue) => {
    e.preventDefault()
    if (dragRef.current || deny(is.key)) return
    setPick(null)
    const pk = projectOf(is.key)
    setRowMenu({ x: e.clientX + 2, y: e.clientY + 2, keys: selected.has(is.key) ? selKeys.filter(k => projectOf(k) === pk) : [is.key] })
  }
  const openIssue = (is: Issue) => {
    const u = urlOf(is.key)
    if (u) window.open(u)
  }
  // 課題の編集画面（編集に要る情報を読んでいないプロジェクトの課題はBacklogのページを開く）
  const [editFor, setEditFor] = useState<string | null>(null)
  const closeEdit = useCallback(() => setEditFor(null), [])
  const editIssue = (is: Issue) => {
    if (dataFor(is.key)) setEditFor(is.key)
    else openIssue(is)
  }
  // 課題の追加（子課題を追加なら親課題とマイルストーン・区分を入れておく、複製なら元の項目を引き継ぐ）
  const [adding, setAdding] = useState<{ projectKey: string; initial: Partial<Draft>; custom?: Record<number, CustomValue> } | null>(null)
  const closeAdd = useCallback(() => setAdding(null), [])
  /** 課題のリスト型カスタム属性（大区分・小区分など）を追加画面の初期値に変換 */
  const customOfIssue = (is: Issue): Record<number, CustomValue> => {
    const fields = dataByProject.get(is.projectKey)?.fields ?? []
    const out: Record<number, CustomValue> = {}
    for (const [idStr, name] of Object.entries(is.attrs ?? {})) {
      const id = Number(idStr)
      const item = fields.find(f => f.id === id)?.items?.find(x => x.name === name)
      if (item) out[id] = String(item.id)
    }
    return out
  }
  const addIssue = async (d: Draft, keepOpen = false): Promise<string | null> => {
    if (!adding) return null
    const r = await createIssue(adding.projectKey, d)
    if (!r.ok) return errorText(r.error)
    if (!keepOpen) setAdding(null)
    setToast({ id: Date.now(), text: `${r.issue.key} を追加しました${o.addedNote?.(r.issue) ?? ''}` })
    return null
  }
  // ───── 詳細・コメント（右クリック・行のアイコン・Space） ─────
  type Peek = { key: string; x: number; y: number; above?: boolean }
  const [peek, setPeek] = useState<Peek | null>(null)
  const closePeek = useCallback(() => setPeek(null), [])
  const openPeek = (p: Peek) => {
    if (dragRef.current) return
    closePick()
    setRowMenu(null)
    setDepMenu(null)
    setPeek(p)
  }
  /** 行（rect）のそばに開く位置。画面の下のほうなら上へ開く */
  const beside = (key: string, x: number, r: DOMRect): Peek => {
    const above = r.bottom > innerHeight * 0.55
    return { key, x, y: above ? r.top - 4 : r.bottom + 4, above }
  }
  /** Spaceで開くときの位置：その課題の行のそば。行が見えていなければ画面の中ほど */
  const peekPlace = (key: string): Peek => {
    const box = scroller.current
    const row = box?.querySelector<HTMLElement>(`.gbody [data-key="${CSS.escape(key)}"]`)
    if (box && row) {
      const r = row.getBoundingClientRect(), b = box.getBoundingClientRect()
      const head = box.querySelector<HTMLElement>('.hd')?.offsetHeight ?? 44
      if (r.bottom > b.top + head && r.top < b.bottom) return beside(key, (row.querySelector('.cols') ?? row).getBoundingClientRect().left + 60, r)
    }
    return { key, x: (innerWidth - PEEK_WIDTH) / 2, y: innerHeight * 0.18 }
  }
  // 開いている課題が画面の対象から消えたら閉じる
  useEffect(() => {
    if (peek && !rawByKey.has(peek.key)) setPeek(null)
  }, [peek, rawByKey])

  // 行のドラッグ：課題に重ねると子に、マイルストーンの見出しに重ねると移す（同じプロジェクトの中だけ）
  type RowDrop = { id: string; label: string; done: string; edits: Edit[] }
  const [rowDrag, setRowDrag] = useState<{ grab: Issue; keys: string[]; x: number; y: number; drop: RowDrop | null } | null>(null)
  const endRowDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => endRowDrag.current?.(), [])
  const dropAt = (keys: string[], pk: string, cx: number, cy: number): RowDrop | null => {
    const el = document.elementFromPoint(cx, cy)?.closest<HTMLElement>('.gbody [data-key], .gbody [data-ms]')
    if (!el) return null
    const st = useIssues.getState()
    const all = [...st.issues, ...st.ext.issues].filter(i => i.projectKey === pk)
    const cur = new Map(all.map(i => [i.key, i]))
    const list = keys.flatMap(k => cur.get(k) ?? [])
    const w = who(keys)
    if (el.dataset.key) {
      const t = cur.get(el.dataset.key)
      if (!t || keys.includes(t.key) || !list.every(i => canParent(i, t, all))) return null
      const edits = list.filter(i => i.parentKey !== t.key).map(i => ({ key: i.key, parentKey: t.key }))
      return edits.length ? { id: t.key, label: `${t.key} ${t.summary} の子にする`, done: `${w}を ${t.key} の子にしました`, edits } : null
    }
    // 人の画面の見出しは「プロジェクト|ms:ID」（「なし」がプロジェクトごとに分かれるように）
    const full = el.dataset.ms!
    const bar = full.indexOf('|')
    if (bar >= 0 && full.slice(0, bar) !== pk) return null
    const id = bar >= 0 ? full.slice(bar + 1) : full
    const ms = id === 'ms:none' ? null : Number(id.slice(3))
    if (ms !== null && !milestones.some(m => m.id === ms && m.projectKey === pk)) return null
    // 子の課題はマイルストーンへ移すときに親から外す（見出しの下に出るように）
    const loose = (i: Issue) => !!i.parentKey && !keys.includes(i.parentKey)
    const edits = list.filter(i => i.milestoneId !== ms || loose(i)).map((i): Edit => ({ key: i.key, milestoneId: ms, ...(loose(i) ? { parentKey: null } : {}) }))
    if (!edits.length) return null
    const name = ms === null ? 'マイルストーンなし' : `◆ ${msNames.get(ms) ?? ''}`
    return { id: full, label: `${name} へ移す`, done: `${w}を ${name} へ移しました`, edits }
  }
  const onRowGrab = (e: React.PointerEvent, is: Issue) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || dragRef.current || lockRef.current(is.key)) return
    endRowDrag.current?.()
    const pk = projectOf(is.key)
    const keys = selected.has(is.key) ? selKeys.filter(k => projectOf(k) === pk) : [is.key]
    const x0 = e.clientX, y0 = e.clientY, el = scroller.current!, wrap = wrapRef.current!
    let cx = x0, cy = y0, started = false, raf = 0, last: RowDrop | null = null
    const update = () => {
      if (!started) {
        if (Math.hypot(cx - x0, cy - y0) < 5) return
        started = true
        dragRef.current = true
        setToast(null)
        setPick(null)
        setRowMenu(null)
        document.documentElement.classList.add('row-drag')
      }
      last = dropAt(keys, pk, cx, cy)
      const r = wrap.getBoundingClientRect()
      setRowDrag({ grab: is, keys, x: cx - r.left, y: cy - r.top, drop: last })
    }
    // 上下の端に近づいたら自動でスクロール
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (!started) return
      const r = el.getBoundingClientRect(), top = r.top + (el.querySelector<HTMLElement>('.hd')?.offsetHeight ?? 44)
      const v = cy < top + 30 ? -Math.ceil((top + 30 - cy) / 3) : cy > r.bottom - 30 ? Math.ceil((cy - r.bottom + 30) / 3) : 0
      if (!v) return
      const b = el.scrollTop
      el.scrollTop += v
      if (el.scrollTop !== b) update()
    }
    raf = requestAnimationFrame(tick)
    const move = (ev: PointerEvent) => {
      cx = ev.clientX
      cy = ev.clientY
      update()
    }
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !started) return
      ev.preventDefault()
      ev.stopPropagation()
      end(false)
    }
    const end = (commit: boolean) => {
      cancelAnimationFrame(raf)
      endRowDrag.current = null
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', cancel)
      removeEventListener('blur', cancel)
      removeEventListener('keydown', key, true)
      if (!started) return
      // 離した直後のクリック（行の選択）より後に戻す
      setTimeout(() => { dragRef.current = false })
      document.documentElement.classList.remove('row-drag')
      setRowDrag(null)
      if (commit && last) editIssues(last.edits, last.done)
    }
    const up = (ev: PointerEvent) => end(ev.button === 0)
    const cancel = () => end(false)
    endRowDrag.current = cancel
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', cancel)
    addEventListener('blur', cancel)
    addEventListener('keydown', key, true)
  }
  const lifted = useMemo(() => new Set(rowDrag?.keys ?? []), [rowDrag?.keys])

  // ───── 先行課題をドラッグでつなぐ：バーの右端の丸から、後続にする課題のバー・行へ ─────
  type LinkTo = { to: string | null; ok: boolean; label: string }
  const [linkDrag, setLinkDrag] = useState<(LinkTo & { from: string; sx: number; sy: number; x: number; y: number }) | null>(null)
  const endLinkDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => endLinkDrag.current?.(), [])
  /** 先行課題の属性を対応付けているか（デモは書き込まないので見ない） */
  const hasPredField = (pk: string) => DEMO || useData.getState().load[pk]?.map?.predecessors != null
  const linkTarget = (from: Issue, cx: number, cy: number): LinkTo => {
    const el = document.elementFromPoint(cx, cy)?.closest<HTMLElement>('.gbody [data-key]')
    const k = el?.dataset.key
    if (!k || k === from.key) return { to: null, ok: false, label: '後続にする課題のバー・行で離す' }
    const all = raw.filter(i => i.projectKey === from.projectKey)
    const t = all.find(i => i.key === k)
    if (!t) return { to: null, ok: false, label: '同じプロジェクトの課題だけつなげます' }
    if (lockRef.current(t.key)) return { to: t.key, ok: false, label: 'この課題は変えられません' }
    if (t.predecessors.includes(from.key)) return { to: t.key, ok: false, label: `${from.key} → ${t.key} はつながっています` }
    // 後続（たどった先も）を先行にすると循環になる
    if (successorsOf(t.key, all).has(from.key)) return { to: t.key, ok: false, label: '循環になるのでつなげません' }
    return { to: t.key, ok: true, label: `${from.key} → ${t.key}（${t.key} の先行課題に足す）` }
  }
  const onLinkDown = (e: React.PointerEvent, is: Issue) => {
    if (e.button !== 0 || dragRef.current) return
    e.preventDefault()
    e.stopPropagation()
    if (!hasPredField(is.projectKey)) {
      setToast({ id: Date.now(), text: '「先行課題」の属性が対応付けられていません（設定画面）', err: true })
      return
    }
    endLinkDrag.current?.()
    const handle = e.currentTarget as HTMLElement, el = scroller.current!, wrap = wrapRef.current!
    let cx = e.clientX, cy = e.clientY, raf = 0, last: LinkTo | null = null
    dragRef.current = true
    setToast(null)
    setPick(null)
    setRowMenu(null)
    document.documentElement.classList.add('link-drag')
    const update = () => {
      const r = wrap.getBoundingClientRect(), h = handle.isConnected ? handle.getBoundingClientRect() : null
      const t = linkTarget(is, cx, cy)
      last = t
      setLinkDrag(d => ({ ...t, from: is.key, sx: h ? h.left + h.width / 2 - r.left : d?.sx ?? cx - r.left, sy: h ? h.top + h.height / 2 - r.top : d?.sy ?? cy - r.top, x: cx - r.left, y: cy - r.top }))
    }
    // 上下の端に近づいたら自動でスクロール
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const r = el.getBoundingClientRect(), top = r.top + (el.querySelector<HTMLElement>('.hd')?.offsetHeight ?? 44)
      const v = cy < top + 30 ? -Math.ceil((top + 30 - cy) / 3) : cy > r.bottom - 30 ? Math.ceil((cy - r.bottom + 30) / 3) : 0
      if (!v) return
      const b = el.scrollTop
      el.scrollTop += v
      if (el.scrollTop !== b) update()
    }
    raf = requestAnimationFrame(tick)
    update()
    const move = (ev: PointerEvent) => { cx = ev.clientX; cy = ev.clientY; update() }
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      end(false)
    }
    const end = (commit: boolean) => {
      cancelAnimationFrame(raf)
      endLinkDrag.current = null
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', cancel)
      removeEventListener('blur', cancel)
      removeEventListener('keydown', key, true)
      setTimeout(() => { dragRef.current = false })
      document.documentElement.classList.remove('link-drag')
      setLinkDrag(null)
      const t = last?.to ? rawByKey.get(last.to) : undefined
      if (!commit || !t) return
      if (last!.ok) editIssues([{ key: t.key, predecessors: [...t.predecessors, is.key] }], `${is.key} を ${t.key} の先行課題にしました`)
      else setToast({ id: Date.now(), text: last!.label, err: true })
    }
    const up = (ev: PointerEvent) => end(ev.button === 0)
    const cancel = () => end(false)
    endLinkDrag.current = cancel
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', cancel)
    addEventListener('blur', cancel)
    addEventListener('keydown', key, true)
  }
  // 矢印の右クリック：先行課題から外す
  const [depMenu, setDepMenu] = useState<{ x: number; y: number; pred: string; succ: string } | null>(null)
  const onDepMenu = (e: React.MouseEvent, pred: string, succ: string) => {
    e.preventDefault()
    if (dragRef.current) return
    setPick(null)
    setRowMenu(null)
    setDepMenu({ x: e.clientX + 2, y: e.clientY + 2, pred, succ })
  }
  const unlink = (pred: string, succ: string) => {
    const t = rawByKey.get(succ)
    if (!t) return
    if (lockRef.current(succ)) return setToast({ id: Date.now(), text: 'この課題は変えられません', err: true })
    if (!hasPredField(t.projectKey)) return setToast({ id: Date.now(), text: '「先行課題」の属性が対応付けられていません（設定画面）', err: true })
    editIssues([{ key: succ, predecessors: t.predecessors.filter(k => k !== pred) }], `${pred} → ${succ} の矢印を外しました`)
  }

  /** 右クリック「先行課題を外す」。predKey が null ならすべて外す */
  const unlinkPreds = (targets: Issue[], predKey: string | null) => {
    const edits = targets.flatMap((t): Edit[] => {
      const i = rawByKey.get(t.key)
      if (!i) return []
      const next = predKey === null ? [] : i.predecessors.filter(k => k !== predKey)
      return next.length === i.predecessors.length ? [] : [{ key: i.key, predecessors: next }]
    })
    if (!edits.length) return setToast({ id: Date.now(), text: '変わる課題はありませんでした' })
    editIssues(edits, predKey !== null
      ? `${predKey} → ${edits[0].key} の先行課題を外しました`
      : `${edits.length === 1 ? `${edits[0].key} ` : `${edits.length}件`}の先行課題をすべて外しました`)
  }

  // ←→キーで選択中を1営業日ずつ（Shift＋←→で1週間＝5営業日）。Alt なら選択した課題だけ
  const anyOpen = o.menuOpen || !!(pick || rowMenu || adding || peek || editFor || depMenu)
  const nudgeKey = useRef({ selected, shown, apply, anyOpen })
  nudgeKey.current = { selected, shown, apply, anyOpen }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.ctrlKey || e.metaKey || dragRef.current) return
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return
      const { selected, shown, apply, anyOpen } = nudgeKey.current
      if (anyOpen) return
      const keys = shown.filter(i => selected.has(i.key) && (i.start || i.due) && !lockRef.current(i.key)).map(i => i.key)
      if (!keys.length) return
      e.preventDefault()
      apply(keys, 'move', (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 5 : 1), 'biz', e.altKey, `${keys.join()}|${e.altKey}`)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Space：1件だけ選んでいるとき、その課題の詳細・コメントを開く／閉じる
  const spaceKey = useRef<(e: KeyboardEvent) => void>(() => {})
  spaceKey.current = e => {
    if (e.key !== ' ' || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || dragRef.current) return
    // 入力欄・ボタンなどにフォーカスがあるときは、その部品の Space の動きのまま
    if ((e.target as HTMLElement).closest?.('input, textarea, select, button, a[href], summary, [contenteditable], [role="button"], [role="tab"], [role="menuitem"]')) return
    if (peek) {
      e.preventDefault()
      if (!e.repeat) closePeek()
      return
    }
    if (anyOpen || selected.size !== 1 || document.querySelector('[role="menu"], [role="dialog"], .dlg, .pop, .colmenu')) return
    const [key] = selected
    if (!rawByKey.has(key)) return
    e.preventDefault()
    if (!e.repeat) openPeek(peekPlace(key))
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => spaceKey.current(e)
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  // ───── ガント本体に渡すもの（関数は毎回同じものにし、カーソル横の表示だけが動くときは本体を描き直さない） ─────
  const quickView = (is: Issue, anchor: HTMLElement) => {
    const r = anchor.getBoundingClientRect()
    openPeek(beside(is.key, r.left - 40, r))
  }
  const latest = useRef({ onBarDown, onDrawDown, onCellClick, onHoursCommit, onRowMenu, onRowGrab, openIssue, editIssue, onLinkDown, onDepMenu, quickView })
  latest.current = { onBarDown, onDrawDown, onCellClick, onHoursCommit, onRowMenu, onRowGrab, openIssue, editIssue, onLinkDown, onDepMenu, quickView }
  const stable = useMemo(() => ({
    barDown: (e: React.PointerEvent, is: Issue, edge: Edge) => latest.current.onBarDown(e, is, edge),
    drawDown: (e: React.PointerEvent, is: Issue, d: Day) => latest.current.onDrawDown(e, is, d),
    cellClick: (e: React.MouseEvent, is: Issue, col: EditCol, sum: boolean) => latest.current.onCellClick(e, is, col, sum),
    hoursCommit: (is: Issue, est: string, act: string) => latest.current.onHoursCommit(is, est, act),
    rowMenu: (e: React.MouseEvent, is: Issue) => latest.current.onRowMenu(e, is),
    rowGrab: (e: React.PointerEvent, is: Issue) => latest.current.onRowGrab(e, is),
    openIssue: (is: Issue) => latest.current.openIssue(is),
    editIssue: (is: Issue) => latest.current.editIssue(is),
    linkDown: (e: React.PointerEvent, is: Issue) => latest.current.onLinkDown(e, is),
    depMenu: (e: React.MouseEvent, pred: string, succ: string) => latest.current.onDepMenu(e, pred, succ),
    quickView: (is: Issue, anchor: HTMLElement) => latest.current.quickView(is, anchor),
    editable: (is: Issue) => !lockRef.current(is.key)
  }), [])
  const failed = useMemo(() => new Set(save?.failed.map(f => f.key)), [save])
  const body = {
    drag: preview,
    onBarDown: stable.barDown,
    onDrawDown: stable.drawDown,
    drawing,
    failed,
    editing,
    onCellClick: stable.cellClick,
    onHoursCommit: stable.hoursCommit,
    onEditEnd: endEdit,
    onRowMenu: stable.rowMenu,
    onRowGrab: stable.rowGrab,
    editable: stable.editable,
    lifted,
    dropOn: rowDrag?.drop?.id ?? (linkDrag?.ok ? linkDrag.to : null),
    onLinkDown: stable.linkDown,
    onDepMenu: stable.depMenu,
    onQuickView: stable.quickView,
    onOpenIssue: DEMO || (!o.urlOf && ![...projectKeys].some(pk => projects.find(p => p.key === pk)?.host)) ? undefined : stable.openIssue,
    onEdit: stable.editIssue
  }

  // ガントの枠の中に重ねるもの（行のドラッグ・バーのドラッグ・予定を引くときのカーソル横の表示）
  const overlays: ReactNode = (
    <>
      {linkDrag && (
        <>
          <svg className="linkline" aria-hidden="true"><line x1={linkDrag.sx} y1={linkDrag.sy} x2={linkDrag.x} y2={linkDrag.y} className={linkDrag.ok ? 'ok' : ''} /></svg>
          <div className={`dragpill ${linkDrag.to && !linkDrag.ok ? 'ng' : ''}`} style={{ left: linkDrag.x + 16, top: Math.max(48, linkDrag.y - 44) }}>
            <b>{linkDrag.label}</b>
            <span className="dim">Esc やめる</span>
          </div>
        </>
      )}
      {rowDrag && (
        <>
          <div className="rowghost" style={{ left: rowDrag.x + 14, top: rowDrag.y + 10 }}>
            <span className="key">{rowDrag.grab.key}</span>
            {rowDrag.grab.summary}
            {rowDrag.keys.length > 1 ? <span className="nm">ほか{rowDrag.keys.length - 1}件</span> : rowDrag.grab.assignee && <span className="nm">{names.get(rowDrag.grab.assignee)}</span>}
          </div>
          {rowDrag.drop && (
            <div className="dragpill" style={{ left: rowDrag.x + 16, top: Math.max(48, rowDrag.y - 44) }}>
              <b>{rowDrag.drop.label}</b>
              <span className="dim">Esc やめる</span>
            </div>
          )}
        </>
      )}
      {drag && pill && <DragPill key={drag.edge} drag={drag} items={dragItems} now={after?.get(drag.grab.key) ?? null} x={pill.x} y={pill.y} />}
      {drawing && drawPill && (() => {
        const a = Math.min(drawing.a, drawing.b), b = Math.max(drawing.a, drawing.b)
        const wd = (d: Day) => '日月火水木金土'[dow(d)]
        return (
          <div className="dragpill" style={{ left: drawPill.x + 16, top: Math.max(48, drawPill.y - 44) }}>
            <b>{fmtMD(a)}（{wd(a)}）〜 {fmtMD(b)}（{wd(b)}）</b>
            <span className="dim">{bizDays(a, b)}営業日</span>
          </div>
        )
      })()}
    </>
  )

  // 画面の上に出すもの（操作のヒント・保存中・トースト・操作バー・選択肢・右クリック・詳細とコメント・編集・追加）
  const pickData = pick ? dataFor(pick.keys[0]) : null
  const menuData = rowMenu ? dataFor(rowMenu.keys[0]) : null
  const editData = editFor ? dataFor(editFor) : null
  const addData = adding ? dataByProject.get(adding.projectKey) ?? null : null
  const peekIssue = peek ? rawByKey.get(peek.key) : undefined
  // 選択中の操作バー（出ているときはトーストをその上へ）
  const showBar = selKeys.length > 0 && !drag && !rowDrag && !adding && !linkDrag
  // 操作バーのリストの属性：選んだ課題のどれかの種別で使う属性だけ
  const barData = showBar && selProjects.size === 1 ? dataFor(selKeys[0]) : null
  const barFields = barData ? barData.fields.filter(f => isListField(f) && f.items?.length && pickOf(selKeys).some(i => fieldApplies(f, i, barData.meta.types))) : []
  const layers: ReactNode = (
    <>
      {drag && (
        <div className="hintbar">
          <span><kbd>Shift</kbd>暦日で動かす</span>
          <span><kbd>Alt</kbd>選択した課題だけ（子・後続は動かさない）</span>
          <span><kbd>Esc</kbd>やめる</span>
          <span><kbd>←</kbd><kbd>→</kbd>選択中を1日ずつ</span>
        </div>
      )}
      {save && !drag && <SaveToast save={save} onRetry={() => useData.getState().retryFailed()} onClose={() => useData.getState().dismissFailed()} />}
      {toast && !drag && (!save?.running || toast.err) && (
        <div key={toast.id} className={`toast ${save || showBar ? 'up' : ''}`} role="status" onMouseEnter={() => setToastHold(true)} onMouseLeave={() => setToastHold(false)}>
          {toast.err ? <span className="ngc"><i className="ti ti-exclamation-mark" /></span> : <span className="okc"><i className="ti ti-check" /></span>}
          {toast.text}
          {(toast.undo || toast.undoFn) && <button type="button" onClick={undo}>取り消し</button>}
          {toast.file && (
            <>
              <button type="button" onClick={() => void window.bpm?.openFile(toast.file!)}>開く</button>
              <button type="button" className="dim" onClick={() => void window.bpm?.showFile(toast.file!)}>フォルダを表示</button>
            </>
          )}
        </div>
      )}
      {showBar && (
        <ActionBar count={selKeys.length} open={pick && pick.above ? pick.kind : null} fields={barFields} projects={selProjects.size} onClear={() => o.setSelected(new Set())} onOpen={(k, el) => {
          if (pick?.above && pick.kind === k) return setPick(null)
          const bar = el.parentElement!.getBoundingClientRect(), r = el.getBoundingClientRect()
          setPick({ kind: k, keys: selKeys, x: r.left, y: bar.top - 8, anchor: el, above: true })
        }} />
      )}
      {depMenu && (
        <Menu x={depMenu.x} y={depMenu.y} onClose={() => setDepMenu(null)}>
          <MenuItem icon="unlink" onClick={() => { unlink(depMenu.pred, depMenu.succ); setDepMenu(null) }}>{depMenu.pred} → {depMenu.succ} の矢印を外す</MenuItem>
        </Menu>
      )}
      {pick && pickData && (
        <ValuePicker kind={pick.kind} x={pick.x} y={pick.y} anchor={pick.anchor} above={pick.above} targets={pickOf(pick.keys)} data={pickData}
          onPick={v => { applyPick(pick.kind, pick.keys, v); closePick() }} onClose={closePick} />
      )}
      {rowMenu && menuData && (
        <RowMenu x={rowMenu.x} y={rowMenu.y} targets={pickOf(rowMenu.keys)} data={menuData}
          canOpen={rowMenu.keys.length === 1 && !!urlOf(rowMenu.keys[0])}
          onOpen={() => { const u = urlOf(rowMenu.keys[0]); if (u) window.open(u); closeRowMenu() }}
          onPick={(k, v) => { applyPick(k, rowMenu.keys, v); closeRowMenu() }}
          onUnlinkPred={hasPredField(projectOf(rowMenu.keys[0])) ? (ts, k) => { unlinkPreds(ts, k); closeRowMenu() } : undefined}
          onEdit={() => { setEditFor(rowMenu.keys[0]); closeRowMenu() }}
          onPerson={o.onPerson ? name => { o.onPerson!(name); closeRowMenu() } : undefined}
          onDetail={is => openPeek({ key: is.key, x: rowMenu.x, y: rowMenu.y })}
          // 登録外のプロジェクトには課題を足さない（足した課題を出す先がないため）
          onAddChild={projects.some(p => p.key === projectOf(rowMenu.keys[0])) ? is => { setAdding({ projectKey: is.projectKey, initial: { parentKey: is.key, milestoneId: is.milestoneId ?? null }, custom: customOfIssue(is) }); closeRowMenu() } : undefined}
          onDuplicate={projects.some(p => p.key === projectOf(rowMenu.keys[0])) ? is => {
            const m = dataByProject.get(is.projectKey)?.meta
            const typeId = m?.types.find(t => t.name === is.issueType)?.id ?? m?.types[0]?.id ?? 0
            setAdding({
              projectKey: is.projectKey,
              initial: {
                summary: is.summary,
                typeId,
                priority: is.priority ?? '中',
                assignee: is.assignee,
                milestoneId: is.milestoneId ?? null,
                parentKey: is.parentKey ?? null,
                start: is.start,
                due: is.due,
                estimatedHours: is.estimatedHours
              },
              custom: customOfIssue(is)
            })
            closeRowMenu()
          } : undefined}
          onFit={(is, sp) => { editIssues([{ key: is.key, start: sp.start, due: sp.due }], `${is.key} の予定を子の予定に合わせました`); closeRowMenu() }}
          onClose={closeRowMenu} />
      )}
      {peek && peekIssue && (
        <IssuePeek x={peek.x} y={peek.y} above={peek.above} issue={peekIssue} onClose={closePeek}
          onEdit={dataFor(peek.key) && !lockOf(peek.key) ? () => setEditFor(peek.key) : undefined}
          onOpen={urlOf(peek.key) ? () => window.open(urlOf(peek.key)!) : undefined} />
      )}
      {editFor && editData && rawByKey.get(editFor) && (
        <EditIssueDialog key={editFor} issueKey={editFor} data={editData} onClose={closeEdit}
          onSaved={k => setToast({ id: Date.now(), text: `${k} を保存しました` })}
          onOpenBacklog={urlOf(editFor) ? () => window.open(urlOf(editFor)!) : undefined} />
      )}
      {adding && addData && (
        <AddIssueDialog projectName={projects.find(p => p.key === adding.projectKey)?.name ?? adding.projectKey} projectKey={adding.projectKey} data={addData}
          initial={adding.initial} initialCustom={adding.custom} onSubmit={addIssue} onCancel={closeAdd} />
      )}
    </>
  )

  return {
    body,
    overlays,
    layers,
    /** バーか行をドラッグしている */
    dragging: !!drag || !!rowDrag,
    setToast,
    /** プロジェクトの選択肢（読み込めていなければ null） */
    dataOf: (pk: string) => dataByProject.get(pk) ?? null,
    openAdd: (projectKey: string, initial: Partial<Draft> = {}) => setAdding({ projectKey, initial }),
    openEdit: (key: string) => setEditFor(key),
    adding: !!adding,
    /** 変える（トーストの取り消し付き）。AI相談の提案の反映にも使う */
    editIssues,
    /** 変えられない理由（変えられるなら null） */
    lockOf
  }
}

/**
 * ドラッグ中の表示。移動「+3営業日 12/14 → 12/17 3件 ＋ 後続1件」、端「期限 12/15 → 12/17 +2営業日」。
 * 置き場所はモックどおり：移動はゴーストの群れの上、端のドラッグは伸ばしているバーの横。
 * ゴーストが画面外のときはカーソルの右上。now：つかんだ課題の動かした後（親は子から計算したもの）
 */
function DragPill({ drag, items, now, x, y }: { drag: { grab: Issue; edge: Edge; n: number; unit: Unit }; items: ShiftItem[]; now: Pick<Issue, 'start' | 'due'> | null; x: number; y: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  // 描いたゴーストの位置を測って置く（毎回測るが、位置が変わったときだけ更新）
  useLayoutEffect(() => {
    const el = ref.current!, wrap = el.parentElement!, wr = wrap.getBoundingClientRect()
    const pw = el.offsetWidth, ph = el.offsetHeight
    const hdh = wrap.querySelector<HTMLElement>('.hd')?.offsetHeight ?? 44
    const seen = (r: DOMRect) => r.bottom > wr.top + hdh && r.top < wr.bottom && r.right > wr.left && r.left < wr.right
    let left = x + 16, top = y - 44
    if (drag.edge !== 'move') {
      const r = wrap.querySelector('.gbody .rsz')?.getBoundingClientRect()
      if (r && seen(r)) {
        top = r.top + r.height / 2 - wr.top - ph / 2
        left = drag.edge === 'end' ? r.right - wr.left + 11 : r.left - wr.left - 11 - pw
      }
    } else {
      const gs = [...wrap.querySelectorAll('.gbody .ghost')].map(g => g.getBoundingClientRect()).filter(seen)
      if (gs.length) {
        top = Math.min(...gs.map(r => r.top)) - wr.top - ph - 8
        // 上に場所がなければ群れの下に出す
        if (top < 48) top = Math.max(...gs.map(r => r.bottom)) - wr.top + 8
      }
    }
    left = Math.max(4, Math.min(left, wr.width - pw - 4))
    top = Math.max(48, Math.min(top, wr.height - ph - 4))
    setPos(p => (p && p.left === left && p.top === top ? p : { left, top }))
  })
  const g = drag.grab
  const to = now ?? items.find(c => c.key === g.key) ?? g
  const md = (iso: string | null) => (iso ? fmtMD(toDay(iso)) : '')
  const count = fmtCount(items)
  const style = { left: pos?.left ?? x, top: pos?.top ?? y, visibility: pos ? undefined : ('hidden' as const) }
  if (drag.edge === 'move') {
    const a = g.start ?? g.due, b = to.start ?? to.due
    return (
      <div ref={ref} className="dragpill" style={style}>
        <b>{fmtAmount(drag.n, drag.unit)}</b>
        <span>{md(a)} → {md(b)}</span>
        {count && <span className="dim">{count}</span>}
      </div>
    )
  }
  const label = drag.edge === 'start' ? '開始' : '期限'
  return (
    <div ref={ref} className="dragpill" style={style}>
      <b>{label} {md(drag.edge === 'start' ? g.start : g.due)} → {md(drag.edge === 'start' ? to.start : to.due)}</b>
      <span className="dim">{fmtAmount(drag.n, drag.unit)}{count && `　${count}`}</span>
    </div>
  )
}

/** 表示用の課題（親は子から計算した日付）。子は条件で絞る前のプロジェクトの課題から探す */
export const useShownIssues = (issues: Issue[]) => useMemo(() => rollupParents(issues), [issues])

