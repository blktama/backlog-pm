// プロジェクト横断の「人」：その人が抱えている課題（全プロジェクト・完了以外）を、プロジェクトのガントと同じ見た目で出す。
// プロジェクトごとにまとめ、その中はプロジェクトのガントと同じくマイルストーン→親→子。上に週ごとの負荷
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TopBar, Seg, Btn } from '../components/parts.tsx'
import { usePan } from '../components/usePan.ts'
import { TimeHeader } from '../components/TimeHeader.tsx'
import { GanttBody, type Col, type EditCol } from '../components/GanttBody.tsx'
import { EditIssueDialog } from '../components/IssueDialog.tsx'
import { useCrossIssues, useExternalFor, useIssueUrl, useProjectInfo } from '../components/PersonPanel.tsx'
import { Blank, SkeletonRows } from '../components/states.tsx'
import { ValuePicker, type PickData } from '../components/Edit.tsx'
import { fillActuals, refresh, today, useData } from '../store/data.ts'
import { before, type Edit } from '../lib/edit.ts'
import type { Issue } from '../lib/types.ts'
import { DEMO, MAC } from '../store/mode.ts'
import { useUi } from '../store/ui.ts'
import { fmtMD, mondayOf, type Day } from '../lib/date.ts'
import { PPD, ZOOMS, ZOOM_LABEL, fullRange, includeDay, type Zoom } from '../lib/timeline.ts'
import { buildRows, NO_FILTERS, type Row } from '../lib/tree.ts'
import { shortNames } from '../lib/names.ts'
import { CHECK_W, COL_DEFS, NAME_MAX, NAME_MIN, NAME_W, visibleCols } from '../lib/columns.ts'
import { bucket, heat, SQ_COLORS, weekStarts } from '../lib/load.ts'

/** 負荷を出す週数（半年） */
const WEEKS = 26

/** 人の画面で押して変えられる列（担当はみな同じ人なので状態だけ） */
const STATUS_ONLY: EditCol[] = ['status']

export function PersonView({ name }: { name: string }) {
  const ui = useUi()
  const busy = useData(s => Object.values(s.load).some(l => l.state === 'loading' || l.busy))
  const ready = useData(s => s.ready)
  const me = useData(s => s.spaces[0]?.userName)
  const allIssues = useData(s => s.issues)
  const allMilestones = useData(s => s.milestones)
  const cross = useCrossIssues()
  useExternalFor([name])
  const info = useProjectInfo()
  const mine = useMemo(() => cross.filter(i => i.assignee === name), [cross, name])

  // 列：プロジェクトのガントで選んでいる列と同じ（担当はみな同じ人なので出さない）
  const nameW = Number.isFinite(ui.nameWidth) ? Math.min(NAME_MAX, Math.max(NAME_MIN, ui.nameWidth)) : NAME_W
  const cols = useMemo<Col[]>(() => {
    const vis: string[] = visibleCols(ui.columns, false).filter(c => c !== 'assignee')
    const out: Col[] = [{ id: 'check', label: '', width: CHECK_W }]
    if (vis.includes('key')) out.push({ id: 'key', label: 'キー', width: COL_DEFS[0].width })
    out.push({ id: 'name', label: '件名', width: nameW })
    for (const d of COL_DEFS) if (d.id !== 'key' && vis.includes(d.id)) out.push({ id: d.id, label: d.label, width: d.width })
    return out
  }, [ui.columns, nameW])
  const TABLE_W = cols.reduce((a, c) => a + c.width, 0) + 1
  const tableRef = useRef(TABLE_W)
  tableRef.current = TABLE_W

  // 行：プロジェクト（左メニューの順、登録外は後ろ）ごとに見出し、その中はプロジェクトのガントと同じ組み立て
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const groups = useMemo(() => {
    const m = new Map<string, typeof mine>()
    for (const i of mine) m.set(i.projectKey, [...(m.get(i.projectKey) ?? []), i])
    return [...m.entries()].sort((a, b) => (info.get(a[0])?.order ?? 999) - (info.get(b[0])?.order ?? 999))
  }, [mine, info])
  const rows = useMemo(() => {
    const out: Row[] = []
    for (const [k, list] of groups) {
      const pid = `p:${k}`
      out.push({ kind: 'proj', id: pid, name: info.get(k)?.name ?? k, color: info.get(k)?.color ?? 'var(--tx3)', count: list.length, collapsed: collapsed.has(pid) })
      if (collapsed.has(pid)) continue
      // マイルストーンの行IDはプロジェクトごとに分ける（「なし」が重ならないように）
      const pre = `${k}|`
      const inner = new Set([...collapsed].flatMap(c => (c.startsWith(pre) ? [c.slice(pre.length)] : c.includes('|') ? [] : [c])))
      for (const r of buildRows(list, allMilestones.filter(m => m.projectKey === k), NO_FILTERS, { flat: false, collapsed: inner, today, me: name })) {
        out.push(r.kind === 'ms' ? { ...r, id: pre + r.id } : r)
      }
    }
    return out
  }, [groups, info, collapsed, allMilestones, name])
  const toggleCollapse = useCallback((id: string) => setCollapsed(s => {
    const n = new Set(s)
    if (!n.delete(id)) n.add(id)
    return n
  }), [])
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const toggleSelect = useCallback((k: string) => setSelected(s => {
    const n = new Set(s)
    if (!n.delete(k)) n.add(k)
    return n
  }), [])

  const names = useMemo(() => shortNames(allIssues.flatMap(i => (i.assignee ? [i.assignee] : []))), [allIssues])
  const msNames = useMemo(() => new Map(allMilestones.map(m => [m.id, m.name])), [allMilestones])

  // 時間軸：課題の全期間と、今日の2週前から
  const [zoom, setZoom] = useState<Zoom>('week')
  const ppd = PPD[zoom]
  const scroller = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ left: 0, top: 0, width: 0, height: 0 })
  const keys = useMemo(() => new Set(groups.map(g => g[0])), [groups])
  const range = useMemo(
    () => includeDay(fullRange(mine, allMilestones.filter(m => keys.has(m.projectKey)), today), today - 14),
    [mine, allMilestones, keys]
  )
  const axis = useMemo(() => {
    const days = Math.floor(view.width / ppd)
    return { start: range.start, end: Math.max(range.end, range.start + days - 1) }
  }, [range, view.width, ppd])
  const tw = (axis.end - axis.start + 1) * ppd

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
  useEffect(sync, [TABLE_W])
  const { panning, onPanDown } = usePan(scroller, t => !t.closest('.hit, .hdl, .b, button, input, a'))

  // 開いたときと人を変えたときは、今日の1週前を左端に
  const toToday = useCallback(() => {
    const el = scroller.current
    if (el) el.scrollLeft = (mondayOf(today) - 7 - range.start) * ppd
  }, [range.start, ppd])
  const placed = useRef('')
  useLayoutEffect(() => {
    if (!ready || placed.current === name || view.width <= 0) return
    placed.current = name
    toToday()
  }, [ready, name, view.width, toToday])
  // ズームを変えても、左端の日を保つ
  const zoomAnchor = useRef<Day | null>(null)
  const changeZoom = (z: Zoom) => {
    const el = scroller.current
    if (el) zoomAnchor.current = range.start + el.scrollLeft / ppd
    setZoom(z)
  }
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && zoomAnchor.current != null) el.scrollLeft = (zoomAnchor.current - range.start) * ppd
    zoomAnchor.current = null
    sync()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom])
  // Ctrl（Macは⌘も）＋ホイールで段階ズーム
  const zoomRef = useRef({ zoom, changeZoom })
  zoomRef.current = { zoom, changeZoom }
  useEffect(() => {
    const el = scroller.current!
    let acc = 0
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !(MAC && e.metaKey)) return
      e.preventDefault()
      acc += e.deltaY
      if (Math.abs(acc) < 100) return
      const dir = acc > 0 ? 1 : -1
      acc = 0
      const i = ZOOMS.indexOf(zoomRef.current.zoom) + dir
      if (i >= 0 && i < ZOOMS.length) zoomRef.current.changeZoom(ZOOMS[i])
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => {
      el.removeEventListener('wheel', onWheel)
      ro.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 週ごとの負荷（今週から半年）
  const weeks = useMemo(() => weekStarts(mondayOf(today), WEEKS), [])
  const cells = useMemo(() => heat(mine, [name], weeks).get(name) ?? [], [mine, name, weeks])

  // 編集：登録したプロジェクトの課題だけ（ダブルクリック）。Backlogで開くのは課題キーから
  const [editFor, setEditFor] = useState<string | null>(null)
  const meta = useData(s => s.meta)
  const load = useData(s => s.load)
  const projectOf = (key: string) => key.slice(0, key.lastIndexOf('-'))
  /** その課題のプロジェクトの選択肢。読み込み中・再取得に失敗している・登録外のプロジェクトでは null（変えない） */
  const dataFor = useCallback((key: string): PickData | null => {
    const k = projectOf(key)
    const m = meta[k], ld = load[k]
    if (!m || ld?.state !== 'ok' || ld.error) return null
    return { meta: m, milestones: allMilestones.filter(x => x.projectKey === k), issues: allIssues.filter(i => i.projectKey === k), names, fields: ld.fields ?? [] }
  }, [meta, load, allMilestones, allIssues, names])
  const pickData = useMemo(() => (editFor ? dataFor(editFor) : null), [editFor, dataFor])
  // 状態のセルを押すと値の一覧（プロジェクトのガントと同じ）。すぐBacklogへ反映し、トーストの「取り消し」で戻す
  const [pick, setPick] = useState<{ key: string; x: number; y: number; anchor: HTMLElement; data: PickData } | null>(null)
  const [toast, setToast] = useState<{ id: number; text: string; undo?: Edit[]; err?: boolean } | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.undo ? 8000 : 3000)
    return () => clearTimeout(t)
  }, [toast])
  const onCellClick = useCallback((e: React.MouseEvent, is: Issue, col: string) => {
    if (col !== 'status') return
    const d = dataFor(is.key)
    if (!d) { setToast({ id: Date.now(), text: '読み込みが終わっていないか、登録していないプロジェクトの課題なので変えられません', err: true }); return }
    const r = e.currentTarget.getBoundingClientRect()
    setPick({ key: is.key, x: r.left, y: r.bottom + 4, anchor: e.currentTarget as HTMLElement, data: d })
  }, [dataFor])
  const setStatus = (key: string, status: string) => {
    const cur = allIssues.find(i => i.key === key)
    if (!cur || cur.status === status) return
    // 実績日の自動入力も含めて、取り消しで元に戻るように先に足す
    const list = fillActuals([{ key, status }])
    useData.getState().writeEdits(list)
    setToast({ id: Date.now(), text: `${key} を「${status}」にしました`, undo: list.map(x => before(cur, x)) })
  }
  // 登録したプロジェクトの課題は編集画面、登録外（編集に要る情報を読んでいない）はBacklogのページを開く
  const urlOf = useIssueUrl()
  const registered = useMemo(() => new Set(allIssues.map(i => i.key)), [allIssues])
  const onOpenIssue = useCallback((is: { key: string }) => { const u = urlOf(is.key); if (u) window.open(u) }, [urlOf])
  const onEdit = useCallback((is: { key: string }) => { if (registered.has(is.key)) setEditFor(is.key); else onOpenIssue(is) }, [registered, onOpenIssue])
  const noop = useCallback(() => {}, [])

  return (
    <main className="main">
      <TopBar title="全プロジェクト" sub={name === me ? `${name}（自分）` : name}>
        <Seg items={ZOOMS.map(z => [z, ZOOM_LABEL[z]] as [Zoom, string])} value={zoom} onChange={changeZoom} />
        <button className="btn" onClick={toToday}><i className="ti ti-focus-2" />今日へ</button>
        <Btn icon={`refresh ${busy ? 'spin' : ''}`} title="Backlogから再取得" onClick={() => void refresh('full')} />
      </TopBar>
      <div className="bar2 pload">
        <span className="lbl">負荷（週ごと・全プロジェクト）</span>
        <span className="cells">
          {cells.map((c, k) => (
            <span key={k} className="sqm" style={{ background: SQ_COLORS[bucket(c.issues.length)] }}
              title={`${fmtMD(weeks[k])}〜 ${c.issues.length}件${c.hours ? `・${Math.round(c.hours * 10) / 10}h` : ''}`} />
          ))}
        </span>
        <span className="lbl">{fmtMD(weeks[0])}〜{fmtMD(weeks[WEEKS - 1] + 6)}</span>
        <span className="sp" />
        <span className="lbl">完了以外 {mine.length}件</span>
        <Seg items={[['on', '見込みを表示'], ['off', '予定と実績のみ']]} value={ui.forecast ? 'on' : 'off'} onChange={v => ui.setForecast(v === 'on')} />
      </div>
      <div className="gsplit">
        <div className="gwrap">
          <div className={`grid gscroll ro ${panning ? 'panning' : ''}`} ref={scroller} onScroll={sync} onPointerDown={onPanDown}>
            <div className="hd" style={{ width: Math.floor(TABLE_W + tw) }}>
              <div className="cols">
                {cols.map(c => <div key={c.id} className="c" style={{ width: c.width }}>{c.label}</div>)}
              </div>
              <TimeHeader range={axis} zoom={zoom} today={today} width={Math.floor(tw)} />
            </div>
            {!ready ? <SkeletonRows cols={cols} width={Math.floor(TABLE_W + tw)} />
            : !rows.length ? <Blank icon="mood-empty" title="抱えている課題はありません">完了以外で、この人が担当している課題はありません。</Blank>
            : <GanttBody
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
              onToggleSelect={toggleSelect}
              onToggleCollapse={toggleCollapse}
              drag={null}
              onBarDown={noop}
              onOpenIssue={DEMO ? undefined : onOpenIssue}
              onEdit={onEdit}
              onCellClick={onCellClick}
              editCols={STATUS_ONLY}
            />}
          </div>
        </div>
      </div>
      {pick && (
        <ValuePicker kind="status" x={pick.x} y={pick.y} anchor={pick.anchor} data={pick.data}
          targets={allIssues.filter(i => i.key === pick.key)}
          onPick={v => { if (typeof v === 'string') setStatus(pick.key, v); setPick(null) }} onClose={() => setPick(null)} />
      )}
      {toast && (
        <div key={toast.id} className="toast" role="status">
          {toast.err ? <span className="ngc"><i className="ti ti-exclamation-mark" /></span> : <span className="okc"><i className="ti ti-check" /></span>}
          {toast.text}
          {toast.undo && <button type="button" onClick={() => { useData.getState().writeEdits(toast.undo!); setToast(null) }}>取り消し</button>}
        </div>
      )}
      {editFor && pickData && (
        <EditIssueDialog key={editFor} issueKey={editFor} data={pickData} onClose={() => setEditFor(null)}
          onOpenBacklog={urlOf(editFor) ? () => window.open(urlOf(editFor)!) : undefined} />
      )}
    </main>
  )
}
