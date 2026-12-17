// プロジェクトのガント（ツールバー・条件バー・ミニマップ・時間軸＋課題の行とバー）
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TopBar, Seg, Btn } from '../components/parts.tsx'
import { usePan } from '../components/usePan.ts'
import { TimeHeader } from '../components/TimeHeader.tsx'
import { Minimap } from '../components/Minimap.tsx'
import { Legend } from '../components/Legend.tsx'
import { GanttBody, type Col } from '../components/GanttBody.tsx'
import { PersonPanel } from '../components/PersonPanel.tsx'
import { AiPanel } from '../components/AiPanel.tsx'
import { useAi, useAiPrefs } from '../store/ai.ts'
import { conflicts, proposalEdits, type Proposal, type World } from '../lib/ai/tools.ts'
import { CondMenu, MilestoneDialog, SaveViewPop, type CondKind } from '../components/Edit.tsx'
import { Menu, MenuItem } from '../components/Menu.tsx'
import { useUi, DEFAULT_GANTT, type FilterId } from '../store/ui.ts'
import { createMilestone, latestIssues, refresh, saveSettled, today, useData, useIssues } from '../store/data.ts'
import { MAC, SIM, keyLabel, modKey } from '../store/mode.ts'
import { Blank, LoadError, SkeletonRows, StaleBanner } from '../components/states.tsx'
import { type Day, dow, fmtMD, mondayOf, toDay, toIso } from '../lib/date.ts'
import { PPD, ZOOMS, ZOOM_LABEL, fitZoom, fullRange, includeDay, presets, type Range, type Zoom } from '../lib/timeline.ts'
import { buildRows, effectiveFilters, matches, MISSING_LABEL, SORT_LABEL, STD_STATUS_ORDER, type Filters, type SortKey } from '../lib/tree.ts'
import { shortNames } from '../lib/names.ts'
import { isDone, planSpan } from '../lib/bars.ts'
import { CHECK_W, COL_DEFS, colDef, customCol, isCustomCol, NAME_MAX, NAME_MIN, NAME_W, visibleCols } from '../lib/columns.ts'
import type { Issue, StatusName } from '../lib/types.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { useIssueEdit, useShownIssues } from './useIssueEdit.tsx'
import { groupOptions, groupersOf, listFields } from '../lib/grouping.ts'
import { GroupMenu, groupLabel } from '../components/GroupMenu.tsx'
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
  const readOnly = ld?.state !== 'ok' || !!ld.error
  const prefs = ui.gantt[projectKey] ?? DEFAULT_GANTT
  // 保存値が壊れていても固まらないよう、読むときに検査して既定値に戻す
  const zoom: Zoom = ZOOMS.includes(prefs.zoom) ? prefs.zoom : 'week'
  const ppd = PPD[zoom]

  // 列にできるカスタム属性の名前（実績日・先行課題は開始・終了の列や矢印で出すので除く）
  const colLoad = useData(s => s.load[projectKey])
  const fieldNames = useMemo(() => {
    const m = colLoad?.map
    const used = new Set([m?.actualStart, m?.actualEnd, m?.predecessors].filter(x => x != null))
    return (colLoad?.fields ?? []).filter(f => !used.has(f.id)).map(f => f.name)
  }, [colLoad])
  // 表の列（チェック・キー・件名・選んだ列）。たたむとキーと件名だけ
  const nameW = Number.isFinite(ui.nameWidth) ? Math.min(NAME_MAX, Math.max(NAME_MIN, ui.nameWidth)) : NAME_W
  const cols = useMemo<Col[]>(() => {
    const vis = visibleCols(ui.columns, ui.folded)
    const out: Col[] = [{ id: 'check', label: '', width: CHECK_W }]
    if (vis.includes('key')) out.push({ id: 'key', label: 'キー', width: COL_DEFS[0].width })
    out.push({ id: 'name', label: '件名', width: nameW })
    // カスタム属性の列は、このプロジェクトに同じ名前の属性があるときだけ
    for (const id of vis) if (id !== 'key' && (!isCustomCol(id) || fieldNames.includes(id.slice(2)))) out.push({ id, ...colDef(id) })
    return out
  }, [ui.columns, ui.folded, nameW, fieldNames])
  /** 表の幅（列の合計＋右側の区切り線1px） */
  const TABLE_W = cols.reduce((a, c) => a + c.width, 0) + 1
  // スクロールやホイールの処理（一度だけ登録）から今の幅を読むため
  const tableRef = useRef(TABLE_W)
  tableRef.current = TABLE_W

  const allIssues = useIssues(s => s.issues)
  const issues = useMemo(() => allIssues.filter(i => i.projectKey === projectKey), [allIssues, projectKey])
  // 表示用（親の日付は子から計算する）。書き込みは issues（Backlogの値）で行う
  const disp = useShownIssues(issues)
  const wrapRef = useRef<HTMLDivElement>(null)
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
  // まとめ方（そのプロジェクトのリスト型の属性から選ぶ。使えなくなった属性は外す）
  const fieldDefs = useData(s => s.load[projectKey]?.fields)
  const lists = useMemo(() => listFields(fieldDefs ?? []), [fieldDefs])
  const groupOpts = useMemo(() => groupOptions(lists), [lists])
  const groupers = useMemo(() => groupersOf(prefs.group, lists, milestones, disp), [prefs.group, lists, milestones, disp])
  const groupKeys = useMemo(() => groupers.map(g => g.key), [groupers])
  const [groupMenu, setGroupMenu] = useState<HTMLElement | null>(null)
  // 行（ツリー・フィルタ・ソート）
  const collapsed = useMemo(() => new Set(prefs.collapsed ?? []), [prefs.collapsed])
  const rows = useMemo(
    () => buildRows(disp, milestones, filters, { flat: ui.flat, collapsed, today, me, statusOrder, group: groupers }),
    [disp, milestones, filters, ui.flat, collapsed, me, statusOrder, groupers]
  )
  // 開いたときの位置：表示条件に合う課題のうち、完了していないものの一番古い予定の開始日。
  // 親は期間が長いので使わず、完了していない子で決める（たたんでいても）。全部完了なら完了も含めて一番古い開始日、なければ今週の月曜
  const origin = useMemo(() => {
    let open = Infinity, all = Infinity
    const at = (i: Issue, done: boolean) => {
      const ps = planSpan(i)
      if (!ps) return
      all = Math.min(all, ps.start)
      if (!done) open = Math.min(open, ps.start)
    }
    const kids = new Map<string, Issue[]>()
    for (const c of disp) if (c.parentKey) kids.set(c.parentKey, [...(kids.get(c.parentKey) ?? []), c])
    for (const r of rows) {
      if (r.kind !== 'issue') continue
      if (!r.sum) { at(r.issue, isDone(r.issue)); continue }
      for (const c of kids.get(r.issue.key) ?? []) at(c, isDone(c))
    }
    return Number.isFinite(open) ? open : Number.isFinite(all) ? all : mondayOf(today)
  }, [rows, disp])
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
    let r = includeDay(fullRange(disp, milestones, today), origin - 7)
    if (shown) r = includeDay(includeDay(r, shown.r.start), shown.r.end)
    return r
  }, [disp, milestones, origin, shown])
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
      // AI相談のパネル（Ctrl+J、MacはCommand+J）
      if (e.code === 'KeyJ' && !e.shiftKey) {
        e.preventDefault()
        const ap = useAiPrefs.getState()
        ap.setOpen(!ap.open)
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
  // マイルストーンの期日：まとめ方に関係なく、縦線と日付見出しの◆にいつも出す
  const msMarks = useMemo(() => milestones.flatMap(m => (m.due ? [{ id: m.id, day: toDay(m.due), name: m.name, due: m.due }] : [])), [milestones])
  // 見出しの◆をクリックすると、そのマイルストーンの課題を強調する（もう一度・Escで解除）
  const [hlMs, setHlMs] = useState<number | null>(null)
  const onMark = useCallback((id: number) => setHlMs(h => (h === id ? null : id)), [])
  useEffect(() => setHlMs(null), [projectKey])
  useEffect(() => { if (hlMs != null && !msMarks.some(m => m.id === hlMs)) setHlMs(null) }, [msMarks, hlMs])
  useEffect(() => {
    if (hlMs == null) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setHlMs(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hlMs])
  const msDays = useMemo(() => msMarks.map(m => m.day), [msMarks])

  // ───── 課題の編集（バーのドラッグ・←→キー・セル・操作バー・右クリック・行のドラッグ・追加）。人の画面と共通 ─────
  const meta = useData(s => s.meta[projectKey])

  // ───── AI相談 ─────
  const aiOpen = useAiPrefs(s => s.open)
  const aiW = useAiPrefs(s => s.width)
  const [reveal, setReveal] = useState<{ key: string; n: number } | null>(null)
  /** 課題キーのリンク：その課題を選び、ガントで見える位置へ（条件で隠れていれば知らせる） */
  const revealIssue = (key: string) => {
    if (!rows.some(r => r.kind === 'issue' && r.issue.key === key)) {
      ed.setToast({ id: Date.now(), text: `${key} は今の条件・たたみ方では表示されていません` })
      return
    }
    setSelected(new Set([key]))
    setReveal(r => ({ key, n: (r?.n ?? 0) + 1 }))
  }
  const onReveal = (top: number, left: number | null) => {
    const el = scroller.current
    if (!el) return
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - 120) el.scrollTop = Math.max(0, top - el.clientHeight / 3)
    if (left != null && (left < el.scrollLeft || left > el.scrollLeft + el.clientWidth - TABLE_W - 80)) el.scrollLeft = Math.max(0, left - 60)
  }
  /** AIの道具が見るもの（呼ばれたときの今の値） */
  const worldRef = useRef<() => World>(() => { throw new Error('not ready') })
  worldRef.current = () => {
    const ap = useAiPrefs.getState()
    const st = useData.getState()
    return {
      today, projectKey, projectName: project.name,
      issues, cross: [...st.issues, ...st.ext.issues], milestones,
      members: meta?.users.map(u => u.name) ?? [],
      capacity: ap.capacity, sendSummary: ap.sendSummary,
      projectNames: new Map([...st.projects, ...st.ext.projects].map(p => [p.key, p.name])),
      lockOf: ed.lockOf
    }
  }
  const aiWorld = useCallback(() => worldRef.current(), [])
  /** 提案を反映する：変えてよいか → Backlogの最新の値と提案の「変更前」が同じか → 書き込み → 保存の結果 */
  const applyProposal = async (pr: Proposal): Promise<string> => {
    const mark = (state: Proposal['state'], note?: string) => {
      const a = useAi.getState(), t = a.thread(projectKey)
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
    const edits = proposalEdits(pr)
    if (!ed.editIssues(edits, `${pr.id} を反映しました（${keys.join('、')}）`)) {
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
  // 右のパネル：人が抱えている課題（全プロジェクト）。開くときは選んでいる課題の担当者、なければ最初のメンバー
  const [person, setPerson] = useState<string | null>(null)
  const togglePerson = () => setPerson(p => (p ? null : issues.find(i => selected.has(i.key) && i.assignee)?.assignee ?? meta?.users[0]?.name ?? null))
  const [addingMs, setAddingMs] = useState(false)
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null)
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
  const [outMenu, setOutMenu] = useState<HTMLElement | null>(null)
  /** Excelダイアログ（開いたときの対象の課題） */
  const [xlList, setXlList] = useState<Issue[] | null>(null)
  const closeXl = useCallback(() => setXlList(null), [])
  const keys = useMemo(() => new Set([projectKey]), [projectKey])
  const ed = useIssueEdit({
    projectKeys: keys, shown: disp, selected, setSelected, toggleSelect, scroller, wrapRef, tableRef, dragRef, ppd, names, msNames,
    // 編集の選択肢・メニュー・ダイアログが開いている間も←→で日付を動かさない
    menuOpen: !!(menu || cond || saveV || addingMs || addMenu || xlList || outMenu || groupMenu),
    onPerson: setPerson,
    addedNote: i => (matches(i, effectiveFilters(useUi.getState().filters, statusOrder), today, me) ? '' : '（今の条件では表示されません）'),
    // 撮影用（?sim=export-done）：出力できたところ
    initialToast: SIM === 'export-done' ? { id: 1, text: `${project.name}_ガント_${toIso(today).replaceAll('-', '')}.xlsx を保存しました`, file: '-' } : null
  })
  const setToast = ed.setToast
  const pickData = ed.dataOf(projectKey)
  const canEdit = !readOnly && !!pickData
  const stable = useMemo(() => ({
    toggleSelect: (k: string) => latestSel.current(k),
    toggleCollapse: (id: string) => latestCollapse.current(id)
  }), [])
  const latestSel = useRef(toggleSelect)
  latestSel.current = toggleSelect
  const latestCollapse = useRef((id: string) => ui.toggleCollapsed(projectKey, id))
  latestCollapse.current = (id: string) => ui.toggleCollapsed(projectKey, id)

  const toSettings = () => ui.setScreen({ kind: 'settings' })

  // 表示できる内容がない（APIキー・権限・通信の失敗）：ツールバーも出さず案内だけ
  // ───── 出力 ─────
  const fileBase = `${project.name}_ガント_${toIso(today).replaceAll('-', '')}`
  /** 出力する課題：今の表示条件に合うもの（たたんでいる子も含める） */
  const exportIssues = () => buildRows(disp, milestones, filters, { flat: true, collapsed: new Set(), today, me, statusOrder }).flatMap(r => (r.kind === 'issue' ? [r.issue] : []))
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
              <TimeHeader range={axis} zoom={zoom} today={today} width={Math.floor(tw)} marks={msMarks} />
            </div>
            <GanttBody rows={rows} msDays={msDays} cols={cols} tableW={TABLE_W} axis={axis} zoom={zoom} today={today} view={all} overlay={ui.overlay} showForecast={ui.forecast}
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

  // 右のパネル（人・AI相談）の幅。操作バーとトーストをパネルに重ねないよう、ガントの部分の中に置く
  const rightW = (aiOpen ? aiW : 0) + (person ? (ui.personView === 'gantt' ? 500 : 330) : 0)
  return (
    <main className="main" style={{ ['--rpanel' as string]: `${rightW}px` }}>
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
        <button className={`btn ${aiOpen ? 'on' : ''}`} title={`AIに相談（${keyLabel('J')}）`} onClick={() => useAiPrefs.getState().setOpen(!aiOpen)}>
          <i className="ti ti-message-chatbot" />
          AI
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
          <button className="btn pri" disabled={!canEdit} title={canEdit ? undefined : '読み込みが終わると追加できます'} onClick={() => ed.openAdd(projectKey)}>
            <i className="ti ti-plus" />
            課題を追加
          </button>
          <button className="btn pri more" disabled={!canEdit} aria-label="ほかに追加するもの" title="ほかに追加するもの" onClick={e => setAddMenu(addMenu ? null : e.currentTarget)}>
            <i className="ti ti-chevron-down" />
          </button>
        </span>
        {groupMenu && <GroupMenu anchor={groupMenu} value={groupKeys} options={groupOpts} flat={ui.flat} onFlat={f => ui.setFlat(f)} onChange={g => ui.setGroup(projectKey, g)} onClose={() => setGroupMenu(null)} />}
        {addMenu && (() => {
          const r = addMenu.getBoundingClientRect()
          return (
            <Menu x={r.right - 190} y={r.bottom + 4} width={190} anchor={addMenu} onClose={() => setAddMenu(null)}>
              <MenuItem icon="plus" onClick={() => { setAddMenu(null); ed.openAdd(projectKey) }}>課題を追加</MenuItem>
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
        <button className={`btn ${groupMenu ? 'on' : ''}`} title="行を何でまとめるか（フラット＝まとめない）" onClick={e => setGroupMenu(groupMenu ? null : e.currentTarget)}>
          <i className={`ti ti-${ui.flat ? 'list' : 'stack-2'}`} />{ui.flat ? 'フラット' : groupLabel(groupKeys, groupOpts)}<i className="ti ti-chevron-down" style={{ color: 'var(--tx3)' }} />
        </button>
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
        issues={disp}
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
            <TimeHeader range={axis} zoom={zoom} today={today} width={Math.floor(tw)} marks={msMarks} hl={hlMs} onMark={onMark} />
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
            msDays={msDays}
            hlMs={hlMs}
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
            reveal={reveal}
            onReveal={onReveal}
            onToggleSelect={stable.toggleSelect}
            onToggleCollapse={stable.toggleCollapse}
            {...ed.body}
          />}
        </div>
        {/* 右クリックした日の列を、ヘッダの下から下端まで薄く示す */}
        {menu?.kind === 'day' && (() => {
          const left = TABLE_W + (menu.day - range.start) * ppd - view.left
          return left >= TABLE_W && <div className="markday" style={{ left, top: 44, width: Math.max(ppd, 2) }} />
        })()}
        {/* 表とガントの境目（ドラッグで件名列の幅を変える）。たたんでいるときは出さない */}
        {/* ドラッグ中、カーソル横に動かす量と件数 */}
        {ed.overlays}
        {!ui.folded && (
          <div className={`splitter ${dragging ? 'on' : ''}`} style={{ left: TABLE_W - 1, top: 44 }} title="ドラッグで表の幅を調整" onPointerDown={onSplitDown} />
        )}
      </div>
      {person && <PersonPanel person={person} people={meta?.users.map(u => u.name) ?? []} onPerson={setPerson} onOpen={k => ed.openEdit(k)} onClose={() => setPerson(null)} />}
      {aiOpen && <AiPanel projectKey={projectKey} world={aiWorld} selected={[...selected]} onIssue={revealIssue} apply={applyProposal} onClose={() => useAiPrefs.getState().setOpen(false)} />}
      </div>

      {menu?.kind === 'cols' && (
        <Menu x={menu.x} y={menu.y} anchor={menu.anchor} onClose={closeMenu}>
          <div className="t">表示する列</div>
          {COL_DEFS.map(d => (
            <MenuItem key={d.id} check={ui.columns.includes(d.id)} onClick={() => ui.toggleColumn(d.id)}>{d.menu}</MenuItem>
          ))}
          {fieldNames.length > 0 && <div className="t">このプロジェクトの属性</div>}
          {fieldNames.map(n => (
            <MenuItem key={n} check={ui.columns.includes(customCol(n))} onClick={() => ui.toggleColumn(customCol(n))}>{n}</MenuItem>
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

      {ed.layers}
      {addingMs && (
        <MilestoneDialog projectName={project.name} onCancel={() => setAddingMs(false)} onSubmit={async d => {
          const r = await createMilestone(projectKey, d)
          if (!r.ok) return errorText(r.error)
          setAddingMs(false)
          setToast({ id: Date.now(), text: `マイルストーン「${d.name.trim()}」を追加しました` })
          return null
        }} />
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
