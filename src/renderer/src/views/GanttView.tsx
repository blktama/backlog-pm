// プロジェクトのガント（ツールバー・条件バー・ミニマップ・時間軸＋課題の行とバー）
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TopBar, Seg, Btn } from '../components/parts.tsx'
import { usePan } from '../components/usePan.ts'
import { TimeHeader } from '../components/TimeHeader.tsx'
import { Minimap } from '../components/Minimap.tsx'
import { Legend } from '../components/Legend.tsx'
import { GanttBody, type Col, type DragPreview, type EditCol, type EditingCell } from '../components/GanttBody.tsx'
import { EditIssueDialog } from '../components/IssueDialog.tsx'
import { PersonPanel } from '../components/PersonPanel.tsx'
import { ActionBar, AddIssueDialog, CondMenu, MilestoneDialog, RowMenu, SaveViewPop, ValuePicker, type CondKind, type PickData, type PickKind, type PickValue } from '../components/Edit.tsx'
import { Menu, MenuItem } from '../components/Menu.tsx'
import { useUi, DEFAULT_GANTT, type FilterId } from '../store/ui.ts'
import { createIssue, createMilestone, fillActuals, refresh, today, useData, useIssues } from '../store/data.ts'
import { CommentsPop } from '../components/Comments.tsx'
import { DEMO, MAC, SIM, keyLabel, modKey } from '../store/mode.ts'
import { Blank, LoadError, SaveToast, SkeletonRows, StaleBanner } from '../components/states.tsx'
import { type Day, dow, fmtMD, mondayOf, toDay, toIso } from '../lib/date.ts'
import { PPD, ZOOMS, ZOOM_LABEL, fitZoom, fullRange, includeDay, presets, type Range, type Zoom } from '../lib/timeline.ts'
import { buildRows, effectiveFilters, matches, MISSING_LABEL, SORT_LABEL, STD_STATUS_ORDER, type Filters, type SortKey } from '../lib/tree.ts'
import { shortNames } from '../lib/names.ts'
import { bizDays, planSpan } from '../lib/bars.ts'
import { CHECK_W, COL_DEFS, NAME_MAX, NAME_MIN, NAME_W, visibleCols } from '../lib/columns.ts'
import { amount, doneMessage, fmtAmount, fmtCount, planShift, type Edge, type ShiftItem, type Unit } from '../lib/shift.ts'
import type { Issue, StatusName } from '../lib/types.ts'
import { before, canParent, parseHours, type Draft, type Edit } from '../lib/edit.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { ExcelDialog, ExportMenu, baseName } from '../components/Export.tsx'
import { sheetRange, sheetRows } from '../lib/report.ts'
import { buildXlsx } from '../lib/excel.ts'
import { snapshotHtml } from '../lib/snapshot.ts'
import { errorText, fetchedText } from '../lib/backlog.ts'

const WEEK = ['日', '月', '火', '水', '木', '金', '土']
const ALL_STATUS: StatusName[] = ['未対応', '処理中', '処理済み', '完了']

/** 条件チップの表示（担当者は短い名前、状態は「完了以外」などにまとめる） */
function chips(f: Filters, names: Map<string, string>, msNames: Map<number, string>): { id: FilterId; label: string; value: string }[] {
  const out: { id: FilterId; label: string; value: string }[] = []
  if (f.assignees) out.push({ id: 'assignee', label: '担当者', value: f.assignees.map(a => names.get(a) ?? a).join(', ') })
  if (f.statuses) {
    const rest = ALL_STATUS.filter(s => s !== '完了')
    const base = f.statuses.length === rest.length && rest.every(s => f.statuses!.includes(s)) ? '完了以外' : f.statuses.join(', ')
    out.push({ id: 'status', label: '状態', value: base + (f.doneThisWeek ? ' + 完了(直近7日)' : '') })
  }
  if (f.milestones) out.push({ id: 'milestone', label: 'マイルストーン', value: f.milestones.map(id => (id === 0 ? 'なし' : msNames.get(id) ?? '（削除済み）')).join(', ') })
  if (f.types) out.push({ id: 'type', label: '種別', value: f.types.join(', ') })
  if (f.keyword?.trim()) out.push({ id: 'keyword', label: 'キーワード', value: f.keyword.trim() })
  if (f.missing?.length) out.push({ id: 'missing', label: '入力もれ', value: f.missing.map(m => MISSING_LABEL[m]?.replace(/なし$/, '') ?? m).join(', ') })
  if (f.sort) out.push({ id: 'sort', label: 'ソート', value: `${SORT_LABEL[f.sort.key]} ${f.sort.asc ? '↑' : '↓'}` })
  return out
}

/** 起点へ戻したとき、表の右端から起点までの余白（px） */
const ORIGIN_PAD = 40

/** 列の見出しを押したときの並べ替え（並べ替えられる列だけ） */
const COL_SORT: Partial<Record<string, SortKey>> = { key: 'key', assignee: 'assignee', status: 'status', start: 'start', end: 'due' }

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
  // このプロジェクトの状態（Backlogの並び順。読めなければ標準の4つと課題に出てくる状態）
  const metaStatuses = useData(s => s.meta[projectKey]?.statuses)
  const statusOrder = useMemo(
    () => (metaStatuses ? metaStatuses.map(s => s.name) : [...new Set([...STD_STATUS_ORDER, ...issues.map(i => i.status)])]),
    [metaStatuses, issues]
  )
  // 条件のうち、このプロジェクトで効くもの（ほかのプロジェクトで足した状態は外す。条件自体は消さない）
  const filters = useMemo(() => effectiveFilters(ui.filters, statusOrder), [ui.filters, statusOrder])
  // 行（ツリー・フィルタ・ソート）
  const collapsed = useMemo(() => new Set(prefs.collapsed ?? []), [prefs.collapsed])
  const rows = useMemo(
    () => buildRows(issues, milestones, filters, { flat: ui.flat, collapsed, today, me, statusOrder }),
    [issues, milestones, filters, ui.flat, collapsed, me, statusOrder]
  )
  // 開いたときの位置：表示条件に合う課題のうち、一番古い予定の開始日（なければ今週の月曜）
  const origin = useMemo(() => {
    let min = Infinity
    for (const r of rows) if (r.kind === 'issue') { const ps = planSpan(r.issue); if (ps && ps.start < min) min = ps.start }
    return Number.isFinite(min) ? min : mondayOf(today)
  }, [rows])
  const hasRows = rows.some(r => r.kind === 'issue')
  const scroller = useRef<HTMLDivElement>(null)
  // left/top：スクロール位置、width：時間軸部分の幅、height：見えている高さ
  const [view, setView] = useState({ left: 0, top: 0, width: 0, height: 0 })
  // range：全期間（ミニマップ用）。axis：描画する時間軸。
  // 全期間が画面より短いときは右端まで延ばし、起点を左端に置けるよう起点から画面幅ぶんは必ず確保する
  // 範囲プリセットで選んだ範囲（時間軸の外でも左端に合わせられるよう、軸をその範囲まで広げる）
  const [shown, setShown] = useState<{ r: Range } | null>(null)
  const range = useMemo(() => {
    // 起点の左に余白を出せるよう、起点の1週間前から持つ
    let r = includeDay(fullRange(issues, milestones, today), origin - 7)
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
  // 何もない所（バー以外の時間軸の側）をつかんで、上下左右にスクロールする
  const { panning, onPanDown } = usePan(scroller, t => !t.closest('.hit, .hdl, .b, button, input, a'))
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

  // 指定の日を左端に表示（開いたとき・読み込めたとき・「先頭へ」）
  const toDayLeft = (d: number) => {
    const el = scroller.current
    // 表の端にぴったり付けると列の境目に隠れて見えにくいので、少し右に置く
    if (el) el.scrollLeft = (d - range.start) * ppd - ORIGIN_PAD
  }
  // 初回は表示幅が測れて時間軸が延び、課題が読み込めてから合わせ直す
  const widthReady = view.width > 0
  useLayoutEffect(() => {
    toDayLeft(origin)
    sync()
  }, [projectKey, widthReady, hasRows])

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
  type Toast = { id: number; text: string; undo?: Edit[]; file?: string; err?: boolean }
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
    const before = new Map<string, Edit>((prev?.undo ?? []).map(c => [c.key, c]))
    for (const c of items) if (!before.has(c.key)) before.set(c.key, { key: c.key, start: curByKey.get(c.key)!.start, due: curByKey.get(c.key)!.due })
    useData.getState().writeEdits(items.map(({ key, start, due }) => ({ key, start, due })))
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
    useData.getState().writeEdits(toast.undo)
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
      if (ev.button !== 0) return
      // 動かさずに離したらクリック：先頭のチェックを押したのと同じく、その課題を選ぶ／外す
      if (!started) toggleSelect(is.key)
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

  // ガント本体に渡す関数は毎回同じものにし、ドラッグ中にカーソル横の表示だけが動くときは本体を描き直さない
  // 予定日のない課題の行で、時間軸をドラッグして予定を引く（離したら開始日〜期限日を入れる。Esc で中止）
  // 引いている範囲（本体に渡す。日が変わったときだけ更新）と、カーソル横の表示の位置（本体は描き直さない）は分けて持つ
  const [drawing, setDrawing] = useState<{ key: string; a: Day; b: Day } | null>(null)
  const [drawPill, setDrawPill] = useState<{ x: number; y: number } | null>(null)
  const onDrawDown = (e: React.PointerEvent, is: Issue, d0: Day) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || readOnlyRef.current) return
    e.preventDefault()
    endBarDrag.current?.()
    const hit = e.currentTarget as HTMLElement, wrap = wrapRef.current!
    // 時間軸の左端の日（押した日と押した位置から逆算）。離した日もカーソルの下の日にそろえる
    const base = d0 - Math.floor((e.clientX - hit.getBoundingClientRect().left) / ppd)
    const x0 = e.clientX
    let b = d0, started = false, shown = false
    const at = (cx: number, cy: number) => {
      // 少し動かすまでは引かない（クリックで1日だけの予定が入らないように）
      if (!started) {
        if (Math.abs(cx - x0) < 4) return
        started = true
        dragRef.current = true
        document.documentElement.classList.add('drag-edge')
      }
      const nb = base + Math.floor((cx - hit.getBoundingClientRect().left) / ppd)
      if (nb !== b || !shown) {
        b = nb
        shown = true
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
  const latest = useRef({ toggleSelect, onBarDown, onDrawDown, toggleCollapse: (id: string) => ui.toggleCollapsed(projectKey, id) })
  latest.current = { toggleSelect, onBarDown, onDrawDown, toggleCollapse: (id: string) => ui.toggleCollapsed(projectKey, id) }
  const stable = useMemo(() => ({
    toggleSelect: (k: string) => latest.current.toggleSelect(k),
    toggleCollapse: (id: string) => latest.current.toggleCollapse(id),
    barDown: (e: React.PointerEvent, is: Issue, edge: Edge) => latest.current.onBarDown(e, is, edge),
    drawDown: (e: React.PointerEvent, is: Issue, d: Day) => latest.current.onDrawDown(e, is, d)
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

  // ───── 課題の編集（セル・操作バー・右クリック・行のドラッグ・追加・先行課題） ─────
  const meta = useData(s => s.meta[projectKey])
  const canEdit = !readOnly && !!meta
  const fields = ld?.state === 'ok' ? ld.fields : undefined
  const pickData = useMemo<PickData | null>(() => (meta ? { meta, milestones, issues, names, fields: fields ?? [] } : null), [meta, milestones, issues, names, fields])
  /** 変えた課題の表し方（1件ならキーと空白、複数なら件数） */
  const who = (keys: string[]) => (keys.length === 1 ? `${keys[0]} ` : `${keys.length}件`)
  /** 変える（すぐ画面に出してBacklogへ書き込む）。トーストの「取り消し」で前の値に戻す */
  const editIssues = (edits: Edit[], text: string) => {
    if (readOnlyRef.current) return
    const cur = new Map(useIssues.getState().issues.map(i => [i.key, i]))
    // 自動で入れる実績日も、取り消しで元に戻るよう先に足しておく
    const list = fillActuals(edits.filter(e => cur.has(e.key)))
    if (!list.length) return
    const undoList = list.map(e => before(cur.get(e.key)!, e))
    useData.getState().writeEdits(list)
    nudgeRef.current = null
    setToastHold(false)
    setToast({ id: Date.now(), text, undo: undoList })
  }
  const pickText = (kind: PickKind, keys: string[], v: PickValue) => {
    const w = who(keys)
    if (kind === 'assignee') return `${w}の担当者を${v === null ? '未割当' : names.get(String(v)) ?? String(v)}にしました`
    if (kind === 'status') return `${w}を「${v}」にしました`
    if (kind === 'milestone') return v === null ? `${w}をマイルストーンなしにしました` : `${w}を「${msNames.get(v as number) ?? ''}」に移しました`
    return v === null ? `${w}を親から外しました` : `${w}を ${v} の子にしました`
  }
  const applyPick = (kind: PickKind, keys: string[], v: PickValue) => {
    const cur = new Map(issues.map(i => [i.key, i]))
    const field = ({ assignee: 'assignee', status: 'status', milestone: 'milestoneId', parent: 'parentKey' } as const)[kind]
    // 値が変わらない課題は送らない。親は1階層までなので付けられない課題は外す
    const parent = kind === 'parent' && v !== null ? cur.get(v as string) : undefined
    const edits = keys.flatMap((k): Edit[] => {
      const i = cur.get(k)
      if (!i || i[field] === v) return []
      if (kind === 'parent' && v !== null && (!parent || !canParent(i, parent, issues))) return []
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
    if (!canEdit || dragRef.current) return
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
    const edit: Edit = { key: is.key }
    if (e !== is.estimatedHours) edit.estimatedHours = e
    if (a !== is.actualHours) edit.actualHours = a
    if (Object.keys(edit).length > 1) editIssues([edit], `${is.key} の工数を変えました`)
  }
  const endEdit = useCallback(() => setEditing(null), [])
  // 選択中の課題（今のプロジェクトにあるものだけ、表示の順）
  const selKeys = useMemo(() => issues.filter(i => selected.has(i.key)).map(i => i.key), [issues, selected])
  const pickOf = (keys: string[]) => issues.filter(i => keys.includes(i.key))
  // 行の右クリック
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; keys: string[] } | null>(null)
  const closeRowMenu = useCallback(() => setRowMenu(null), [])
  const onRowMenu = (e: React.MouseEvent, is: Issue) => {
    e.preventDefault()
    if (dragRef.current) return
    // 変更できないときは黙らずに理由を出す（読み込みの途中・失敗のあとは表示だけ）
    if (!canEdit) {
      setToast({ id: Date.now(), err: true, text: ld?.error ? 'Backlogから読み込めなかったので、今は変更できません。右上の再取得を押してください' : '読み込みが終わるまで変更できません' })
      return
    }
    setPick(null)
    setRowMenu({ x: e.clientX + 2, y: e.clientY + 2, keys: selected.has(is.key) ? selKeys : [is.key] })
  }
  const issueUrl = (key: string) => (project.host && !DEMO ? `https://${project.host}/view/${encodeURIComponent(key)}` : null)
  const openIssue = (is: Issue) => {
    const u = issueUrl(is.key)
    if (u) window.open(u)
  }
  // 右のパネル：人が抱えている課題（全プロジェクト）。開くときは選んでいる課題の担当者、なければ最初のメンバー
  const [person, setPerson] = useState<string | null>(null)
  const togglePerson = () => setPerson(p => (p ? null : issues.find(i => selected.has(i.key) && i.assignee)?.assignee ?? meta?.users[0]?.name ?? null))
  // 課題の編集画面
  const [editFor, setEditFor] = useState<string | null>(null)
  const closeEdit = useCallback(() => setEditFor(null), [])
  // 先行課題の編集・課題の追加
  // 課題の追加（子課題を追加なら親課題とマイルストーンを入れておく）
  const [adding, setAdding] = useState<false | Partial<Draft>>(false)
  // 最近のコメント（右クリックから）
  const [comments, setComments] = useState<{ x: number; y: number; key: string } | null>(null)
  const [addingMs, setAddingMs] = useState(false)
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null)
  const closeAdd = useCallback(() => setAdding(false), [])
  const addIssue = async (d: Draft): Promise<string | null> => {
    const r = await createIssue(projectKey, d)
    if (!r.ok) return errorText(r.error)
    setAdding(false)
    const shownNow = matches(r.issue, effectiveFilters(useUi.getState().filters, statusOrder), today, me)
    setToast({ id: Date.now(), text: `${r.issue.key} を追加しました${shownNow ? '' : '（今の条件では表示されません）'}` })
    return null
  }
  // 条件・表示の保存
  const [cond, setCond] = useState<{ x: number; y: number; anchor: HTMLElement; initial?: CondKind } | null>(null)
  const closeCond = useCallback(() => setCond(null), [])
  const openCond = (el: HTMLElement, initial?: CondKind) => {
    const r = el.getBoundingClientRect()
    setCond(c => (c && c.anchor === el ? null : { x: r.left, y: r.bottom + 6, anchor: el, initial }))
  }
  const types = useMemo(() => [...new Set(issues.flatMap(i => (i.issueType ? [i.issueType] : [])))], [issues])
  const [saveV, setSaveV] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null)
  const closeSaveV = useCallback(() => setSaveV(null), [])

  // 行のドラッグ：課題に重ねると子に、マイルストーンの見出しに重ねると移す
  type RowDrop = { id: string; label: string; done: string; edits: Edit[] }
  const [rowDrag, setRowDrag] = useState<{ grab: Issue; keys: string[]; x: number; y: number; drop: RowDrop | null } | null>(null)
  const endRowDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => endRowDrag.current?.(), [])
  const dropAt = (keys: string[], cx: number, cy: number): RowDrop | null => {
    const el = document.elementFromPoint(cx, cy)?.closest<HTMLElement>('.gbody [data-key], .gbody [data-ms]')
    if (!el) return null
    const all = useIssues.getState().issues.filter(i => i.projectKey === projectKey)
    const cur = new Map(all.map(i => [i.key, i]))
    const list = keys.flatMap(k => cur.get(k) ?? [])
    const w = who(keys)
    if (el.dataset.key) {
      const t = cur.get(el.dataset.key)
      if (!t || keys.includes(t.key) || !list.every(i => canParent(i, t, all))) return null
      const edits = list.filter(i => i.parentKey !== t.key).map(i => ({ key: i.key, parentKey: t.key }))
      return edits.length ? { id: t.key, label: `${t.key} ${t.summary} の子にする`, done: `${w}を ${t.key} の子にしました`, edits } : null
    }
    const id = el.dataset.ms!
    const ms = id === 'ms:none' ? null : Number(id.slice(3))
    // 子の課題はマイルストーンへ移すときに親から外す（見出しの下に出るように）
    const loose = (i: Issue) => !!i.parentKey && !keys.includes(i.parentKey)
    const edits = list.filter(i => i.milestoneId !== ms || loose(i)).map((i): Edit => ({ key: i.key, milestoneId: ms, ...(loose(i) ? { parentKey: null } : {}) }))
    if (!edits.length) return null
    const name = ms === null ? 'マイルストーンなし' : `◆ ${msNames.get(ms) ?? ''}`
    return { id, label: `${name} へ移す`, done: `${w}を ${name} へ移しました`, edits }
  }
  const onRowGrab = (e: React.PointerEvent, is: Issue) => {
    if (e.button !== 0 || !canEdit || e.ctrlKey || e.metaKey || e.shiftKey || dragRef.current) return
    endRowDrag.current?.()
    const keys = selected.has(is.key) ? selKeys : [is.key]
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
      last = dropAt(keys, cx, cy)
      const r = wrap.getBoundingClientRect()
      setRowDrag({ grab: is, keys, x: cx - r.left, y: cy - r.top, drop: last })
    }
    // 上下の端に近づいたら自動でスクロール
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (!started) return
      const r = el.getBoundingClientRect(), top = r.top + 44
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
  // ガント本体に渡す編集の関数（毎回同じもの）
  const editIssue = (is: Issue) => { if (pickData) setEditFor(is.key) }
  const editLatest = useRef({ onCellClick, onHoursCommit, onRowMenu, onRowGrab, openIssue, editIssue })
  editLatest.current = { onCellClick, onHoursCommit, onRowMenu, onRowGrab, openIssue, editIssue }
  const editStable = useMemo(() => ({
    cellClick: (e: React.MouseEvent, is: Issue, col: EditCol, sum: boolean) => editLatest.current.onCellClick(e, is, col, sum),
    hoursCommit: (is: Issue, est: string, act: string) => editLatest.current.onHoursCommit(is, est, act),
    rowMenu: (e: React.MouseEvent, is: Issue) => editLatest.current.onRowMenu(e, is),
    rowGrab: (e: React.PointerEvent, is: Issue) => editLatest.current.onRowGrab(e, is),
    openIssue: (is: Issue) => editLatest.current.openIssue(is),
    editIssue: (is: Issue) => editLatest.current.editIssue(is)
  }), [])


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
  // 編集の選択肢・メニュー・ダイアログが開いている間も←→で日付を動かさない
  nudgeKey.current.menuOpen ||= !!(pick || rowMenu || cond || saveV || adding || addingMs || addMenu || xlList || comments)
  const exportIssues = () => buildRows(issues, milestones, filters, { flat: true, collapsed: new Set(), today, me, statusOrder }).flatMap(r => (r.kind === 'issue' ? [r.issue] : []))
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
      cond: chips(filters, names, msNames).map(c => `${c.label}：${c.value}`),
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
        <Seg items={[['gantt', 'ガント'], ['plan', '大線表']] as ['gantt' | 'plan', string][]} value="gantt" onChange={v => v === 'plan' && useUi.getState().setScreen({ kind: 'plan', projectKey })} />
        <Seg items={ZOOMS.map(z => [z, ZOOM_LABEL[z]] as [Zoom, string])} value={zoom} onChange={z => changeZoom(z)} />
        <Seg items={[['2', '2段'], ['o', '重ね']]} value={ui.overlay ? 'o' : '2'} onChange={v => ui.setOverlay(v === 'o')} />
        <Btn icon="arrow-bar-to-left" title="表示条件に合う一番古い課題が見える位置へ" onClick={() => toDayLeft(origin)}>先頭へ</Btn>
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
        <button className={`btn ${person ? 'on' : ''}`} title="人が抱えている課題（全プロジェクト）を右に出す" disabled={!meta} onClick={togglePerson}>
          <i className="ti ti-user-search" />
          人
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
        <span className="splitb">
          <button className="btn pri" disabled={!canEdit} title={canEdit ? undefined : '読み込みが終わると追加できます'} onClick={() => setAdding({})}>
            <i className="ti ti-plus" />
            課題を追加
          </button>
          <button className="btn pri more" disabled={!canEdit} aria-label="ほかに追加するもの" title="ほかに追加するもの" onClick={e => setAddMenu(addMenu ? null : e.currentTarget)}>
            <i className="ti ti-chevron-down" />
          </button>
        </span>
        {addMenu && (() => {
          const r = addMenu.getBoundingClientRect()
          return (
            <Menu x={r.right - 190} y={r.bottom + 4} width={190} anchor={addMenu} onClose={() => setAddMenu(null)}>
              <MenuItem icon="plus" onClick={() => { setAddMenu(null); setAdding({}) }}>課題を追加</MenuItem>
              <MenuItem icon="diamond" onClick={() => { setAddMenu(null); setAddingMs(true) }}>マイルストーンを追加</MenuItem>
            </Menu>
          )
        })()}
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
        {chips(filters, names, msNames).map(c => (
          <span key={c.id} className={`chip ${cond?.initial === c.id ? 'on' : ''}`} role="button" tabIndex={0} title="条件を変える" onClick={e => pickData && openCond(e.currentTarget, c.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }}>
            {c.label} <b>{c.value}</b>
            <i className="ti ti-x" title="条件を外す" onClick={e => { e.stopPropagation(); ui.removeFilter(c.id) }} />
          </span>
        ))}
        <span className={`chip add ${cond && !cond.initial ? 'on' : ''}`} role="button" tabIndex={0} onClick={e => pickData && openCond(e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }}>
          <i className="ti ti-plus" />
          条件
        </span>
        <div className="sp" />
        <Seg items={[['on', '見込みを表示'], ['off', '予定と実績のみ']]} value={ui.forecast ? 'on' : 'off'} onChange={v => ui.setForecast(v === 'on')} />
        <Seg items={[['t', 'ツリー'], ['f', 'フラット']]} value={ui.flat ? 'f' : 't'} onChange={v => ui.setFlat(v === 'f')} />
        <button className={`btn ${saveV ? 'on' : ''}`} onClick={e => {
          const r = e.currentTarget.getBoundingClientRect()
          // 右端をボタンの右端に揃える（幅280px）
          setSaveV(saveV ? null : { x: r.right - 280, y: r.bottom + 6, anchor: e.currentTarget })
        }}>
          <i className="ti ti-bookmark" />
          表示を保存
        </button>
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

      <div className="gsplit">
      <div className="gwrap" ref={wrapRef}>
        <div className={`grid gscroll ${ld?.error ? 'stale' : ''} ${panning ? 'panning' : ''}`} ref={scroller} onScroll={sync} onPointerDown={onPanDown}>
          <div className="hd" style={{ width: Math.floor(TABLE_W + tw) }} onContextMenu={onHeaderMenu}>
            <div className="cols">
              {cols.map(c => (
                <div key={c.id} className={`c ${COL_SORT[c.id] ? 'sortable' : ''}`} style={{ width: c.width }}
                  title={COL_SORT[c.id] ? `${SORT_LABEL[COL_SORT[c.id]!]}で並べ替え（もう一度押すと逆順）` : undefined}
                  onClick={COL_SORT[c.id] ? () => {
                    const k = COL_SORT[c.id]!
                    const cur = ui.filters.sort
                    ui.setFilters({ sort: { key: k, asc: cur?.key === k ? !cur.asc : true } })
                  } : undefined}>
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
                  {COL_SORT[c.id] && ui.filters.sort?.key === COL_SORT[c.id] && <i className={`ti ti-arrow-${ui.filters.sort?.asc ? 'up' : 'down'} sarr`} />}
                  {/* 件名の右端：ドラッグで件名の幅を変える（ダブルクリックで元に戻す） */}
                  {c.id === 'name' && (
                    <span className={`csz ${dragging ? 'on' : ''}`} title="ドラッグで件名の幅を変える（ダブルクリックで元に戻す）"
                      onPointerDown={onSplitDown} onDoubleClick={() => ui.setNameWidth(NAME_W)} />
                  )}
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
              <Blank icon="filter-off" title="条件に合う課題はありません" action={{ icon: 'x', label: '条件をすべて外す', onClick: () => (['assignee', 'status', 'milestone', 'type', 'keyword', 'sort'] as const).forEach(id => ui.removeFilter(id)) }}>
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
            onDrawDown={canEdit ? stable.drawDown : undefined}
            drawing={drawing}
            failed={failed}
            editing={editing}
            onCellClick={canEdit ? editStable.cellClick : undefined}
            onHoursCommit={editStable.hoursCommit}
            onEditEnd={endEdit}
            onRowMenu={editStable.rowMenu}
            onRowGrab={canEdit ? editStable.rowGrab : undefined}
            lifted={lifted}
            dropOn={rowDrag?.drop?.id ?? null}
            onOpenIssue={DEMO || !project.host ? undefined : editStable.openIssue}
            onEdit={editStable.editIssue}
          />}
        </div>
        {/* 右クリックした日の列を、ヘッダの下から下端まで薄く示す */}
        {menu?.kind === 'day' && (() => {
          const left = TABLE_W + (menu.day - range.start) * ppd - view.left
          return left >= TABLE_W && <div className="markday" style={{ left, top: 44, width: Math.max(ppd, 2) }} />
        })()}
        {/* 表とガントの境目（ドラッグで件名列の幅を変える）。たたんでいるときは出さない */}
        {/* ドラッグ中、カーソル横に動かす量と件数 */}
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
        {drag && pill && <DragPill key={drag.edge} drag={drag} items={dragItems} x={pill.x} y={pill.y} />}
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
        {!ui.folded && (
          <div className={`splitter ${dragging ? 'on' : ''}`} style={{ left: TABLE_W - 1, top: 44 }} title="ドラッグで表の幅を調整" onPointerDown={onSplitDown} />
        )}
      </div>
      {person && <PersonPanel person={person} people={meta?.users.map(u => u.name) ?? []} onPerson={setPerson} onOpen={k => setEditFor(k)} onClose={() => setPerson(null)} />}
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
          <MenuItem icon="arrow-bar-to-left" onClick={run(() => toDayLeft(menu.day))}>ここを左端にする</MenuItem>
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
      {save && !drag && <SaveToast save={save} onRetry={() => useData.getState().retryFailed()} onClose={() => useData.getState().dismissFailed()} />}
      {toast && !drag && (!save?.running || toast.err) && (
        <div key={toast.id} className={`toast ${save ? 'up' : ''}`} role="status" onMouseEnter={() => setToastHold(true)} onMouseLeave={() => setToastHold(false)}>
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

      {selKeys.length > 0 && !drag && !rowDrag && !adding && canEdit && (
        <ActionBar count={selKeys.length} open={pick && pick.above ? pick.kind : null} onClear={() => setSelected(new Set())} onOpen={(k, el) => {
          if (pick?.above && pick.kind === k) return setPick(null)
          const bar = el.parentElement!.getBoundingClientRect(), r = el.getBoundingClientRect()
          setPick({ kind: k, keys: selKeys, x: r.left, y: bar.top - 8, anchor: el, above: true })
        }} />
      )}
      {pick && pickData && (
        <ValuePicker kind={pick.kind} x={pick.x} y={pick.y} anchor={pick.anchor} above={pick.above} targets={pickOf(pick.keys)} data={pickData}
          onPick={v => { applyPick(pick.kind, pick.keys, v); closePick() }} onClose={closePick} />
      )}
      {rowMenu && pickData && (
        <RowMenu x={rowMenu.x} y={rowMenu.y} targets={pickOf(rowMenu.keys)} data={pickData}
          canOpen={rowMenu.keys.length === 1 && !!issueUrl(rowMenu.keys[0])}
          onOpen={() => { const u = issueUrl(rowMenu.keys[0]); if (u) window.open(u); closeRowMenu() }}
          onPick={(k, v) => { applyPick(k, rowMenu.keys, v); closeRowMenu() }}
          onEdit={() => { setEditFor(rowMenu.keys[0]); closeRowMenu() }}
          onPerson={name => { setPerson(name); closeRowMenu() }}
          onComments={is => { setComments({ x: rowMenu.x, y: rowMenu.y, key: is.key }); closeRowMenu() }}
          onAddChild={is => { setAdding({ parentKey: is.key, milestoneId: is.milestoneId ?? null }); closeRowMenu() }}
          onFit={(is, sp) => { editIssues([{ key: is.key, start: sp.start, due: sp.due }], `${is.key} の予定を子の予定に合わせました`); closeRowMenu() }}
          onClose={closeRowMenu} />
      )}
      {comments && byKey.get(comments.key) && (
        <CommentsPop x={comments.x} y={comments.y} issue={byKey.get(comments.key)!} onClose={() => setComments(null)}
          onOpen={issueUrl(comments.key) ? () => window.open(issueUrl(comments.key)!) : undefined} />
      )}
      {editFor && pickData && byKey.get(editFor) && (
        <EditIssueDialog key={editFor} issueKey={editFor} data={pickData} onClose={closeEdit}
          onOpenBacklog={issueUrl(editFor) ? () => window.open(issueUrl(editFor)!) : undefined} />
      )}
      {addingMs && (
        <MilestoneDialog projectName={project.name} onCancel={() => setAddingMs(false)} onSubmit={async d => {
          const r = await createMilestone(projectKey, d)
          if (!r.ok) return errorText(r.error)
          setAddingMs(false)
          setToast({ id: Date.now(), text: `マイルストーン「${d.name.trim()}」を追加しました` })
          return null
        }} />
      )}
      {adding && pickData && (
        <AddIssueDialog projectName={project.name} projectKey={projectKey} data={pickData} initial={adding || undefined} onSubmit={addIssue} onCancel={closeAdd} />
      )}
      {cond && pickData && (
        <CondMenu x={cond.x} y={cond.y} anchor={cond.anchor} initial={cond.initial} filters={ui.filters} me={me} data={pickData} types={types}
          onChange={p => ui.setFilters(p)} onClose={closeCond} />
      )}
      {saveV && (
        <SaveViewPop x={saveV.x} y={saveV.y} anchor={saveV.anchor} current={ui.view} onClose={closeSaveV} onSave={name => {
          ui.saveView(name, zoom, projectKey)
          setSaveV(null)
          setToast({ id: Date.now(), text: `「${name}」として保存しました（左のメニューから開けます）` })
        }} />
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
