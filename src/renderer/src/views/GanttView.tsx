// プロジェクトのガント（ツールバー・条件バー・ミニマップ・時間軸＋課題の行とバー）
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TopBar, Seg, Btn } from '../components/parts.tsx'
import { TimeHeader } from '../components/TimeHeader.tsx'
import { Minimap } from '../components/Minimap.tsx'
import { Legend } from '../components/Legend.tsx'
import { GanttBody, type Col, type DragPreview } from '../components/GanttBody.tsx'
import { Menu, MenuItem } from '../components/Menu.tsx'
import { useUi, DEFAULT_GANTT, type FilterId } from '../store/ui.ts'
import { refresh, today, useData, useIssues } from '../store/data.ts'
import { MAC, SIM, keyLabel, modKey } from '../store/mode.ts'
import { Blank, LoadError, SaveToast, SkeletonRows, StaleBanner } from '../components/states.tsx'
import { type Day, dow, fmtMD, fmtYMD, isValidDay, mondayOf, toDay, toIso } from '../lib/date.ts'
import { PPD, ZOOMS, ZOOM_LABEL, fitZoom, fullRange, includeDay, presets, type Range, type Zoom } from '../lib/timeline.ts'
import { buildRows, SORT_LABEL, type Filters } from '../lib/tree.ts'
import { shortNames } from '../lib/names.ts'
import { planSpan } from '../lib/bars.ts'
import { CHECK_W, COL_DEFS, NAME_MAX, NAME_MIN, NAME_W, visibleCols } from '../lib/columns.ts'
import { amount, doneMessage, fmtAmount, fmtCount, planShift, type DateChange, type Edge, type ShiftItem, type Unit } from '../lib/shift.ts'
import type { Issue, StatusName } from '../lib/types.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { ExcelDialog, ExportMenu, baseName } from '../components/Export.tsx'
import { sheetRange, sheetRows } from '../lib/report.ts'
import { buildXlsx } from '../lib/excel.ts'
import { snapshotHtml } from '../lib/snapshot.ts'
import { fetchedText } from '../lib/backlog.ts'

const WEEK = ['日', '月', '火', '水', '木', '金', '土']
const ALL_STATUS: StatusName[] = ['未対応', '処理中', '処理済み', '完了']

/** 条件チップの表示（担当者は短い名前、状態は「完了以外」などにまとめる） */
function chips(f: Filters, names: Map<string, string>): { id: FilterId; label: string; value: string }[] {
  const out: { id: FilterId; label: string; value: string }[] = []
  if (f.assignees) out.push({ id: 'assignee', label: '担当者', value: f.assignees.map(a => names.get(a) ?? a).join(', ') })
  if (f.statuses) {
    const rest = ALL_STATUS.filter(s => s !== '完了')
    const base = f.statuses.length === rest.length && rest.every(s => f.statuses!.includes(s)) ? '完了以外' : f.statuses.join(', ')
    out.push({ id: 'status', label: '状態', value: base + (f.doneThisWeek ? ' + 完了(今週)' : '') })
  }
  if (f.sort) out.push({ id: 'sort', label: 'ソート', value: `${SORT_LABEL[f.sort.key]} ${f.sort.asc ? '↑' : '↓'}` })
  return out
}

export function GanttView({ projectKey }: { projectKey: string }) {
  const ui = useUi()
  const project = useData(s => s.projects.find(p => p.key === projectKey))!
  // 自分（担当の条件「自分」）はそのプロジェクトのスペースのAPIキーの持ち主
  const me = useData(s => (s.spaces.find(x => x.host === project.host) ?? s.spaces[0])?.userName ?? '')
  // 読み込み状態。再取得に失敗して前回の内容を出しているあいだは編集しない
  const ld = useData(s => s.load[projectKey])
  const save = useData(s => s.save)
  const readOnly = ld?.state !== 'ok' || !!ld.error
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  const prefs = ui.gantt[projectKey] ?? DEFAULT_GANTT
  // 保存値が壊れていても固まらないよう、読むときに検査して既定値に戻す
  const zoom: Zoom = ZOOMS.includes(prefs.zoom) ? prefs.zoom : 'week'
  const ppd = PPD[zoom]
  const saved = prefs.origin ? toDay(prefs.origin) : NaN
  const origin = isValidDay(saved) ? saved : mondayOf(today)

  // 表の列（チェック・キー・件名・選んだ列）。たたむとキーと件名だけ
  const nameW = Number.isFinite(ui.nameWidth) ? Math.min(NAME_MAX, Math.max(NAME_MIN, ui.nameWidth)) : NAME_W
  const cols = useMemo<Col[]>(() => {
    const vis = visibleCols(ui.columns, ui.folded)
    const out: Col[] = [{ id: 'check', label: '', width: CHECK_W }]
    if (vis.includes('key')) out.push({ id: 'key', label: 'キー', width: COL_DEFS[0].width })
    out.push({ id: 'name', label: '件名', width: nameW })
    for (const d of COL_DEFS) if (d.id !== 'key' && vis.includes(d.id)) out.push({ id: d.id, label: d.label, width: d.width })
    return out
  }, [ui.columns, ui.folded, nameW])
  /** 表の幅（列の合計＋右側の区切り線1px） */
  const TABLE_W = cols.reduce((a, c) => a + c.width, 0) + 1
  // スクロールやホイールの処理（一度だけ登録）から今の幅を読むため
  const tableRef = useRef(TABLE_W)
  tableRef.current = TABLE_W

  const allIssues = useIssues(s => s.issues)
  const issues = useMemo(() => allIssues.filter(i => i.projectKey === projectKey), [allIssues, projectKey])
  const allMilestones = useData(s => s.milestones)
  const milestones = useMemo(() => allMilestones.filter(m => m.projectKey === projectKey), [allMilestones, projectKey])
  const scroller = useRef<HTMLDivElement>(null)
  // left/top：スクロール位置、width：時間軸部分の幅、height：見えている高さ
  const [view, setView] = useState({ left: 0, top: 0, width: 0, height: 0 })
  // range：全期間（ミニマップ用）。axis：描画する時間軸。
  // 全期間が画面より短いときは右端まで延ばし、起点を左端に置けるよう起点から画面幅ぶんは必ず確保する
  // 範囲プリセットで選んだ範囲（時間軸の外でも左端に合わせられるよう、軸をその範囲まで広げる）
  const [shown, setShown] = useState<{ r: Range } | null>(null)
  const range = useMemo(() => {
    let r = includeDay(fullRange(issues, milestones, today), origin)
    if (shown) r = includeDay(includeDay(r, shown.r.start), shown.r.end)
    return r
  }, [issues, milestones, origin, shown])
  const axis = useMemo(() => {
    const days = Math.floor(view.width / ppd)
    return { start: range.start, end: Math.max(range.end, range.start + days - 1, origin + days - 1, shown ? shown.r.start + days - 1 : -Infinity) }
  }, [range, origin, view.width, ppd, shown])
  const tw = (axis.end - axis.start + 1) * ppd
  // 日程を動かして全体の範囲の左端が変わっても、見ている位置がずれないようにする
  // （起点・範囲プリセットでの位置合わせは、この後の処理で上書きされる）
  const prevStart = useRef(range.start)
  useLayoutEffect(() => {
    const el = scroller.current, d = prevStart.current - range.start
    prevStart.current = range.start
    if (el && d) el.scrollLeft += d * ppd
  }, [range.start])
  /** バーをドラッグ中（ズームなど他の操作を止める） */
  const dragRef = useRef(false)
  // スクロールのたびに描き直さないよう、1フレームに1回だけ、値が変わったときだけ反映する
  const frame = useRef(0)
  const sync = () => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const el = scroller.current
      if (!el) return
      const v = { left: el.scrollLeft, top: el.scrollTop, width: el.clientWidth - tableRef.current, height: el.clientHeight }
      setView(o => (o.left === v.left && o.top === v.top && o.width === v.width && o.height === v.height ? o : v))
    })
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  // 表の幅が変わったら時間軸の幅も測り直す
  useEffect(sync, [TABLE_W])

  // 起点を左端に表示（プロジェクト切替・起点変更時）
  const toDayLeft = (d: number) => {
    const el = scroller.current
    if (el) el.scrollLeft = (d - range.start) * ppd
  }
  // 初回は表示幅が測れて時間軸が延びてから合わせ直す
  const widthReady = view.width > 0
  useLayoutEffect(() => {
    toDayLeft(origin)
    sync()
  }, [projectKey, prefs.origin, widthReady])

  // ズーム変更時は基準の日（今日が見えていれば今日、なければ左端）の画面上の位置を保つ
  const anchor = useRef<{ day: number; offset: number } | null>(null)
  const changeZoom = (z: Zoom, at?: { day: number; offset: number }) => {
    if (z === zoom) return
    const el = scroller.current!
    const leftDay = range.start + el.scrollLeft / ppd
    const visibleDays = (el.clientWidth - TABLE_W) / ppd
    anchor.current = at ?? (today >= leftDay && today <= leftDay + visibleDays
      ? { day: today + 0.5, offset: (today + 0.5 - leftDay) * ppd }
      : { day: leftDay, offset: 0 })
    ui.setGantt(projectKey, { zoom: z })
  }
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && anchor.current) {
      el.scrollLeft = (anchor.current.day - range.start) * ppd - anchor.current.offset
      anchor.current = null
    }
    sync()
  }, [zoom])

  // Ctrl＋ホイールで段階ズーム（カーソル位置の日を保つ）。
  // トラックパッド等の細かい量が続けて届いても一気に飛ばないよう、量をためて100ごとに1段進める
  const zoomRef = useRef({ zoom, changeZoom, ppd, start: range.start })
  zoomRef.current = { zoom, changeZoom, ppd, start: range.start }
  useEffect(() => {
    const el = scroller.current!
    let acc = 0
    const onWheel = (e: WheelEvent) => {
      // Macはトラックパッドのピンチ（ctrlKeyとして届く）とCommand＋ホイールの両方で受ける
      if (!e.ctrlKey && !(MAC && e.metaKey)) return
      e.preventDefault()
      if (dragRef.current) return
      acc += e.deltaY
      if (Math.abs(acc) < 100) return
      const dir = acc > 0 ? 1 : -1
      acc = 0
      const { zoom, changeZoom, ppd, start } = zoomRef.current
      const i = ZOOMS.indexOf(zoom) + dir
      if (i < 0 || i >= ZOOMS.length) return
      const offset = e.clientX - el.getBoundingClientRect().left - tableRef.current
      if (offset < 0) return
      changeZoom(ZOOMS[i], { day: start + (el.scrollLeft + offset) / ppd, offset })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => {
      el.removeEventListener('wheel', onWheel)
      ro.disconnect()
    }
  }, [])

  // 行（ツリー・フィルタ・ソート）
  const collapsed = useMemo(() => new Set(prefs.collapsed ?? []), [prefs.collapsed])
  const rows = useMemo(
    () => buildRows(issues, milestones, ui.filters, { flat: ui.flat, collapsed, today, me }),
    [issues, milestones, ui.filters, ui.flat, collapsed, me]
  )
  // 短い名前は全プロジェクトの担当者で決める（プロジェクトを切り替えても同じ人は同じ表記）
  const names = useMemo(() => shortNames(allIssues.flatMap(i => (i.assignee ? [i.assignee] : []))), [allIssues])
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const toggleSelect = (key: string) => setSelected(s => {
    const n = new Set(s)
    if (n.has(key)) n.delete(key)
    else n.add(key)
    return n
  })

  // 指定日以降に始まる課題をまとめて選ぶ（時間軸ヘッダの右クリック）
  const selectFrom = (d: Day) =>
    setSelected(new Set(rows.flatMap(r => (r.kind === 'issue' && (planSpan(r.issue)?.start ?? -Infinity) >= d ? [r.issue.key] : []))))

  // 今日へ：今日を左から4分の1あたりに出す
  const goToday = () => {
    const el = scroller.current
    if (el) el.scrollLeft = (today - range.start) * ppd - (el.clientWidth - TABLE_W) / 4
  }
  // 範囲プリセット：その範囲がちょうど収まる表示単位にして左端に合わせる
  const showRange = (r: Range) => {
    const el = scroller.current!
    const z = fitZoom(r, el.clientWidth - TABLE_W)
    if (z !== zoom) ui.setGantt(projectKey, { zoom: z })
    pendingRange.current = r
    setShown({ r })
  }
  // 軸が広がり、表示単位が変わってから一度だけ左端を合わせる（その後のズーム変更では動かさない）
  const pendingRange = useRef<Range | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current, r = pendingRange.current
    if (!el || !r) return
    pendingRange.current = null
    el.scrollLeft = (r.start - range.start) * ppd
    sync()
  }, [shown, zoom])
  const presetList = useMemo(() => presets(today, milestones, range), [milestones, range])

  // 開いているメニュー（列・範囲・時間軸ヘッダの右クリック）
  type MenuState = { kind: 'cols' | 'range'; x: number; y: number; anchor: HTMLElement } | { kind: 'day'; x: number; y: number; day: Day }
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const run = (f: () => void) => () => { setMenu(null); f() }
  const onHeaderMenu = (e: React.MouseEvent) => {
    const el = scroller.current!
    const x = e.clientX - el.getBoundingClientRect().left - TABLE_W
    if (x < 0) return
    e.preventDefault()
    setMenu({ kind: 'day', x: e.clientX + 4, y: e.clientY + 4, day: range.start + Math.floor((x + el.scrollLeft) / ppd) })
  }

  // 表をたたむ（Ctrl+\、MacはCommand+\）。日本語キーボードの「¥」「ろ」の位置も受け付ける
  const foldRef = useRef(ui.folded)
  foldRef.current = ui.folded
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!modKey(e) || e.altKey || e.repeat) return
      if (e.key === '\\' || e.key === '¥' || e.code === 'Backslash' || e.code === 'IntlYen' || e.code === 'IntlRo') {
        e.preventDefault()
        useUi.getState().setFolded(!foldRef.current)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  // 表とガントの境目のドラッグで件名列の幅を変える
  const [dragging, setDragging] = useState(false)
  // ドラッグ中に画面が切り替わっても、後始末（リスナとカーソル）を残さない
  const endDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => endDrag.current?.(), [])
  const onSplitDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    // 文字の選択が始まらないようにし、動きはウィンドウ全体で受ける（境目から外れても追従する）
    e.preventDefault()
    const x0 = e.clientX, w0 = nameW
    setDragging(true)
    document.body.style.cursor = 'col-resize'
    const move = (ev: PointerEvent) => useUi.getState().setNameWidth(w0 + ev.clientX - x0)
    const up = () => {
      endDrag.current = null
      setDragging(false)
      document.body.style.cursor = ''
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      removeEventListener('blur', up)
    }
    endDrag.current = up
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
    addEventListener('blur', up)
  }
  const msNames = useMemo(() => new Map(milestones.map(m => [m.id, m.name])), [milestones])

  // ───── 日程の変更（バーのドラッグ・←→キー）。変えたらトーストを出し、「取り消し」で元の日付に戻す ─────
  const byKey = useMemo(() => new Map(issues.map(i => [i.key, i])), [issues])
  type Toast = { id: number; text: string; undo?: DateChange[]; file?: string; err?: boolean }
  // 撮影用（?sim=export-done）：出力できたところ
  const [toast, setToast] = useState<Toast | null>(SIM === 'export-done' ? { id: 1, text: `${project.name}_ガント_${toIso(today).replaceAll('-', '')}.xlsx を保存しました`, file: '-' } : null)
  // マウスを乗せている間は消さない（取り消しを押そうとしている途中で消えないように）
  const [toastHold, setToastHold] = useState(false)
  useEffect(() => {
    // 保存中は数えない（保存が終わってから取り消しを押せるように）
    if (!toast || toastHold || save?.running) return
    const t = setTimeout(() => setToast(null), toast.undo || toast.file ? 8000 : 3000)
    return () => clearTimeout(t)
  }, [toast, toastHold, save?.running])
  // ←→キーを続けて押したときは、1つのトースト（取り消しで最初の日付に戻る）にまとめる
  const nudgeRef = useRef<{ sig: string; total: number; toastId: number } | null>(null)
  const apply = (keys: string[], edge: Edge, n: number, unit: Unit, alone: boolean, nudge?: string) => {
    // 押した時点ではなく、反映する時点の課題で計算する（再取得で変わっていても古い値で上書きしない）
    const cur = useIssues.getState().issues.filter(i => i.projectKey === projectKey)
    const curByKey = new Map(cur.map(i => [i.key, i]))
    const items = planShift(cur, keys, edge, n, unit, alone)
    if (!items.length || readOnlyRef.current) return
    const prev = nudge && nudgeRef.current?.sig === nudge && toast?.id === nudgeRef.current.toastId ? toast : null
    const before = new Map((prev?.undo ?? []).map(c => [c.key, c]))
    for (const c of items) if (!before.has(c.key)) before.set(c.key, { key: c.key, start: curByKey.get(c.key)!.start, due: curByKey.get(c.key)!.due })
    useData.getState().writeDates(items)
    const total = prev ? nudgeRef.current!.total + n : n
    const id = prev ? prev.id : Date.now()
    nudgeRef.current = nudge ? { sig: nudge, total, toastId: id } : null
    setToast({ id, text: doneMessage(items, edge, total, unit), undo: [...before.values()] })
  }
  // 保存に失敗したら、続けて押した分のまとめをやめる（失敗した移動を数えたり、取り消しで戻したりしない）
  const failedCount = save?.failed.length ?? 0
  useEffect(() => {
    if (!failedCount) return
    nudgeRef.current = null
    setToast(null)
  }, [failedCount])
  const undo = () => {
    if (!toast?.undo) return
    useData.getState().writeDates(toast.undo)
    nudgeRef.current = null
    setToast({ id: Date.now(), text: '元に戻しました' })
  }

  // ドラッグ中の状態（動かす量が変わったときだけ更新）と、カーソル横の表示の位置
  type Drag = { grab: Issue; keys: string[]; edge: Edge; n: number; unit: Unit; alone: boolean }
  const [drag, setDrag] = useState<Drag | null>(null)
  const [pill, setPill] = useState<{ x: number; y: number } | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const endBarDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => endBarDrag.current?.(), [])
  const dragItems = useMemo(() => (drag ? planShift(issues, drag.keys, drag.edge, drag.n, drag.unit, drag.alone) : []), [drag, issues])
  const preview = useMemo<DragPreview | null>(() => {
    if (!drag) return null
    const items: DragPreview['items'] = new Map()
    for (const c of dragItems) {
      const sp = planSpan({ ...byKey.get(c.key)!, start: c.start, due: c.due })
      if (sp) items.set(c.key, { kind: c.kind, ...sp })
    }
    return { edge: drag.edge, items }
  }, [drag, dragItems, byKey])

  const onBarDown = (e: React.PointerEvent, is: Issue, edge: Edge) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || readOnlyRef.current) return
    // 文字の選択が始まらないようにし、動きはウィンドウ全体で受ける
    e.preventDefault()
    // 離したことが届かなかった前回のドラッグが残っていれば片付ける
    endBarDrag.current?.()
    const el = scroller.current!, wrap = wrapRef.current!
    const ps = planSpan(is)!
    // 動かす量を数える基準の日（つかんだ側の端）
    const ref = edge === 'end' ? ps.end : ps.start
    // 選択中の課題をつかんだら選択中の全件、そうでなければその課題だけ
    const keys = selected.has(is.key) ? issues.filter(i => selected.has(i.key)).map(i => i.key) : [is.key]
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
      const r = el.getBoundingClientRect(), L = r.left + tableRef.current
      const v = cx < L + 40 ? -Math.ceil((L + 40 - cx) / 4) : cx > r.right - 40 ? Math.ceil((cx - r.right + 40) / 4) : 0
      if (!v) return
      const before = el.scrollLeft
      el.scrollLeft += v
      if (el.scrollLeft !== before) update()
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
      if (ev.button === 0) end(true)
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

  // ガント本体に渡す関数は毎回同じものにし、ドラッグ中にカーソル横の表示だけが動くときは本体を描き直さない
  const latest = useRef({ toggleSelect, onBarDown, toggleCollapse: (id: string) => ui.toggleCollapsed(projectKey, id) })
  latest.current = { toggleSelect, onBarDown, toggleCollapse: (id: string) => ui.toggleCollapsed(projectKey, id) }
  const stable = useMemo(() => ({
    toggleSelect: (k: string) => latest.current.toggleSelect(k),
    toggleCollapse: (id: string) => latest.current.toggleCollapse(id),
    barDown: (e: React.PointerEvent, is: Issue, edge: Edge) => latest.current.onBarDown(e, is, edge)
  }), [])

  // ←→キーで選択中を1営業日ずつ（Shift＋←→で1週間＝5営業日）。Alt なら選択した課題だけ
  const nudgeKey = useRef({ selected, issues, apply, menuOpen: !!menu })
  nudgeKey.current = { selected, issues, apply, menuOpen: !!menu }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.ctrlKey || e.metaKey || dragRef.current) return
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return
      const { selected, issues, apply, menuOpen } = nudgeKey.current
      if (menuOpen) return
      const keys = issues.filter(i => selected.has(i.key) && (i.start || i.due)).map(i => i.key)
      if (!keys.length) return
      e.preventDefault()
      apply(keys, 'move', (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 5 : 1), 'biz', e.altKey, `${keys.join()}|${e.altKey}`)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  // 入力途中の年（例：0002年）などは保存しない
  const setOrigin = (iso: string) => {
    const d = toDay(iso)
    if (isValidDay(d)) ui.setGantt(projectKey, { origin: toIso(d) })
  }

  const failed = useMemo(() => new Set(save?.failed.map(f => f.key)), [save])
  const toSettings = () => ui.setScreen({ kind: 'settings' })

  // 表示できる内容がない（APIキー・権限・通信の失敗）：ツールバーも出さず案内だけ
  // ───── 出力 ─────
  const [outMenu, setOutMenu] = useState<HTMLElement | null>(null)
  /** Excelダイアログ（開いたときの対象の課題） */
  const [xlList, setXlList] = useState<Issue[] | null>(null)
  const closeXl = useCallback(() => setXlList(null), [])
  const fileBase = `${project.name}_ガント_${toIso(today).replaceAll('-', '')}`
  /** 出力する課題：今の表示条件に合うもの（たたんでいる子も含める） */
  const exportIssues = () => buildRows(issues, milestones, ui.filters, { flat: true, collapsed: new Set(), today, me }).flatMap(r => (r.kind === 'issue' ? [r.issue] : []))
  const onSaved = (path: string | null) => {
    if (path) setToast({ id: Date.now(), text: `${baseName(path)} を保存しました`, file: path })
  }
  /** 出力の失敗（ファイルを開いたまま上書きしたなど）は知らせる */
  const guard = (f: () => Promise<void>) => () => void f().catch(() => setToast({ id: Date.now(), text: '保存できませんでした。同じ名前のファイルを開いていれば閉じて、もう一度試してください', err: true }))
  const exportHtml = async () => {
    // 保存はアプリの中だけ（比較用のブラウザ表示ではメニューまで）
    if (!window.bpm) return
    const all = { left: 0, top: 0, width: tw, height: 1e7 }
    const body = renderToStaticMarkup(
      <>
        <div className="gwrap">
          <div className="grid gscroll">
            <div className="hd" style={{ width: Math.floor(TABLE_W + tw) }}>
              <div className="cols">{cols.map(c => <div key={c.id} className="c" style={{ width: c.width }}>{c.id === 'check' ? null : c.label}</div>)}</div>
              <TimeHeader range={axis} zoom={zoom} today={today} width={Math.floor(tw)} />
            </div>
            <GanttBody rows={rows} cols={cols} tableW={TABLE_W} axis={axis} zoom={zoom} today={today} view={all} overlay={ui.overlay} showForecast={ui.forecast}
              names={names} msNames={msNames} selected={new Set()} onToggleSelect={() => {}} onToggleCollapse={() => {}} drag={null} onBarDown={() => {}} />
          </div>
        </div>
        <Legend forecast={ui.forecast} dates={!ui.folded && (ui.columns.includes('start') || ui.columns.includes('end'))} />
      </>
    )
    const html = await snapshotHtml({
      title: project.name,
      sub: 'ガント',
      color: project.color,
      meta: [project.host ?? '', fetchedText(ld?.fetchedAt), `Backlog PM ${__APP_VERSION__} で出力`].filter(Boolean),
      cond: chips(ui.filters, names).map(c => `${c.label}：${c.value}`),
      note: `表示：${ZOOM_LABEL[zoom]}`
    }, body, view.left)
    onSaved(await window.bpm!.saveFile(fileBase, 'html', html))
  }
  const exportExcel = async () => {
    const list = xlList
    setXlList(null)
    if (!window.bpm || !list) return
    const data = await buildXlsx(project.name, list, ui.excelCols, today)
    onSaved(await window.bpm!.saveFile(fileBase, 'xlsx', data))
  }

  if (ld?.state === 'error' && ld.error)
    return (
      <main className="main">
        <TopBar title={project.name} sub="ガント" />
        <LoadError error={ld.error} host={project.host ?? ''} onSettings={toSettings} onRetry={() => void refresh('full', projectKey)} />
      </main>
    )
  const loading = !ld || ld.state === 'loading'

  return (
    <main className="main">
      <TopBar title={project.name} sub="ガント">
        <Seg items={ZOOMS.map(z => [z, ZOOM_LABEL[z]] as [Zoom, string])} value={zoom} onChange={z => changeZoom(z)} />
        <Seg items={[['2', '2段'], ['o', '重ね']]} value={ui.overlay ? 'o' : '2'} onChange={v => ui.setOverlay(v === 'o')} />
        <label className="field" title="起点（左端の日付）。次回もここから表示">
          <i className="ti ti-calendar" />
          起点 <b>{fmtYMD(origin)}</b>
          <input
            type="date"
            min="2000-01-01"
            max="2100-12-31"
            value={toIso(origin)}
            onClick={e => {
              try { e.currentTarget.showPicker() } catch { /* 表示できない環境では通常の入力にまかせる */ }
            }}
            onChange={e => setOrigin(e.target.value)}
          />
        </label>
        <Btn icon="arrow-back-up" title="起点へ戻る" onClick={() => toDayLeft(origin)}>起点へ</Btn>
        <Btn icon="focus-2" title="今日が見える位置へ" onClick={goToday}>今日へ</Btn>
        <button
          className={`btn ${menu?.kind === 'range' ? 'on' : ''}`}
          title="範囲を選んで表示"
          onClick={e => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu(menu?.kind === 'range' ? null : { kind: 'range', x: r.left, y: r.bottom + 6, anchor: e.currentTarget })
          }}
        >
          範囲
          <i className="ti ti-chevron-down" />
        </button>
        <Btn icon={`refresh ${ld?.busy || ld?.state === 'loading' ? 'spin' : ''}`} title="Backlogから再取得" onClick={() => void refresh('full', projectKey)} />
        <button
          className={`btn ${outMenu ? 'on' : ''}`}
          disabled={loading}
          onClick={e => setOutMenu(outMenu ? null : e.currentTarget)}
        >
          <i className="ti ti-download" />
          出力
        </button>
        <Btn icon="plus" pri>課題を追加</Btn>
      </TopBar>

      <div className="bar2">
        {ui.view && (
          <>
            <span className="chip">
              <i className="ti ti-pin" style={{ color: 'var(--tx)' }} />
              <b>{ui.view}</b>
            </span>
            <span style={{ width: 1, height: 16, background: 'var(--line)', margin: '0 4px' }} />
          </>
        )}
        {chips(ui.filters, names).map(c => (
          <span key={c.id} className="chip">
            {c.label} <b>{c.value}</b>
            <i className="ti ti-x" title="条件を外す" onClick={() => ui.removeFilter(c.id)} />
          </span>
        ))}
        <span className="chip add">
          <i className="ti ti-plus" />
          条件
        </span>
        <div className="sp" />
        <Seg items={[['on', '見込みを表示'], ['off', '予定と実績のみ']]} value={ui.forecast ? 'on' : 'off'} onChange={v => ui.setForecast(v === 'on')} />
        <Seg items={[['t', 'ツリー'], ['f', 'フラット']]} value={ui.flat ? 'f' : 't'} onChange={v => ui.setFlat(v === 'f')} />
        <Btn icon="bookmark">表示を保存</Btn>
      </div>
      {ld?.error && <StaleBanner error={ld.error} fetchedAt={ld.fetchedAt} onRetry={() => void refresh('full', projectKey)} />}

      <Minimap
        range={range}
        issues={issues}
        milestones={milestones}
        today={today}
        viewStart={range.start + view.left / ppd}
        viewDays={Math.max(0, view.width) / ppd}
        onMove={d => {
          const el = scroller.current
          if (el) el.scrollLeft = (d - range.start) * ppd
        }}
        onFit={() => {
          const el = scroller.current!
          const z = fitZoom(range, el.clientWidth - TABLE_W)
          if (z === zoom) el.scrollLeft = 0
          else changeZoom(z, { day: range.start, offset: 0 })
        }}
      />

      <div className="gwrap" ref={wrapRef}>
        <div className={`grid gscroll ${ld?.error ? 'stale' : ''}`} ref={scroller} onScroll={sync}>
          <div className="hd" style={{ width: Math.floor(TABLE_W + tw) }} onContextMenu={onHeaderMenu}>
            <div className="cols">
              {cols.map(c => (
                <div key={c.id} className="c" style={{ width: c.width }}>
                  {c.id === 'check' ? (
                    <i
                      className={`ti ti-columns-3 colbtn ${menu?.kind === 'cols' ? 'on' : ''}`}
                      title="表示する列"
                      onClick={e => {
                        const g = scroller.current!.getBoundingClientRect()
                        setMenu(menu?.kind === 'cols' ? null : { kind: 'cols', x: g.left + 4, y: g.top + 40, anchor: e.currentTarget })
                      }}
                    />
                  ) : c.label}
                </div>
              ))}
              <div className="fold" title={`${ui.folded ? '表を開く' : '表をたたむ'}（${keyLabel('\\')}）`} onClick={() => ui.setFolded(!ui.folded)}>
                <i className={`ti ti-chevron-${ui.folded ? 'right' : 'left'}`} />
              </div>
            </div>
            <TimeHeader range={axis} zoom={zoom} today={today} width={Math.floor(tw)} />
          </div>
          {loading ? <SkeletonRows cols={cols} width={Math.floor(TABLE_W + tw)} />
          : !rows.length ? (
            issues.length ? (
              <Blank icon="filter-off" title="条件に合う課題はありません" action={{ icon: 'x', label: '条件をすべて外す', onClick: () => (['assignee', 'status', 'sort'] as const).forEach(id => ui.removeFilter(id)) }}>
                このプロジェクトには課題が {issues.length}件 あります。条件をゆるめると表示されます。
              </Blank>
            ) : (
              <Blank icon="list-details" title="このプロジェクトには課題がありません">Backlogで課題を追加すると、ここに出ます。</Blank>
            )
          ) : <GanttBody
            rows={rows}
            cols={cols}
            tableW={TABLE_W}
            axis={axis}
            zoom={zoom}
            today={today}
            view={view}
            overlay={ui.overlay}
            showForecast={ui.forecast}
            names={names}
            msNames={msNames}
            selected={selected}
            onToggleSelect={stable.toggleSelect}
            onToggleCollapse={stable.toggleCollapse}
            drag={preview}
            onBarDown={stable.barDown}
            failed={failed}
          />}
        </div>
        {/* 右クリックした日の列を、ヘッダの下から下端まで薄く示す */}
        {menu?.kind === 'day' && (() => {
          const left = TABLE_W + (menu.day - range.start) * ppd - view.left
          return left >= TABLE_W && <div className="markday" style={{ left, top: 44, width: Math.max(ppd, 2) }} />
        })()}
        {/* 表とガントの境目（ドラッグで件名列の幅を変える）。たたんでいるときは出さない */}
        {/* ドラッグ中、カーソル横に動かす量と件数 */}
        {drag && pill && <DragPill key={drag.edge} drag={drag} items={dragItems} x={pill.x} y={pill.y} />}
        {!ui.folded && (
          <div className={`splitter ${dragging ? 'on' : ''}`} style={{ left: TABLE_W - 1, top: 44 }} title="ドラッグで表の幅を調整" onPointerDown={onSplitDown} />
        )}
      </div>

      {menu?.kind === 'cols' && (
        <Menu x={menu.x} y={menu.y} anchor={menu.anchor} onClose={closeMenu}>
          <div className="t">表示する列</div>
          {COL_DEFS.map(d => (
            <MenuItem key={d.id} check={ui.columns.includes(d.id)} onClick={() => ui.toggleColumn(d.id)}>{d.menu}</MenuItem>
          ))}
          <div className="sep" />
          <MenuItem icon={ui.folded ? 'layout-sidebar-left-expand' : 'layout-sidebar-left-collapse'} note={keyLabel('\\')} onClick={run(() => ui.setFolded(!ui.folded))}>
            {ui.folded ? '表を開く' : '表をたたむ'}
          </MenuItem>
          <div className="t">表とガントの境目はドラッグで幅を調整</div>
        </Menu>
      )}
      {menu?.kind === 'range' && (
        <Menu x={menu.x} y={menu.y} width={236} anchor={menu.anchor} onClose={closeMenu}>
          <div className="t">この範囲がちょうど収まるよう表示</div>
          {presetList.map(p => (
            <div key={p.id}>
              {p.id === 'all' && <div className="sep" />}
              <MenuItem
                icon={{ month: 'calendar-month', quarter: 'calendar-stats', ms: 'flag', all: 'arrows-horizontal' }[p.id]}
                note={p.note}
                disabled={!p.range}
                onClick={run(() => showRange(p.range!))}
              >
                {p.label}
              </MenuItem>
            </div>
          ))}
        </Menu>
      )}
      {menu?.kind === 'day' && (
        <Menu x={menu.x} y={menu.y} width={214} onClose={closeMenu}>
          <div className="t">{fmtMD(menu.day)}（{WEEK[dow(menu.day)]}）</div>
          <MenuItem icon="arrow-bar-to-left" onClick={run(() => setOrigin(toIso(menu.day)))}>ここを起点にする</MenuItem>
          <MenuItem icon="arrow-bar-right" onClick={run(() => selectFrom(menu.day))}>この日以降を選択</MenuItem>
          <div className="sep" />
          <MenuItem icon="focus-2" onClick={run(goToday)}>今日へ</MenuItem>
        </Menu>
      )}

      {drag && (
        <div className="hintbar">
          <span><kbd>Shift</kbd>暦日で動かす</span>
          <span><kbd>Alt</kbd>選択した課題だけ（子・後続は動かさない）</span>
          <span><kbd>Esc</kbd>やめる</span>
          <span><kbd>←</kbd><kbd>→</kbd>選択中を1日ずつ</span>
        </div>
      )}
      {save && !drag ? (
        <SaveToast save={save} onRetry={() => useData.getState().retryFailed()} onClose={() => useData.getState().dismissFailed()} />
      ) : toast && !drag && (
        <div key={toast.id} className="toast" role="status" onMouseEnter={() => setToastHold(true)} onMouseLeave={() => setToastHold(false)}>
          {toast.err ? <span className="ngc"><i className="ti ti-exclamation-mark" /></span> : <span className="okc"><i className="ti ti-check" /></span>}
          {toast.text}
          {toast.undo && <button type="button" onClick={undo}>取り消し</button>}
          {toast.file && (
            <>
              <button type="button" onClick={() => void window.bpm?.openFile(toast.file!)}>開く</button>
              <button type="button" className="dim" onClick={() => void window.bpm?.showFile(toast.file!)}>フォルダを表示</button>
            </>
          )}
        </div>
      )}

      <Legend forecast={ui.forecast} dates={!ui.folded && (ui.columns.includes('start') || ui.columns.includes('end'))} />
      {outMenu && <ExportMenu anchor={outMenu} onClose={() => setOutMenu(null)} onHtml={guard(exportHtml)} onExcel={() => setXlList(exportIssues())} />}
      {xlList && (
        <ExcelDialog count={xlList.length} range={xlList.length ? sheetRange(sheetRows(xlList), today) : null} extras={ui.excelCols}
          onToggle={ui.toggleExcelCol} onCancel={closeXl} onOk={guard(exportExcel)} />
      )}
    </main>
  )
}

/**
 * ドラッグ中の表示。移動「+3営業日 12/14 → 12/17 3件 ＋ 後続1件」、端「期限 12/15 → 12/17 +2営業日」。
 * 置き場所はモックどおり：移動はゴーストの群れの上、端のドラッグは伸ばしているバーの横。
 * ゴーストが画面外のときはカーソルの右上
 */
function DragPill({ drag, items, x, y }: { drag: { grab: Issue; edge: Edge; n: number; unit: Unit }; items: ShiftItem[]; x: number; y: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  // 描いたゴーストの位置を測って置く（毎回測るが、位置が変わったときだけ更新）
  useLayoutEffect(() => {
    const el = ref.current!, wrap = el.parentElement!, wr = wrap.getBoundingClientRect()
    const pw = el.offsetWidth, ph = el.offsetHeight
    const shown = (r: DOMRect) => r.bottom > wr.top + 44 && r.top < wr.bottom && r.right > wr.left && r.left < wr.right
    let left = x + 16, top = y - 44
    if (drag.edge !== 'move') {
      const r = wrap.querySelector('.gbody .rsz')?.getBoundingClientRect()
      if (r && shown(r)) {
        top = r.top + r.height / 2 - wr.top - ph / 2
        left = drag.edge === 'end' ? r.right - wr.left + 11 : r.left - wr.left - 11 - pw
      }
    } else {
      const gs = [...wrap.querySelectorAll('.gbody .ghost')].map(g => g.getBoundingClientRect()).filter(shown)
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
  const now = items.find(c => c.key === g.key) ?? g
  const md = (iso: string | null) => (iso ? fmtMD(toDay(iso)) : '')
  const count = fmtCount(items)
  const style = { left: pos?.left ?? x, top: pos?.top ?? y, visibility: pos ? undefined : ('hidden' as const) }
  if (drag.edge === 'move') {
    const a = g.start ?? g.due, b = now.start ?? now.due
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
      <b>{label} {md(drag.edge === 'start' ? g.start : g.due)} → {md(drag.edge === 'start' ? now.start : now.due)}</b>
      <span className="dim">{fmtAmount(drag.n, drag.unit)}{count && `　${count}`}</span>
    </div>
  )
}
