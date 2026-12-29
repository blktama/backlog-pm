// 大線表（モック masterplan / masterplan-all）。報告用に、工程（マイルストーン）単位で全体の予定を1画面に収める。
// projectKey あり：そのプロジェクトの工程を1行ずつ。なし：全プロジェクトを1行ずつ（▸で工程を開く）
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TopBar, Seg, Btn, FoldButtons, TSep } from '../components/parts.tsx'
import { ExportMenu, baseName } from '../components/Export.tsx'
import { Blank, LoadError } from '../components/states.tsx'
import { CondMenu, condChips, SaveViewPop, type CondKind, type PickData } from '../components/Edit.tsx'
import { Menu } from '../components/Menu.tsx'
import { useUi, DEFAULT_PLAN, PLAN_NAME_MAX, PLAN_NAME_MIN, PLAN_NAME_W, withoutFilter, type FilterId, type PlanPrefs } from '../store/ui.ts'
import { effectiveFilters, matches, NO_FILTERS, STD_STATUS_ORDER, type Filters } from '../lib/tree.ts'
import { shortNames } from '../lib/names.ts'
import { refresh, today, useData, useIssues } from '../store/data.ts'
import { rollupParents } from '../lib/rollup.ts'
import { addMonths, firstOfMonth, fmtMD, toDate, toDay, toIso, type Day } from '../lib/date.ts'
import { scheduleGaps, clampWeeks } from '../lib/gaps.ts'
import { planSpan } from '../lib/bars.ts'
import { buildGroupPhases, buildPhases, projectLine, zigDay, type Phase, type PhaseItem, type ProjectLine } from '../lib/masterplan.ts'
import { snapshotHtml } from '../lib/snapshot.ts'
import { fetchedText } from '../lib/backlog.ts'
import { buildPlanXlsx, type PlanSheetRow } from '../lib/planExcel.ts'
import type { Project } from '../lib/types.ts'
import { filterFields, groupOptions, groupersOf, listFields } from '../lib/grouping.ts'
import { GroupMenu, groupLabel } from '../components/GroupMenu.tsx'
import { useJump } from '../store/jump.ts'
import { useMilestoneEdit } from './useMilestoneEdit.tsx'
import type { Toast } from './useIssueEdit.tsx'
import { useAiSide } from './useAiSide.tsx'
import { useAiPrefs } from '../store/ai.ts'
import { keyLabel } from '../store/mode.ts'

/** 行の高さ：工程・大きな課題・全プロジェクトのプロジェクト行（一覧しやすいよう詰める） */
const RH = 32, KH = 24, PH = 64
/** 備考の列の幅 */
const MEMO_W = 260

const ym = (d: Day) => toIso(d).slice(0, 7)
const fromYm = (s: string | null): Day | null => (s && /^\d{4}-\d{2}$/.test(s) ? toDay(`${s}-01`) : null)

/** 描く1行 */
type Line =
  | { kind: 'phase'; id: string; p: Phase; pj: Project; indent: boolean }
  | { kind: 'item'; id: string; it: PhaseItem; level: number }
  | { kind: 'project'; id: string; pj: Project; line: ProjectLine }

export function MasterplanView({ projectKey }: { projectKey?: string }) {
  const prefs: PlanPrefs = { ...DEFAULT_PLAN, ...useUi(s => s.plan) }
  const setPlan = useUi(s => s.setPlan)
  // 表示を保存（全プロジェクトの大線表だけ）
  const curView = useUi(s => s.view)
  const savePlanView = useUi(s => s.savePlanView)
  const [saveV, setSaveV] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null)
  /** 全プロジェクト大線表の「プロジェクト」選択メニュー */
  const [pjMenu, setPjMenu] = useState<HTMLElement | null>(null)
  const setScreen = useUi(s => s.setScreen)
  const allProjects = useData(s => s.projects)
  const load = useData(s => s.load)
  const milestones = useData(s => s.milestones)
  // 親の日付は子から計算する（ガントと同じ）
  const raw = useIssues(s => s.issues)
  const issues = useMemo(() => rollupParents(raw), [raw])
  const one = projectKey ? allProjects.find(p => p.key === projectKey) ?? null : null
  const projects = useMemo(
    () => (one ? [one] : allProjects.filter(p => !prefs.projects || prefs.projects.includes(p.key))),
    [one, allProjects, prefs.projects]
  )
  const loading = projects.some(p => !load[p.key] || load[p.key].state === 'loading')
  // 読み込めなかったプロジェクト（課題を持っていないので、工程も出せない）
  const broken = projects.filter(p => load[p.key]?.state === 'error')

  // まとめ方（プロジェクトの大線表だけ。ガントと同じ設定）
  const setGroup = useUi(s => s.setGroup)
  const savedGroup = useUi(s => (projectKey ? s.gantt[projectKey]?.group : undefined))
  const fieldDefs = useData(s => (projectKey ? s.load[projectKey]?.fields : undefined))
  const lists = useMemo(() => listFields(fieldDefs ?? []), [fieldDefs])
  const conditionFields = useMemo(() => filterFields(fieldDefs ?? []), [fieldDefs])
  const groupOpts = useMemo(() => groupOptions(lists), [lists])
  const groupers = useMemo(
    () => (projectKey ? groupersOf(savedGroup, lists, milestones.filter(m => m.projectKey === projectKey), issues.filter(i => i.projectKey === projectKey)) : []),
    [projectKey, savedGroup, lists, milestones, issues]
  )
  const groupKeys = groupers.map(g => g.key)

  // 条件（プロジェクトの大線表だけ。ガントと同じ項目。工程の進み・期間は条件に合う課題で数える）
  const meta = useData(s => (projectKey ? s.meta[projectKey] : undefined))
  const projectLoad = projectKey ? load[projectKey] : undefined
  const me = useData(s => (s.spaces.find(x => x.host === one?.host) ?? s.spaces[0])?.userName ?? '')
  const pIssues = useMemo(() => (projectKey ? issues.filter(i => i.projectKey === projectKey) : []), [projectKey, issues])
  const pMilestones = useMemo(() => (projectKey ? milestones.filter(m => m.projectKey === projectKey) : []), [projectKey, milestones])
  const statusOrder = useMemo(
    () => (meta?.statuses ? meta.statuses.map(s => s.name) : [...new Set([...STD_STATUS_ORDER, ...pIssues.map(i => i.status)])]),
    [meta, pIssues]
  )
  const savedFilters = projectKey ? prefs.filters?.[projectKey] : undefined
  const rawFilters = useMemo<Filters>(() => ({ ...NO_FILTERS, ...savedFilters, sort: null }), [savedFilters])
  const filters = useMemo(() => effectiveFilters(rawFilters, statusOrder), [rawFilters, statusOrder])
  const setFilters = (f: Filters) => { if (projectKey) setPlan({ filters: { ...prefs.filters, [projectKey]: f } }) }
  const names = useMemo(() => shortNames(pIssues.flatMap(i => (i.assignee ? [i.assignee] : []))), [pIssues])
  const msNames = useMemo(() => new Map(pMilestones.map(m => [m.id, m.name])), [pMilestones])
  const condList = one ? condChips(filters, names, msNames, conditionFields) : []
  const filtering = condList.length > 0
  const types = useMemo(() => [...new Set(pIssues.flatMap(i => (i.issueType ? [i.issueType] : [])))], [pIssues])
  const pickData: PickData | null = useMemo(
    () => (projectKey && meta && projectLoad?.state === 'ok' ? { meta, milestones: pMilestones, issues: pIssues, names, fields: fieldDefs ?? [] } : null),
    [projectKey, meta, projectLoad?.state, pMilestones, pIssues, names, fieldDefs]
  )
  const [cond, setCond] = useState<{ x: number; y: number; anchor: HTMLElement; initial?: CondKind } | null>(null)
  const openCond = (el: HTMLElement, initial?: CondKind) => {
    const r = el.getBoundingClientRect()
    setCond(c => (c && c.anchor === el ? null : { x: r.left, y: r.bottom + 6, anchor: el, initial }))
  }
  /** 条件に合う課題だけ（合わない親は残さない。親の期間・件数で工程の期間や進みがゆがまないように。親のない子は自分で大きな課題になる） */
  const keepMatched = (list: typeof issues) => {
    if (!filtering) return list
    // 「期日越え」の条件のために、課題（なければ親）のマイルストーンの期日を渡す
    const msDue = new Map(pMilestones.map(m => [m.id, m.due]))
    const byKey = new Map(list.map(i => [i.key, i]))
    const msDueOf = (i: (typeof list)[number]) => {
      const id = i.milestoneId ?? (i.parentKey ? byKey.get(i.parentKey)?.milestoneId : null)
      return id != null ? msDue.get(id) ?? null : null
    }
    return list.filter(i => matches(i, filters, today, me, msDueOf))
  }
  /** 1段目がマイルストーン（今までどおり） */
  const byMs = !groupers.length || groupers[0].key === 'ms'
  const [groupMenu, setGroupMenu] = useState<HTMLElement | null>(null)
  // プロジェクトの大線表：マイルストーンの期日に縦線、見出しに◆と名前。クリックすると、そのマイルストーンの課題がある行を強調する
  const pms = useMemo(
    () => (projectKey ? milestones.filter(m => m.projectKey === projectKey && m.due).map(m => ({ id: m.id, name: m.name, day: toDay(m.due!), due: m.due! })).sort((a, b) => a.day - b.day) : []),
    [projectKey, milestones]
  )
  const [hl, setHl] = useState<number | null>(null)
  const toggleHl = (id: number) => setHl(h => (h === id ? null : id))
  useEffect(() => {
    if (hl == null) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setHl(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hl])
  // プロジェクトが変わった・そのマイルストーンが消えた（期日がなくなった）ら解除
  useEffect(() => { if (hl != null && !pms.some(m => m.id === hl)) setHl(null) }, [pms, hl])
  useEffect(() => setHl(null), [projectKey])
  const msTitle = (m: { name: string; due: string }) => `◆ ${m.name}　${m.due.replaceAll('-', '/')}（クリックで、この課題がある行を強調）`
  /** 行の上の白抜き◆（その行の課題が属しているマイルストーン） */
  const owned = (ids: number[]) => pms.filter(m => ids.includes(m.id) && m.day >= start && m.day <= end).map(m => (
    <i key={m.id} className={`mpo ${hl === m.id ? 'on' : ''}`} style={{ left: x(m.day + 0.5) }} title={msTitle(m)} onClick={e => { e.stopPropagation(); toggleHl(m.id) }} />
  ))
  /** 強調中の行の見た目（強調していなければ空） */
  const hlCls = (ids: number[], self?: number | string | null) => (hl == null ? '' : ids.includes(hl) || self === hl ? 'hl' : 'dim')

  // プロジェクトごとの工程と全体
  const nearWeeks = clampWeeks(useUi(s => s.nearWeeks))
  const issueByKey = useMemo(() => new Map(issues.map(i => [i.key, i])), [issues])
  const childKeys = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const i of issues) if (i.parentKey) m.set(i.parentKey, [...(m.get(i.parentKey) ?? []), i.key])
    return m
  }, [issues])
  const data = useMemo(() => projects.map(pj => {
    const list = issues.filter(i => i.projectKey === pj.key), ms = milestones.filter(m => m.projectKey === pj.key)
    // 条件で絞っているときは、課題のないマイルストーンの工程は出さない
    const kept = one ? keepMatched(list) : list
    const phases = one ? buildGroupPhases(kept, filtering ? ms.filter(m => kept.some(i => i.milestoneId === m.id)) : ms, groupers, today) : buildPhases(list, ms, today)
    // スケジュールの気づき（プロジェクトの大線表だけ）：出している課題で数える
    // 親子の判定が崩れないよう全課題で調べ、件数は出している課題だけで数える
    const gaps = one ? scheduleGaps(list, ms, today, nearWeeks, new Set(kept.map(i => i.key))) : null
    return { pj, phases, line: projectLine(phases, today), gaps, kept }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [projects, issues, milestones, one, groupers, filters, filtering, me, nearWeeks])
  const gaps = one ? data[0]?.gaps ?? null : null
  /** 期日を越えた課題の、予定の最後の日（工程・課題の行で、◆より右を色で見せる） */
  const overEnd = (keys: string[]) => {
    const out: { from: Day; to: Day }[] = []
    for (const k of keys) {
      const d = gaps?.over.get(k), i = issueByKey.get(k)
      const ps = i ? planSpan(i) : null
      if (d === undefined || !ps || ps.end <= d) continue
      out.push({ from: Math.max(d, ps.start - 1), to: ps.end })
    }
    // 重なる・接する範囲はつないで1本にする（半透明の色が重なって濃淡が出ないように）
    out.sort((a, b) => a.from - b.from)
    const merged: { from: Day; to: Day }[] = []
    for (const o of out) {
      const last = merged.at(-1)
      if (last && o.from <= last.to) last.to = Math.max(last.to, o.to)
      else merged.push({ ...o })
    }
    return merged
  }
  /** 行に含まれる課題のキー（まとめの行は中の課題をたどる。課題の行は自分と子） */
  const itemKeys = (it: PhaseItem): string[] => (it.key.startsWith('g:') ? (it.kids ?? []).flatMap(itemKeys) : [it.key, ...(childKeys.get(it.key) ?? [])])
  const overBar = (os: { from: Day; to: Day }[], cls = '') => os.map(o => (
    <div key={`${o.from}-${o.to}`} className={`mpover ${cls}`} style={{ left: x(o.from + 1), width: x(o.to + 1) - x(o.from + 1) }} title="マイルストーンの期日を越えて予定が引かれています" />
  ))

  const open = new Set(prefs.open)
  const toggle = (id: string) => setPlan({ open: open.has(id) ? prefs.open.filter(x => x !== id) : [...prefs.open, id] })

  // 描く行（isOpen：開いている行。全部開く・全部閉じるでは、全部開いたときの行から開ける行を集める）
  const buildLines = (isOpen: (id: string) => boolean) => {
    const out: Line[] = []
    for (const d of data) {
      if (one) {
        for (const p of d.phases) {
          const id = `${d.pj.key}:${p.id ?? '-'}`
          out.push({ kind: 'phase', id, p, pj: d.pj, indent: false })
          if (!isOpen(id)) continue
          // 2段目・3段目のまとめ（中区分・小区分など）は、さらに開くと次の段、最後は中の大きな課題（親課題）が出る
          const push = (items: PhaseItem[], pre: string, level: number) => {
            for (const it of items) {
              const iid = `${pre}:${it.key}`
              out.push({ kind: 'item', id: iid, it, level })
              if (it.kids?.length && isOpen(iid)) push(it.kids, iid, level + 1)
            }
          }
          push(p.items, id, 0)
        }
      } else if (d.line) {
        out.push({ kind: 'project', id: d.pj.key, pj: d.pj, line: d.line })
        if (isOpen(d.pj.key)) for (const p of d.phases) out.push({ kind: 'phase', id: `${d.pj.key}:${p.id ?? '-'}`, p, pj: d.pj, indent: true })
      }
    }
    return out
  }
  const lines = buildLines(id => open.has(id))
  /** 開け閉めできる行（全部開いたとき） */
  const openableIds = () => buildLines(() => true).flatMap(l => (l.kind === 'item' ? (l.it.kids?.length ? [l.id] : []) : l.kind === 'phase' ? (one && l.p.items.length ? [l.id] : []) : [l.id]))
  /** k段目まで出す（1＝全部閉じる）。この画面の行だけを変え、ほかの大線表の開け閉めは残す */
  const foldLevel = (k: number) => {
    const all = buildLines(() => true)
    const ids = new Set(openableIds())
    const lvl = (l: Line) => (l.kind === 'item' ? l.level + 1 : l.kind === 'phase' && l.indent ? 1 : 0)
    setPlan({ open: [...prefs.open.filter(x => !ids.has(x)), ...all.filter(l => ids.has(l.id) && lvl(l) < k - 1).map(l => l.id)] })
  }
  const foldButtons = (
    <FoldButtons levels={one ? (byMs ? ['マイルストーン', ...groupers.slice(1).map(g => g.label)] : groupers.map(g => g.label)) : ['プロジェクト']} onLevel={foldLevel}
      onOpenAll={() => setPlan({ open: [...new Set([...prefs.open, ...openableIds()])] })}
      onCloseAll={() => foldLevel(1)} />
  )
  const hOf = (l: Line) => (l.kind === 'project' ? PH : l.kind === 'item' ? KH : RH)

  // 期間：指定がなければ、工程の全体（見込み・今日を含む）が入る月まで
  const auto = useMemo(() => {
    const ds = data.flatMap(d => (d.line ? [d.line.start, d.line.end, d.line.forecast ?? d.line.end] : []))
    const lo = ds.length ? Math.min(today, ...ds) : today, hi = ds.length ? Math.max(today, ...ds) : today + 180
    return { start: firstOfMonth(lo), end: addMonths(hi, 1) - 1 }
  }, [data])
  const f = fromYm(prefs.from), t = fromYm(prefs.to)
  const start = f ?? auto.start
  const end = Math.max(start + 27, t != null ? addMonths(t, 1) - 1 : auto.end)
  const days = end - start + 1

  // 時間軸の幅は画面の幅に合わせる（報告で1画面に収まるように、横にスクロールさせない）
  const wrapRef = useRef<HTMLDivElement>(null)
  const [wrapW, setWrapW] = useState(0)
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWrapW(el.clientWidth))
    ro.observe(el)
    setWrapW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  // 名前の列の幅（見出しの右端をドラッグで変える。ドラッグ中は手元の値で描き、離したら保存）
  const [dragW, setDragW] = useState<number | null>(null)
  const nameW = Math.round(Math.min(PLAN_NAME_MAX, Math.max(PLAN_NAME_MIN, dragW ?? prefs.nameW ?? PLAN_NAME_W)))
  const onNameResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX, w0 = nameW
    let w = w0
    const move = (ev: PointerEvent) => { w = Math.min(PLAN_NAME_MAX, Math.max(PLAN_NAME_MIN, w0 + ev.clientX - x0)); setDragW(w) }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDragW(null)
      if (w !== w0) setPlan({ nameW: Math.round(w) })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  // 表の左側の幅（名前＋完了。全プロジェクトは見込みも出すので予定の列を残す）
  const LEFT = one ? nameW + 60 : nameW + 190
  // 枠の左右の余白（18px×2）と枠線を除いた幅
  const tw = Math.max(320, wrapW - 36 - LEFT - MEMO_W - 4)
  const ppd = tw / days
  const x = (d: number) => (d - start) * ppd
  const tx = x(today + 0.5)
  // 見出しのマイルストーンの名前：重ならないよう、空いている段に詰める。右端からはみ出すものは左へ寄せる
  const msLabels: { m: (typeof pms)[number]; x: number; lane: number; right: boolean }[] = []
  {
    const ends: number[] = []
    for (const m of pms) {
      if (m.day < start || m.day > end) continue
      const mx = x(m.day + 0.5), w = [...`◆ ${m.name}`].reduce((a, c) => a + (c.charCodeAt(0) > 0xff ? 10.5 : 6.5), 0) + 8
      const right = mx + w > tw
      const l0 = right ? mx - w : mx - 5, r0 = right ? mx + 5 : mx + w
      let lane = ends.findIndex(e => e <= l0)
      if (lane < 0) { lane = ends.length; ends.push(0) }
      ends[lane] = r0
      msLabels.push({ m, x: mx, lane, right })
    }
  }
  const msLanes = Math.max(1, ...msLabels.map(l => l.lane + 1))

  // 月（または四半期）の区切りと見出し。月の幅が狭ければ見出しは2か月おき
  const marks = useMemo(() => {
    const out: { left: number; text: ReactNode; line: boolean }[] = []
    const step = prefs.unit === 'quarter' ? 3 : ppd * 30 < 30 ? 2 : 1
    // 月の幅が「2026年 7月」より狭いと次の月の見出しに重なるので、年を付けた見出しの次は出さない
    const narrow = prefs.unit !== 'quarter' && step === 1 && ppd * 30 < 64
    let prevYr = false
    for (let m = firstOfMonth(start), i = 0; m <= end; m = addMonths(m, 1), i++) {
      const dt = toDate(m), mon = dt.getUTCMonth() + 1
      const q = prefs.unit === 'quarter'
      const yr = mon === 1 || i === 0 ? <span className="yr">{dt.getUTCFullYear()}年</span> : null
      const base = q ? (mon - 1) % 3 === 0 : i % step === 0
      const show: boolean = base && !(narrow && prevYr && !yr)
      if (base) prevYr = show && !!yr
      if (m >= start) out.push({ left: x(m), text: show ? <>{yr}{q ? `${mon}〜${mon + 2}月` : `${mon}月`}</> : null, line: !q || (mon - 1) % 3 === 0 })
    }
    return out
  }, [start, end, ppd, prefs.unit])

  // イナズマ線：今日の線から各行の「進んだ位置」へ折れて、行の境目で戻る
  const zig = useMemo(() => {
    const pts: string[] = [`${tx},0`]
    let y = 0
    for (const l of lines) {
      const h = hOf(l)
      const at = l.kind === 'project' ? l.line.at : l.kind === 'phase' ? l.p.at : l.it.at ?? zigDay(l.it.start, l.it.end, l.it.progress, today)
      const mid = l.kind === 'project' ? 27 : h / 2
      pts.push(`${tx},${y}`, `${x(at)},${y + mid}`, `${tx},${y + h}`)
      y += h
    }
    return { pts: pts.join(' '), h: y }
  }, [lines.map(l => l.id).join('|'), data, ppd, start])

  // 予定・進んだ分・見込みの帯
  /**
   * 工程の帯。課題の予定がある範囲（s〜w）を帯にし、その先の期日（e）までは「課題がまだない期間」として細い点線にする。
   * 済んだ分は、at（課題の予定でいうと済んだ日）があればそこまで、なければ帯の長さ×進み
   */
  const band = (s: Day, e: Day, p: number, fc: Day | null, cls = '', at?: number, w?: Day | null) => {
    const we = w != null && w >= s && w < e ? w : e
    const fill = p >= 1 ? x(we + 1) - x(s) : at != null ? Math.max(0, Math.min(x(at), x(we + 1)) - x(s)) : (x(we + 1) - x(s)) * Math.min(1, p)
    return (
      <>
        <div className={`mpb ${cls}`} style={{ left: x(s), width: x(we + 1) - x(s) }} />
        {we < e && <div className={`mpgap ${cls}`} style={{ left: x(we + 1), width: x(e + 1) - x(we + 1) }} title={`課題がまだない期間 ${fmtMD(we + 1)}〜${fmtMD(e)}`} />}
        {p > 0 && s <= today && fill > 0 && <div className={`mpp ${cls}`} style={{ left: x(s), width: fill, borderRadius: p >= 1 ? 4 : undefined }} />}
        {fc != null && <div className="mpf" style={{ left: x(e + 1), width: x(fc + 1) - x(e + 1) }} />}
      </>
    )
  }
  const dia = (d: Day, top: number) => <div className="dia" style={{ left: x(d + 0.5) - 5, top }} />
  const period = (s: Day, e: Day) => `${fmtMD(s)} 〜 ${fmtMD(e)}`

  const row = (l: Line): ReactNode => {
    if (l.kind === 'project') {
      const { pj, line } = l
      const isOpen = open.has(pj.key)
      return (
        <div key={l.id} className="mpr" style={{ height: PH }}>
          <div className="mpc mnm">
            <i className={`ti ti-chevron-${isOpen ? 'down' : 'right'} tog`} role="button" aria-label={isOpen ? '工程をたたむ' : '工程を開く'} onClick={() => toggle(pj.key)} />
            <span className="dot" style={{ background: pj.color }} />
            <b className="lnk" title={`${pj.name}\nこのプロジェクトの大線表を開く`} onClick={() => setScreen({ kind: 'plan', projectKey: pj.key })}>{pj.name}</b>
          </div>
          <div className="mpc mper col">
            {period(line.start, line.end)}
            {line.forecast != null && <span className="fw">見込み {fmtMD(line.forecast)}</span>}
          </div>
          <div className="mpc mcnt">{line.done} / {line.all}件</div>
          <div className="mpt" style={{ width: tw }}>
            <div className="mpb seg" style={{ left: x(line.start), width: x(line.end + 1) - x(line.start) }} />
            {line.start <= today && <div className="mpp seg" style={{ left: x(line.start), width: Math.max(0, Math.min(x(line.at), x(line.end + 1)) - x(line.start)) }} />}
            {line.forecast != null && <div className="mpf seg" style={{ left: x(line.end + 1), width: x(line.forecast + 1) - x(line.end + 1) }} />}
            {line.phases.filter(p => p.due != null).map((p, i) => (
              <span key={p.id}>
                {dia(p.due!, 12)}
                <div className={`mpl2 ${p === line.current ? 'cur' : ''}`} style={{ left: x(p.due! + 0.5), top: 25 + (i % 3) * 12 }} title={p.memo || undefined}>{p.name} {fmtMD(p.due!)}</div>
              </span>
            ))}
          </div>
          <div className="mpc mmemo" title={line.current?.memo ? `${line.current.name}：${line.current.memo}` : undefined}><span>{line.current?.memo ? `${line.current.name}：${line.current.memo}` : ''}</span></div>
        </div>
      )
    }
    if (l.kind === 'phase') {
      const { p } = l
      const isOpen = open.has(l.id)
      const canOpen = one && p.items.length > 0
      // この行のマイルストーン（編集できる）
      const pm = msOf(p.id)
      return (
        <div key={l.id} className={`mpr ${l.indent ? 'sub' : ''} ${pm ? 'msr' : ''} ${one ? hlCls(p.ms, p.id) : ''}`} style={{ height: RH }}>
          <div className="mpc mnm">
            {canOpen
              ? <i className={`ti ti-chevron-${isOpen ? 'down' : 'right'} tog`} role="button" aria-label={isOpen ? '課題をたたむ' : '課題を開く'} onClick={() => toggle(l.id)} />
              : <i className="ti ti-chevron-right" style={{ visibility: 'hidden' }} />}
            {/* マイルストーンの行はガントの見出しと同じく「◆ 名前　期日 M/D」 */}
            {pm && <span className="msd" aria-hidden="true">◆</span>}
            <b className={p.id == null ? 'none' : ''} title={p.name} onDoubleClick={pm ? () => msEd.onEditMs(pm) : undefined}>{p.name}</b>
            {pm && <span className="msdue">{p.due != null ? `期日 ${fmtMD(p.due)}` : '期日なし'}</span>}
            {pm && (
              <i className="ti ti-pencil mped" role="button" tabIndex={0} title="マイルストーンを編集（名前・日付・説明・完了・削除）"
                onClick={() => msEd.onEditMs(pm)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); msEd.onEditMs(pm) } }} />
            )}
          </div>
          {!one && <div className="mpc mper">{period(p.start, p.end)}</div>}
          <div className="mpc mcnt">{p.all ? `${p.done} / ${p.all}件` : ''}</div>
          <div className="mpt" style={{ width: tw }} title={`${p.name}　${period(p.start, p.end)}${p.forecast ? `　見込み ${fmtMD(p.forecast)}` : ''}`}>
            {band(p.start, p.end, p.progress, p.forecast, '', p.at, p.work)}
            {gaps && overBar(overEnd(pm
              ? data[0].kept.filter(i => i.milestoneId === pm.id || (i.milestoneId == null && i.parentKey && issueByKey.get(i.parentKey)?.milestoneId === pm.id)).map(i => i.key)
              : p.items.flatMap(itemKeys)))}
            {p.due != null && dia(p.due, RH / 2 - 5)}
            {/* マイルストーンごとの工程は、自分の◆があるので出さない */}
            {one && typeof p.id !== 'number' && owned(p.ms)}
          </div>
          <div className="mpc mmemo" title={p.memo || undefined}>
            {pm && (() => {
              // 近いマイルストーンで予定・担当のない課題の件数（事実だけ）
              const c = gaps?.byMs.get(pm.id)
              return c && <b className="msgap" title="マイルストーンの期日が近いのに、予定（開始日・期限日）や担当者がない課題">{[c.noPlan && `予定なし ${c.noPlan}件`, c.noAssignee && `担当なし ${c.noAssignee}件`].filter(Boolean).join('・')}</b>
            })()}
            <span>{p.memo}</span>
          </div>
        </div>
      )
    }
    const { it } = l
    const canOpen = !!it.kids?.length, isOpen = open.has(l.id)
    return (
      <div key={l.id} className={`mpr kid ${hlCls(it.ms)}`} style={{ height: KH }}>
        {/* 段ごとに一段ずつ下げる */}
        <div className="mpc mnm" style={l.level ? { paddingLeft: 36 + l.level * 18 } : undefined}>
          {canOpen && <i className={`ti ti-chevron-${isOpen ? 'down' : 'right'} tog`} role="button" aria-label={isOpen ? '課題をたたむ' : '課題を開く'} onClick={() => toggle(l.id)} />}
          {it.key.startsWith('g:') || !one
            ? <span className="nmk" title={it.summary}>{it.summary}</span>
            // 課題は押すとガントでその課題を表示
            : <span className="nmk lnk" title={`${it.key} ${it.summary}\nガントでこの課題を表示`} onClick={() => { useJump.getState().set({ projectKey: one.key, key: it.key }); setScreen({ kind: 'gantt', projectKey: one.key }) }}>{it.summary}</span>}{it.assignee && <span className="who">{it.assignee.split(/\s/)[0]}</span>}
        </div>
        <div className="mpc mcnt" />
        <div className="mpt" style={{ width: tw }}>{band(it.start, it.end, it.progress, null, 'k', it.at, it.work)}{gaps && overBar(overEnd(itemKeys(it)), 'k')}{owned(it.ms)}</div>
        <div className="mpc mmemo" />
      </div>
    )
  }

  // ───── 出力 ─────
  const mainRef = useRef<HTMLElement>(null)
  const [outMenu, setOutMenu] = useState<HTMLElement | null>(null)
  /** 出力時に社内向けの気づき（予定なし・担当なし）を隠す（顧客共有向け） */
  const [hideGaps, setHideGaps] = useState(false)
  const [done, setDone] = useState<{ id: number; path: string | null } | null>(null)
  // マイルストーンの編集（工程の行の鉛筆・名前のダブルクリック）。結果はトーストで知らせる
  const [msToast, setMsToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!msToast) return
    const t = setTimeout(() => setMsToast(null), 4000)
    return () => clearTimeout(t)
  }, [msToast])
  const msEd = useMilestoneEdit({
    setToast: setMsToast, ppd: 1,
    projectName: pk => projects.find(p => p.key === pk)?.name ?? pk,
    lockOf: pk => {
      const l = useData.getState().load[pk]
      return l?.error ? 'Backlogから読み込めなかったので、今は変更できません。右上の再取得を押してください' : l?.state !== 'ok' ? '読み込みが終わるまで変更できません' : null
    }
  })
  const msOf = (id: Phase['id']) => (one && typeof id === 'number' ? milestones.find(m => m.projectKey === one.key && m.id === id) ?? null : null)
  /** 出力中（PDF・画像は作るのに少しかかる。二重に押されないように） */
  const [busy, setBusy] = useState(false)
  const title = one ? one.name : '全プロジェクト'
  const fileBase = `${one ? one.name : '全プロジェクト'}_大線表_${toIso(today).replaceAll('-', '')}`
  const snapshot = async () => {
    const root = mainRef.current!.cloneNode(true) as HTMLElement
    root.querySelectorAll('.top, .bar2 .sp ~ *, .bar2 .add, .bar2 .ti-x, .toast, .pop').forEach(e => e.remove())
    if (hideGaps) root.querySelectorAll('.msgap').forEach(e => e.remove())
    root.querySelectorAll('.tog').forEach(e => ((e as HTMLElement).style.visibility = 'hidden'))
    // ウィンドウ幅が狭い状態で出力してもオフスクリーン描画（1600px）で左寄せに崩れないよう幅を明示
    const mpwrap = root.querySelector<HTMLElement>('.mpwrap')
    if (mpwrap) mpwrap.style.width = `${Math.max(LEFT + tw + MEMO_W + 40, wrapW)}px`
    // マイルストーンの強調は、画面のまま出力にも載せる（報告で「このマイルストーンの分」を見せられるように）
    const hm = hl == null ? null : pms.find(m => m.id === hl)
    const at = Math.max(0, ...projects.map(p => load[p.key]?.fetchedAt ?? 0))
    return snapshotHtml({
      title, sub: '大線表', color: one?.color,
      meta: [[...new Set(projects.map(p => p.host))].filter(Boolean).join('・'), fetchedText(at || undefined), `Backlog PM ${__APP_VERSION__} で出力`].filter(Boolean),
      cond: condList.map(c => `${c.label}：${c.value}`),
      note: `期間 ${ym(start).replace('-', '/')}〜${ym(end).replace('-', '/')}　今日 ${fmtMD(today)}${hm ? `　強調 ◆ ${hm.name}` : ''}`
    }, mpwrap!.outerHTML + (root.querySelector('.legend')?.outerHTML ?? ''))
  }
  // 保存をやめたとき（null）は何も出さない。失敗したときだけ知らせる
  const run = (f: () => Promise<string | null>) => () => {
    if (busy) return
    setBusy(true)
    setDone(null)
    void f()
      .then(path => { if (path) setDone({ id: Date.now(), path }) })
      .catch(e => { console.error('出力に失敗', e); setDone({ id: Date.now(), path: null }) })
      .finally(() => setBusy(false))
  }
  const out = {
    html: run(async () => (window.bpm ? window.bpm.saveFile(fileBase, 'html', await snapshot()) : null)),
    pdf: run(async () => (window.bpm ? window.bpm.render(fileBase, 'pdf', await snapshot()) : null)),
    png: run(async () => (window.bpm ? window.bpm.render(fileBase, 'png', await snapshot()) : null)),
    xlsx: run(async () => {
      if (!window.bpm) return null
      const rows: PlanSheetRow[] = lines.map(l => {
        if (l.kind === 'project') {
          return {
            name: l.pj.name, level: 0, start: l.line.start, end: l.line.end, due: null,
            done: l.line.done, all: l.line.all,
            progress: l.line.all ? l.line.done / l.line.all : 0,
            at: l.line.at,
            forecast: l.line.forecast,
            memo: l.line.current?.memo ? `${l.line.current.name}：${l.line.current.memo}` : '',
            dues: l.line.phases.flatMap(p => (p.due != null ? [p.due] : []))
          }
        }
        if (l.kind === 'phase') {
          const pm = msOf(l.p.id)
          const ks = pm
            ? data[0].kept.filter(i => i.milestoneId === pm.id || (i.milestoneId == null && i.parentKey && issueByKey.get(i.parentKey)?.milestoneId === pm.id)).map(i => i.key)
            : l.p.items.flatMap(itemKeys)
          const over = gaps ? overEnd(ks) : []
          return {
            name: l.p.name, level: l.indent ? 1 : 0, start: l.p.start, end: l.p.end, due: l.p.due,
            done: l.p.done, all: l.p.all, progress: l.p.progress, at: l.p.at, over,
            forecast: l.p.forecast, memo: l.p.memo, dues: []
          }
        }
        return {
          name: l.it.summary, level: (one ? 1 : 2) + l.level, start: l.it.start, end: l.it.end, due: null,
          done: null, all: null, progress: l.it.progress, at: l.it.at, over: gaps ? overEnd(itemKeys(l.it)) : [],
          forecast: null, memo: '', dues: []
        }
      })
      return window.bpm.saveFile(fileBase, 'xlsx', await buildPlanXlsx(`${title} 大線表`, rows, start, end, today))
    })
  }

  // AI相談（個別プロジェクトまたは全プロジェクト大線表から工程・日程・工数を相談）
  const ai = useAiSide({
    threadKey: one ? one.key : '@planAll',
    onIssue: k => {
      const pk = k.slice(0, k.lastIndexOf('-'))
      if (allProjects.some(p => p.key === pk)) { useJump.getState().set({ projectKey: pk, key: k }); setScreen({ kind: 'gantt', projectKey: pk }) }
    },
    world: () => {
      const ap = useAiPrefs.getState()
      const st = useData.getState()
      const targetKeys = new Set(projects.map(p => p.key))
      const scopeIssues = one ? pIssues : st.issues.filter(i => targetKeys.has(i.projectKey))
      return {
        today, projectKey: one ? one.key : '@planAll', projectName: one ? one.name : '全プロジェクト（大線表）',
        issues: scopeIssues, cross: [...st.issues, ...st.ext.issues],
        milestones: one ? pMilestones : st.milestones.filter(m => targetKeys.has(m.projectKey)),
        members: [...new Set(projects.flatMap(p => st.meta[p.key]?.users.map(u => u.name) ?? []))],
        membersOf: k => st.meta[k]?.users.map(u => u.name) ?? [],
        statusesOf: k => st.meta[k]?.statuses.map(s => s.name) ?? [],
        capacity: ap.capacity, memberCapacity: ap.memberCapacity, sendSummary: ap.sendSummary,
        projectNames: new Map([...st.projects, ...st.ext.projects].map(p => [p.key, p.name])),
        lockOf: k => {
          const pk = k.slice(0, k.lastIndexOf('-')), l = st.load[pk]
          return l?.error ? '再取得に失敗しているため変更できません' : l?.state !== 'ok' ? '読み込みが終わるまで変更できません' : null
        },
        fields: one ? lists.map(f => ({ id: f.id, name: f.name, items: f.items })) : undefined
      }
    }
  })

  const toolbar = (
    <>
      {one && <Seg items={[['gantt', 'ガント'], ['plan', '大線表']] as ['gantt' | 'plan', string][]} value="plan" onChange={v => v === 'gantt' && setScreen({ kind: 'gantt', projectKey: one.key })} />}
      {one && <TSep />}
      <Seg items={[['month', '月'], ['quarter', '四半期']] as ['month' | 'quarter', string][]} value={prefs.unit} onChange={unit => setPlan({ unit })} />
      {one && (
        <button type="button" className={`btn ${groupMenu ? 'on' : ''}`} title="行を何でまとめるか（ガントと同じ設定）" onClick={e => setGroupMenu(groupMenu ? null : e.currentTarget)}>
          <i className="ti ti-stack-2" />行：{groupLabel(groupKeys, groupOpts)}<i className="ti ti-chevron-down" style={{ color: 'var(--tx3)' }} />
        </button>
      )}
      {one && groupMenu && <GroupMenu anchor={groupMenu} value={groupKeys} options={groupOpts} onChange={g => setGroup(one.key, g)} onClose={() => setGroupMenu(null)} />}
      <label className="field" title="表示する期間（空にすると自動）">
        <i className="ti ti-calendar" />
        期間
        <input type="month" className="ym" aria-label="期間の始め" value={prefs.from ?? ym(start)} onChange={e => setPlan({ from: e.target.value || null })} />
        〜
        <input type="month" className="ym" aria-label="期間の終わり" value={prefs.to ?? ym(end)} onChange={e => setPlan({ to: e.target.value || null })} />
        {(prefs.from || prefs.to) && <i className="ti ti-x clr" role="button" title="期間を自動に戻す" onClick={e => { e.preventDefault(); setPlan({ from: null, to: null }) }} />}
      </label>
      <button type="button" className={`btn ${prefs.zig ? 'on' : ''}`} aria-pressed={prefs.zig} title="今日の時点の進みを折れ線で示す" onClick={() => setPlan({ zig: !prefs.zig })}>
        <i className="ti ti-bolt" />イナズマ線
      </button>
      <button type="button" className={`btn ${saveV ? 'on' : ''}`} title={one ? '今の条件・まとめ方・期間・区切り・イナズマ線を、名前を付けて左のメニューに保存' : '出すプロジェクト・期間・区切り・イナズマ線を、名前を付けて左のメニューに保存'} onClick={e => {
        const r = e.currentTarget.getBoundingClientRect()
        setSaveV(saveV ? null : { x: r.right - 280, y: r.bottom + 6, anchor: e.currentTarget })
      }}>
        <i className="ti ti-pin" />表示を保存
      </button>
      <TSep />
      <button className={`btn icon aibtn ${ai.open ? 'on' : ''}`} title={`AIに相談（${keyLabel('J')}）`} aria-label="AIに相談" aria-pressed={ai.open} onClick={ai.toggle}><i className="ti ti-message-chatbot" /></button>
      <Btn icon="refresh" title="Backlogから再取得" onClick={() => void refresh('full', one?.key)} />
      <button type="button" className={`btn menub ${outMenu ? 'on' : ''}`} title="出力（HTML・PDF・画像・Excel）" aria-label={busy ? '出力を作成中' : '出力'} aria-haspopup="menu" aria-expanded={!!outMenu} disabled={busy || loading || lines.length === 0} onClick={e => setOutMenu(outMenu ? null : e.currentTarget)}>
        <i className={`ti ti-${busy ? 'loader-2 spin' : 'download'}`} />{busy ? '作成中…' : <i className="ti ti-chevron-down" />}
      </button>
    </>
  )

  const curProjects = prefs.projects ?? allProjects.map(p => p.key)
  const toggleProject = (k: string) => {
    const next = curProjects.includes(k) ? curProjects.filter(x => x !== k) : allProjects.map(p => p.key).filter(x => x === k || curProjects.includes(x))
    setPlan({ projects: next.length === allProjects.length ? null : next })
  }
  const empty = !loading && lines.length === 0
  return (
    <main className="main" ref={mainRef} style={{ ['--rpanel' as string]: `${ai.open ? ai.width : 0}px` }}>
      <TopBar title={title} sub="大線表">
        {toolbar}
      </TopBar>
      {!one ? (
        <div className="bar2">
          <span className={`chip ${pjMenu ? 'on' : ''}`} role="button" tabIndex={0} title="表示するプロジェクトを選ぶ"
            onClick={e => setPjMenu(pjMenu ? null : e.currentTarget)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPjMenu(pjMenu ? null : e.currentTarget) } }}>
            プロジェクト <b>{prefs.projects ? `${projects.length} / ${allProjects.length}件` : `すべて（${projects.length}件）`}</b>
            {prefs.projects && <i className="ti ti-x" title="すべてのプロジェクトを出す" onClick={e => { e.stopPropagation(); setPlan({ projects: null }) }} />}
          </span>
          <div className="sp" />
          <span className="hint2">▸ で工程を開く ／ 名前を押すとそのプロジェクトの大線表へ</span>
        </div>
      ) : (
        <div className="bar2">
          {condList.map(c => (
            <span key={c.id} className={`chip ${cond?.initial === c.id ? 'on' : ''}`} role="button" tabIndex={0} title="条件を変える" onClick={e => pickData && openCond(e.currentTarget, c.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }}>
              {c.label} <b>{c.value}</b>
              <i className="ti ti-x" title="条件を外す" onClick={e => { e.stopPropagation(); setFilters(withoutFilter(rawFilters, c.id as FilterId)) }} />
            </span>
          ))}
          <span className={`chip add ${cond && !cond.initial ? 'on' : ''}`} role="button" tabIndex={0} onClick={e => pickData && openCond(e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }}>
            <i className="ti ti-plus" />
            条件
          </span>
        </div>
      )}
      {!one && pjMenu && (() => {
        const r = pjMenu.getBoundingClientRect()
        return (
          <Menu x={r.left} y={r.bottom + 6} width={260} anchor={pjMenu} onClose={() => setPjMenu(null)} className="pop">
            <div className="t">表示するプロジェクト</div>
            <div className="scroll">
              {allProjects.map(p => {
                const on = curProjects.includes(p.key)
                return (
                  <div key={p.key} className={`o ${on ? 'on' : ''}`} role="menuitemcheckbox" aria-checked={on} onClick={() => toggleProject(p.key)}>
                    <span className={`ck ${on ? 'on' : ''}`} />
                    <span className="dot" style={{ background: p.color }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                  </div>
                )
              })}
              {!allProjects.length && <div className="empty">プロジェクトがありません</div>}
            </div>
            {prefs.projects && (
              <>
                <div className="sep" />
                <div className="o" role="menuitem" onClick={() => { setPlan({ projects: null }); setPjMenu(null) }}>
                  <i className="ti ti-checks" />すべて表示
                </div>
              </>
            )}
          </Menu>
        )
      })()}
      {cond && pickData && (
        <CondMenu x={cond.x} y={cond.y} anchor={cond.anchor} initial={cond.initial} filters={rawFilters} me={me} data={pickData} types={types} fields={conditionFields} issues={pIssues} noSort
          onChange={p => setFilters({ ...rawFilters, ...p })} onClose={() => setCond(null)} />
      )}
      {broken.length > 0 && !(one && broken.length === 1) && (
        <div className="banner" role="alert">
          <i className="ti ti-alert-triangle" />
          <span><b>{broken.map(p => p.name).join('・')} を読み込めませんでした</b>　このプロジェクトは大線表に出ていません</span>
          <div className="sp" />
          <button type="button" className="btn" onClick={() => void refresh('full', one?.key)}><i className="ti ti-refresh" />再試行</button>
        </div>
      )}
      <div className="gsplit">
      <div className="mpwrap" ref={wrapRef} style={{ flex: 1, minWidth: 0 }}>
        {one && broken.length === 1 ? (
          <LoadError error={load[one.key].error!} host={one.host ?? ''} onSettings={() => setScreen({ kind: 'settings' })} onRetry={() => void refresh('full', one.key)} />
        ) : empty ? (
          filtering ? (
            <Blank icon="filter-off" title="条件に合う課題はありません" action={{ icon: 'x', label: '条件をすべて外す', onClick: () => setFilters({ ...NO_FILTERS }) }}>
              条件を変えるか外すと、工程が出ます。
            </Blank>
          ) : <Blank icon="timeline" title="工程がありません">
            {one ? 'Backlogでマイルストーンを作り、課題に設定すると、ここに工程として出ます。' : '左のメニューからプロジェクトを追加すると、ここに並びます。'}
          </Blank>
        ) : (
          <div className={`mp ${one ? '' : 'all'}`} style={{ ['--mpl' as string]: `${LEFT}px`, ['--mnw' as string]: `${nameW}px` }}>
            <div className={`mph ${msLabels.length ? 'ms' : ''}`} style={msLabels.length ? { height: 32 + msLanes * 14 } : undefined}>
              <div className="mpc mnm">
                <span className="mnl">{one ? (byMs ? '工程（マイルストーン）' : groupers.map(g => g.label).join(' › ')) : 'プロジェクト'}</span>
                {foldButtons}
                <div className="mprsz" title="ドラッグで名前の幅を変える（ダブルクリックで元に戻す）" onPointerDown={onNameResize} onDoubleClick={() => setPlan({ nameW: PLAN_NAME_W })} />
              </div>
              {!one && <div className="mpc mper">予定</div>}
              <div className="mpc mcnt">完了</div>
              <div className="mpt" style={{ width: tw }}>
                {marks.filter(m => m.text).map(m => <div key={m.left} className="thd" style={{ left: m.left + 5 }}>{m.text}</div>)}
                {msLabels.map(l => (
                  <div key={l.m.id} className={`mpml ${hl === l.m.id ? 'on' : ''} ${l.right ? 'r' : ''}`} style={{ left: l.x, top: 26 + l.lane * 14 }} title={msTitle(l.m)} onClick={() => toggleHl(l.m.id)}>◆ {l.m.name}</div>
                ))}
              </div>
              <div className="mpc mmemo">{one ? (byMs ? '備考（マイルストーンの説明）' : '備考') : '備考（今の工程の説明）'}</div>
            </div>
            <div className="mpbody">
              <div className="mpbg" style={{ width: tw }}>
                {marks.filter(m => m.line).map(m => <div key={m.left} className="mcol" style={{ left: m.left }} />)}
                {pms.filter(m => m.day >= start && m.day <= end).map(m => <div key={m.id} className={`mpmsl ${hl === m.id ? 'on' : ''}`} style={{ left: x(m.day + 0.5) }} />)}
              </div>
              {loading && lines.length === 0
                ? Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="mpr" style={{ height: RH }}>
                    <div className="mpc mnm"><i className="sk" style={{ width: 90 }} /></div>
                    {!one && <div className="mpc mper" />}<div className="mpc mcnt" />
                    <div className="mpt" style={{ width: tw }}><i className="sk" style={{ position: 'absolute', top: 9, left: 40 + i * 60, width: 160, height: 14 }} /></div>
                    <div className="mpc mmemo" />
                  </div>
                ))
                : lines.map(row)}
              {today >= start && today <= end && (
                <>
                  {prefs.zig && lines.length > 0 && (
                    <svg className="zig" width={tw} height={zig.h} style={{ left: LEFT }} aria-hidden="true"><polyline points={zig.pts} /></svg>
                  )}
                  <div className="today" style={{ left: LEFT + tx }} />
                </>
              )}
            </div>
          </div>
        )}
      </div>
      {ai.panel}
      </div>
      <div className="legend">
        <span><i className="lg" style={{ background: 'var(--mp-plan)' }} />予定{one ? '' : '（最初の工程の開始〜最後の期日）'}</span>
        <span><i className="lg" style={{ background: 'var(--mp-prog)' }} />{one ? '済んだ分（課題の予定で、済んだ日まで）' : '進んだ分（済んだ課題の予定時間の割合）'}</span>
        {one && <span><i className="lg gapl" />課題がまだない期間</span>}
        <span><i className="lg fcl" />見込み（今のままだと終わりそうな日）</span>
        <span><span style={{ color: 'var(--ms)' }}>◆</span>{one ? '期日' : '工程の期日（太字＝今の工程）'}</span>
        {pms.length > 0 && <span><i className="lg mpol" />その行の課題が属すマイルストーン（◆をクリックで強調）</span>}
        {prefs.zig && <span><i className="lg" style={{ background: 'var(--zig)', height: 2 }} />イナズマ線（今日の時点の進み。左に折れると遅れ、右は先行）</span>}
        <div className="sp" />
        <span style={{ color: 'var(--tx3)' }}>今日 {fmtMD(today)}</span>
      </div>
      {outMenu && (
        <ExportMenu anchor={outMenu} onClose={() => setOutMenu(null)} onHtml={out.html} onPdf={out.pdf} onPng={out.png} onExcel={out.xlsx} excelNote="工程の一覧と週ごとの帯"
          extra={one && (
            <>
              <div className="sep" />
              <label className="o" style={{ cursor: 'pointer', gap: 8, padding: '6px 10px' }} onClick={e => e.stopPropagation()}>
                <input type="checkbox" style={{ width: 'auto', margin: 0, padding: 0 }} checked={hideGaps} onChange={e => setHideGaps(e.target.checked)} />
                <span style={{ fontSize: 12 }}>社内向けの気づき（予定なし・担当なし）を隠す</span>
              </label>
            </>
          )} />
      )}
      {saveV && (
        <SaveViewPop x={saveV.x} y={saveV.y} anchor={saveV.anchor} current={curView} note={one ? 'このプロジェクトの大線表（条件・まとめ方・期間・イナズマ線）を' : '出すプロジェクト・期間・区切り・イナズマ線を'}
          onClose={() => setSaveV(null)} onSave={name => { savePlanView(name, one?.key); setSaveV(null) }} />
      )}
      {msEd.layer}
      {msToast && !done && (
        <div key={msToast.id} className="toast" role="status">
          {msToast.err ? <span className="ngc"><i className="ti ti-exclamation-mark" /></span> : <span className="okc"><i className="ti ti-check" /></span>}
          {msToast.text}
        </div>
      )}
      {done && (
        <div key={done.id} className="toast" role="status">
          {done.path === null ? (
            <><span className="ngc"><i className="ti ti-exclamation-mark" /></span>保存できませんでした。同じ名前のファイルを開いていれば閉じて、もう一度試してください</>
          ) : (
            <>
              <span className="okc"><i className="ti ti-check" /></span>
              {baseName(done.path)} を保存しました
              <button type="button" onClick={() => void window.bpm?.openFile(done.path!)}>開く</button>
              <button type="button" className="dim" onClick={() => void window.bpm?.showFile(done.path!)}>フォルダを表示</button>
            </>
          )}
        </div>
      )}
    </main>
  )
}
