// プロジェクト横断の「人」：その人が抱えている課題（全プロジェクト・完了以外）を、プロジェクトのガントと同じ見た目で出す。
// プロジェクトごとにまとめ、その中はプロジェクトのガントと同じくマイルストーン→親→子。上に週ごとの負荷
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TopBar, Seg, Btn, FoldButtons, TSep } from '../components/parts.tsx'
import { usePan } from '../components/usePan.ts'
import { TimeHeader } from '../components/TimeHeader.tsx'
import { GanttBody, type Col } from '../components/GanttBody.tsx'
import { useIssueEdit } from './useIssueEdit.tsx'
import { useAiSide } from './useAiSide.tsx'
import { useAiPrefs } from '../store/ai.ts'
import { useCrossIssues, useExternalFor, useIssueUrl, useProjectInfo } from '../components/PersonPanel.tsx'
import { Blank, SkeletonRows } from '../components/states.tsx'
import { ensureExtMeta, refresh, today, useData } from '../store/data.ts'
import { MAC, keyLabel } from '../store/mode.ts'
import { useUi } from '../store/ui.ts'
import { fmtMD, mondayOf, type Day } from '../lib/date.ts'
import { isDone, planSpan } from '../lib/bars.ts'
import { useMilestoneEdit } from './useMilestoneEdit.tsx'
import { PPD, ZOOMS, ZOOM_LABEL, fullRange, includeDay, type Zoom } from '../lib/timeline.ts'
import { buildRows, NO_FILTERS, type Row, collapsibleIds } from '../lib/tree.ts'
import { shortNames } from '../lib/names.ts'
import { CHECK_W, COL_DEFS, colDef, NAME_MAX, NAME_MIN, NAME_W, visibleCols } from '../lib/columns.ts'
import { bucket, heat, SQ_COLORS, weekStarts } from '../lib/load.ts'

/** 負荷を出す週数（半年） */
const WEEKS = 26

export function PersonView({ name }: { name: string }) {
  const ui = useUi()
  const busy = useData(s => Object.values(s.load).some(l => l.state === 'loading' || l.busy))
  const ready = useData(s => s.ready)
  const me = useData(s => s.spaces[0]?.userName)
  const allIssues = useData(s => s.issues)
  // 登録外のプロジェクトのマイルストーンは、書き込みに要る情報を読んだあとから出る
  const regMilestones = useData(s => s.milestones)
  const extMilestones = useData(s => s.ext.milestones)
  const allMilestones = useMemo(() => [...regMilestones, ...(extMilestones ?? [])], [regMilestones, extMilestones])
  const cross = useCrossIssues()
  useExternalFor([name])
  const info = useProjectInfo()
  // 負荷と同じく親は出さない（子で見る）
  const mine = useMemo(() => cross.filter(i => i.assignee === name), [cross, name])

  // 列：プロジェクトのガントで選んでいる列と同じ（担当はみな同じ人なので出さない）
  const nameW = Number.isFinite(ui.nameWidth) ? Math.min(NAME_MAX, Math.max(NAME_MIN, ui.nameWidth)) : NAME_W
  const cols = useMemo<Col[]>(() => {
    const vis = visibleCols(ui.columns, false).filter(c => c !== 'assignee')
    const out: Col[] = [{ id: 'check', label: '', width: CHECK_W }]
    if (vis.includes('key')) out.push({ id: 'key', label: 'キー', width: COL_DEFS[0].width })
    out.push({ id: 'name', label: '件名', width: nameW })
    for (const id of vis) if (id !== 'key') out.push({ id, ...colDef(id) })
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
  // 行の組み立て（「全部閉じる」で、全部開いたときの行も作るので関数にしておく）
  const buildAll = (collapsed: ReadonlySet<string>): Row[] => {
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
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => buildAll(collapsed), [groups, info, collapsed, allMilestones, name])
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
  // 期間に入れるマイルストーンは、この人の課題が属するものだけ（プロジェクトの古いマイルストーンで左が空かないように）
  const range = useMemo(() => {
    const used = new Set(mine.flatMap(i => (i.milestoneId != null ? [i.milestoneId] : [])))
    return includeDay(fullRange(mine, allMilestones.filter(m => keys.has(m.projectKey) && used.has(m.id)), today), today - 14)
  }, [mine, allMilestones, keys])
  // 「今日へ」で左端にする日（今日の1週前の月曜）
  const todayLeft = mondayOf(today) - 7
  // 「先頭へ」で左端にする日：完了していない課題の一番古い予定の開始日（全部完了なら完了も含めて、なければ今日の1週前）
  const first = useMemo(() => {
    let open = Infinity, all = Infinity
    for (const i of mine) {
      const ps = planSpan(i)
      if (!ps) continue
      all = Math.min(all, ps.start)
      if (!isDone(i)) open = Math.min(open, ps.start)
    }
    return Number.isFinite(open) ? open : Number.isFinite(all) ? all : todayLeft
  }, [mine, todayLeft])
  const axis = useMemo(() => {
    const days = Math.floor(view.width / ppd)
    // 右を足りるだけ延ばす。足りないと「今日へ」がスクロールの端で止まり、今日が真ん中より右に来て左が空く
    return { start: range.start, end: Math.max(range.end, range.start + days - 1, todayLeft + days - 1, first + days - 1) }
  }, [range, view.width, ppd, todayLeft, first])
  const tw = (axis.end - axis.start + 1) * ppd
  // 日程を動かして全体の範囲の左端が変わっても、見ている位置がずれないようにする
  const prevStart = useRef(range.start)
  useLayoutEffect(() => {
    const el = scroller.current, d = prevStart.current - range.start
    prevStart.current = range.start
    if (el && d) el.scrollLeft += d * ppd
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.start])
  /** バーをドラッグ中（ズームなど他の操作を止める） */
  const dragRef = useRef(false)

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
    if (el) el.scrollLeft = (todayLeft - range.start) * ppd
  }, [range.start, ppd, todayLeft])
  // 表の端にぴったり付けると列の境目に隠れて見えにくいので、ガントと同じく少し右に置く
  const toFirst = () => {
    const el = scroller.current
    if (el) el.scrollLeft = Math.max(0, (first - range.start) * ppd - 40)
  }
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
      // ドラッグ中はズームしない（動かす量の計算がずれるので）
      if (dragRef.current) return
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

  // 編集：プロジェクトのガントと同じ操作（課題ごとにそのプロジェクトの選択肢で変える）
  const urlOf = useIssueUrl()
  // 登録外のプロジェクトの課題も、書き込みに要る情報（状態・メンバーなど）をそのプロジェクトの分だけ読んでから変えられる
  const projects = useData(s => s.projects)
  const extProjects = useData(s => s.ext.projects)
  const editKeys = useMemo(() => new Set(groups.map(g => g[0]).filter(k => projects.some(p => p.key === k) || extProjects.some(p => p.key === k))), [groups, projects, extProjects])
  const loads = useData(s => s.load)
  useEffect(() => {
    for (const k of editKeys) if (!projects.some(p => p.key === k) && !loads[k]) void ensureExtMeta(k)
  }, [editKeys, projects, loads])
  const wrapRef = useRef<HTMLDivElement>(null)
  const ed = useIssueEdit({
    projectKeys: editKeys, shown: mine, selected, setSelected, toggleSelect, scroller, wrapRef, tableRef, dragRef, ppd, names, msNames,
    menuOpen: false, urlOf,
    addedNote: i => (i.assignee !== name ? `（${i.assignee ? '担当がほかの人' : '担当が未設定'}なので、ここには出ません）` : i.parentKey ? '（親の課題はこの画面では子で見るので、親の行は出なくなります）' : '')
  })
  // マイルストーンの編集（課題と同じく、読み込み中・失敗のあとは変えない。キーの形でプロジェクトを渡す）
  const msEd = useMilestoneEdit({ setToast: ed.setToast, ppd, projectName: pk => info.get(pk)?.name ?? pk, lockOf: pk => ed.lockOf(`${pk}-0`) })


  // AI相談：この人が担当している課題（全プロジェクト）を対象に。会話は人ごとに分ける
  const ai = useAiSide({
    threadKey: `@${name}`, ed, rows, selected, setSelected, scroller, tableW: TABLE_W,
    world: () => {
      const ap = useAiPrefs.getState()
      const st = useData.getState()
      const membersOf = (k: string) => st.meta[k]?.users.map(u => u.name) ?? []
      return {
        today, projectKey: `@${name}`, projectName: `${name}さんの担当（全プロジェクト）`, person: name,
        issues: mine, cross: [...st.issues, ...st.ext.issues], milestones: allMilestones,
        members: [...new Set([...keys].flatMap(membersOf))], membersOf,
        capacity: ap.capacity, sendSummary: ap.sendSummary,
        projectNames: new Map([...st.projects, ...st.ext.projects].map(p => [p.key, p.name])),
        lockOf: ed.lockOf
      }
    }
  })

  return (
    <main className="main" style={{ ['--rpanel' as string]: `${ai.open ? ai.width : 0}px` }}>
      <TopBar title="全プロジェクト" sub={name === me ? `${name}（自分）` : name}>
        <Seg items={ZOOMS.map(z => [z, ZOOM_LABEL[z]] as [Zoom, string])} value={zoom} onChange={changeZoom} />
        <Btn icon="arrow-bar-to-left" title="先頭へ（完了していない一番古い課題が見える位置）" onClick={toFirst} />
        <Btn icon="focus-2" title="今日へ（今日が見える位置）" onClick={toToday} />
        <TSep />
        <button className={`btn icon aibtn ${ai.open ? 'on' : ''}`} title={`AIに相談（${keyLabel('J')}）`} aria-label="AIに相談" aria-pressed={ai.open} onClick={ai.toggle}><i className="ti ti-message-chatbot" /></button>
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
        <FoldButtons onOpenAll={() => setCollapsed(new Set())} onCloseAll={() => setCollapsed(new Set(collapsibleIds(buildAll(new Set()))))} />
        <Seg items={[['on', '見込みを表示'], ['off', '予定と実績のみ']]} value={ui.forecast ? 'on' : 'off'} onChange={v => ui.setForecast(v === 'on')} />
      </div>
      <div className="gsplit">
        <div className="gwrap" ref={wrapRef}>
          <div className={`grid gscroll ${panning ? 'panning' : ''}`} ref={scroller} onScroll={sync} onPointerDown={onPanDown}>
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
              reveal={ai.reveal}
              onReveal={ai.onReveal}
              onToggleSelect={toggleSelect}
              onToggleCollapse={toggleCollapse}
              onEditMs={msEd.onEditMs}
              onMsDown={msEd.onMsDown}
              msDrag={msEd.msDrag}
              {...ed.body}
            />}
          </div>
          {ed.overlays}
        </div>
        {ai.panel}
      </div>
      {ed.layers}
      {msEd.layer}
    </main>
  )
}
