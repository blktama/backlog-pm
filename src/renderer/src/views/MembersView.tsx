// メンバー画面（プロジェクト横断）：最初は負荷ヒートマップ（人×週の正方形のマス、1年分）だけ。
// 人（名前かマス）を押すと、ヒートマップをその人だけにして、下の広い場所にその人のガントを出す（「← 全員」で戻る）
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TopBar, Seg, Btn, TSep } from '../components/parts.tsx'
import { usePan } from '../components/usePan.ts'
import { TimeHeader } from '../components/TimeHeader.tsx'
import { useUi, type MembersPrefs } from '../store/ui.ts'
import { loadExternal, refresh, today, useData, useIssues } from '../store/data.ts'
import { LoadError, StaleBanner } from '../components/states.tsx'
import { errorText } from '../lib/backlog.ts'
import { type Day, fmtMD, fmtYMD, isValidDay, mondayOf, toDay, toIso } from '../lib/date.ts'
import { offCols, type Range } from '../lib/timeline.ts'
import { actualSpan, planSpan } from '../lib/bars.ts'
import { bucket, heat, level, loadIssues, memberOrder, noPlanByMember, SQ_COLORS, weekStarts, type Metric } from '../lib/load.ts'
import { capacityOf, useAiPrefs } from '../store/ai.ts'
import { useAiSide } from './useAiSide.tsx'
import { useJump } from '../store/jump.ts'
import { keyLabel } from '../store/mode.ts'
import { shortKey, shortNames } from '../lib/names.ts'
import type { StatusName } from '../lib/types.ts'
import { planStyle } from '../components/GanttBody.tsx'
import { useExternalFor } from '../components/PersonPanel.tsx'
import { ExportMenu, baseName } from '../components/Export.tsx'
import { Menu, MenuItem } from '../components/Menu.tsx'
import { SaveViewPop } from '../components/Edit.tsx'
import { snapshotHtml } from '../lib/snapshot.ts'
import { fetchedText } from '../lib/backlog.ts'

/** ヒートマップの週の数（1年）・マスの間隔・ガントの1日の幅・件名列の幅・行の高さ */
const WEEKS = 52
const SQ = 19
const PPD = 12
const NAME_COL = 330
const RH = 32
const GH = 30
const NOT_DONE: StatusName[] = ['未対応', '処理中', '処理済み']
const ALL_STATUS: StatusName[] = ['未対応', '処理中', '処理済み', '完了']

export function MembersView() {
  const prefs: MembersPrefs = useUi(s => s.members)
  const setMembers = useUi(s => s.setMembers)
  const curView = useUi(s => s.view)
  const saveMembersView = useUi(s => s.saveMembersView)
  /** 表示を保存のポップ */
  const [saveV, setSaveV] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null)
  const all = useIssues(s => s.issues)
  const saved = prefs.origin ? toDay(prefs.origin) : NaN
  // ヒートマップは週単位なので起点はその週の月曜に揃える
  const origin = mondayOf(isValidDay(saved) ? saved : today)
  const weeks = useMemo(() => weekStarts(origin, WEEKS), [origin])

  const spaceMembers = useData(s => s.members)
  // 登録外の課題を見る人：登録したプロジェクト（条件で選んだもの）で課題を担当している人だけ。
  // プロジェクトに参加しているだけの人は出さない（Backlogでは関係の薄い人も参加していることが多い）
  const managed = useMemo(
    () => [...new Set([
      ...loadIssues(all, { projects: prefs.projects, statuses: null }).map(i => i.assignee!),
      // 予定日のない課題だけを持つ人も
      ...noPlanByMember(all, { projects: prefs.projects, statuses: null }).keys()
    ])].sort(),
    [all, prefs.projects]
  )
  // 登録していないプロジェクトの課題（いつも数える）。画面に並ぶメンバーの分だけ、人から調べる。
  // 再取得したときの読み直しは data.ts の再取得でまとめて行う
  const ext = useData(s => s.ext)
  const useExt = prefs.external !== false
  useExternalFor(useExt ? managed : [])
  const aiPrefs = useAiPrefs()
  // 負荷に数える課題と、それを持つ人（ヒートマップとガントで同じ基準）
  const issues = useMemo(() => {
    const mine = loadIssues(all, { projects: prefs.projects, statuses: prefs.statuses })
    if (!useExt) return mine
    // 登録外：メンバーが担当している課題。Backlogで足した状態は、未完了の状態を選んでいれば数える
    const st = prefs.statuses
    const others = loadIssues(ext.issues, { projects: null, statuses: null }).filter(i =>
      managed.includes(i.assignee!) && (!st || st.includes(i.status) || (!ALL_STATUS.includes(i.status) && st.some(x => x !== '完了'))))
    return [...mine, ...others]
  }, [all, prefs.projects, prefs.statuses, ext.issues, managed, useExt])
  // 予定日未設定の課題件数（メンバー別。負荷から抜けている事実を示すため）
  const noPlanMap = useMemo(() => {
    const reg = noPlanByMember(all, { projects: prefs.projects, statuses: prefs.statuses })
    if (!useExt) return reg
    const st = prefs.statuses
    const extSrc = ext.issues.filter(i => managed.includes(i.assignee ?? '') && (!st || st.includes(i.status) || (!ALL_STATUS.includes(i.status) && st.some(x => x !== '完了'))))
    const extMap = noPlanByMember(extSrc, { projects: null, statuses: null })
    const m = new Map(reg)
    for (const [k, v] of extMap) m.set(k, (m.get(k) ?? 0) + v)
    return m
  }, [all, prefs.projects, prefs.statuses, ext.issues, managed, useExt])
  // プロジェクトはコードでなく名前で出す。登録外のプロジェクトは灰色の点
  const registered = useData(s => s.projects)
  const pjList = useMemo(
    () => [...registered, ...ext.projects.map(p => ({ ...p, name: `${p.name}（登録外）`, color: 'var(--tx3)' }))],
    [registered, ext.projects]
  )
  const pjName = useMemo(() => new Map(pjList.map(p => [p.key, p.name])), [pjList])
  // 予定日未設定の課題だけを持つ人も並べる（マスは空でも、件数を確かめられるように）
  const members = useMemo(
    () => memberOrder(spaceMembers, [...issues, ...[...noPlanMap.keys()].map(assignee => ({ assignee }) as (typeof issues)[number])]),
    [spaceMembers, issues, noPlanMap]
  )
  const cells = useMemo(() => heat(issues, members, weeks), [issues, members, weeks])
  const names = useMemo(() => shortNames(members), [members])

  // 選んだ人（ヒートマップはその人だけにして、下にその人のガント）と、示す週
  const [pickedPerson, setPerson] = useState<string | null>(null)
  const person = pickedPerson && members.includes(pickedPerson) ? pickedPerson : null
  const [pickedWeek, setWeek] = useState<Day | null>(null)
  const week = person && pickedWeek != null && weeks.includes(pickedWeek) ? pickedWeek : null
  // ツールチップ：マスの位置（ヒートマップの枠に対する座標）
  const [tip, setTip] = useState<{ member: string; wi: number; cell: { left: number; right: number; top: number } } | null>(null)
  const heatRef = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  // ガントの何もない所（バーの上も。ここでは動かせないので）をつかんでスクロール
  const { panning, onPanDown } = usePan(scroller)

  const choose = (e: { currentTarget: Element }, member: string, w: Day | null) => {
    setTip(null)
    if (person === member) {
      // 同じ人：マスなら週を示す（同じ週をもう一度押すと消す）
      setWeek(w === week ? null : w)
      return
    }
    setPerson(member)
    setWeek(w)
    // 押した行から、ガントの広い場所へ広がる動き（共有要素の拡大）
    const from = e.currentTarget.getBoundingClientRect()
    requestAnimationFrame(() => {
      const to = gridRef.current?.getBoundingClientRect()
      if (to) zoomFx(from, to)
    })
  }
  const backToAll = () => {
    setPerson(null)
    setWeek(null)
  }

  // ガントの行：選んだ人の課題をプロジェクトごとにまとめ、開始日順。起点の前の週より前に終わったものは出さない
  const groups = useMemo(() => {
    if (!person) return []
    const mine = issues.filter(i => i.assignee === person && planSpan(i)!.end >= origin - 7)
    return pjList
      .map(p => ({ p, list: mine.filter(i => i.projectKey === p.key).sort((a, b) => planSpan(a)!.start - planSpan(b)!.start || a.key.localeCompare(b.key)) }))
      .filter(g => g.list.length > 0)
  }, [person, issues, origin, pjList])
  const count = groups.reduce((n, g) => n + g.list.length, 0)

  // 時間軸：起点の前の週から、その人の最後の課題の終わり（＋1週）まで。足りなければ画面の右端まで
  // 幅は日数で持つ（1pxごとに時間軸を作り直さない）
  const [viewDays, setViewDays] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewDays(Math.max(0, Math.floor((el.clientWidth - NAME_COL) / PPD))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [person])
  const axis: Range = useMemo(() => {
    const start = origin - 7
    // 遠い先の課題が1件あっても時間軸が伸びすぎないよう、起点から1年で止める
    const lastEnd = Math.min(Math.max(start, ...groups.flatMap(g => g.list.map(i => planSpan(i)!.end + 7))), origin + 365)
    return { start, end: Math.max(lastEnd, start + viewDays - 1) }
  }, [origin, groups, viewDays])
  const tw = (axis.end - axis.start + 1) * PPD
  const x = (d: Day) => (d - axis.start) * PPD
  const offs = useMemo(() => offCols(axis, 'week', PPD), [axis])

  // 人を選んだら上端に戻す。週を示したらその週が見える位置へ
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    el.scrollTop = 0
    if (week == null) return
    const wx = x(week)
    if (wx < el.scrollLeft || wx + 7 * PPD > el.scrollLeft + el.clientWidth - NAME_COL) el.scrollLeft = Math.max(0, wx - 7 * PPD)
    // x は axis から決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person, week])

  // ホバーなどで描き直すとき、行は作り直さない
  const { rows, y } = useMemo(() => {
  const rows: ReactNode[] = []
  let y = 0
  for (const g of groups) {
    const id = `pj:${g.p.key}`
    const collapsed = prefs.collapsed.includes(id)
    rows.push(
      <div key={id} className="rw grp" style={{ top: y, width: NAME_COL + tw }}>
        <div className="cols">
          <div className="c" style={{ width: NAME_COL, fontWeight: 600 }}>
            <i className={`ti ti-chevron-${collapsed ? 'right' : 'down'} tog`} style={{ color: 'var(--tx3)' }} onClick={() => setMembers({ collapsed: collapsed ? prefs.collapsed.filter(c => c !== id) : [...prefs.collapsed, id] })} />
            &nbsp;<span className="dot" style={{ background: g.p.color, display: 'inline-block', marginRight: 7 }} />{g.p.name} <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>&nbsp;· {g.list.length}件</span>
          </div>
        </div>
        <div className="tl" style={{ width: tw }} />
      </div>
    )
    y += GH
    if (collapsed) continue
    for (const i of g.list) {
      const ps = planSpan(i)!, ac = actualSpan(i, today)
      rows.push(
        <div key={i.key} className="rw" style={{ top: y, width: NAME_COL + tw }} title={`${i.key} ${i.summary}`}>
          <div className="cols">
            <div className="c" style={{ width: NAME_COL, paddingLeft: 40 }}>
              <span className="key">{shortKey(i.key)}</span>&nbsp; {i.summary}
            </div>
          </div>
          <div className="tl" style={{ width: tw }}>
            <div className="b p" style={{ left: x(ps.start), width: (ps.end - ps.start + 1) * PPD, ...planStyle(i) }} />
            {ac && <div className={`b a ${ac.late ? 'late' : ''} ${ac.running ? 'run' : ''}`} style={{ left: x(ac.start), width: (ac.end - ac.start + 1) * PPD }} />}
            <span className="blab" style={{ left: x(Math.max(ps.end, ac?.end ?? ps.end)) + PPD + 6 }}>{i.summary}</span>
          </div>
        </div>
      )
      y += RH
    }
  }
  return { rows, y }
    // x は axis から決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, prefs.collapsed, axis, setMembers])

  // 月の目印（その月の最初の週の上。前の目印と近すぎるときは出さない）と今日の週
  const monthMarks = useMemo(() => {
    const out: { left: number; text: string }[] = []
    let prev = -1, lastX = -99
    weeks.forEach((w, i) => {
      const d = new Date(w * 864e5), m = d.getUTCMonth()
      if (m !== prev && i * SQ - lastX >= 40) {
        out.push({ left: i * SQ, text: m === 0 ? `${d.getUTCFullYear()}年` : `${m + 1}月` })
        lastX = i * SQ
      }
      prev = m
    })
    return out
  }, [weeks])
  const todayW = weeks.findIndex(w => today >= w && today <= w + 6)
  const shownMembers = person ? [person] : members

  const tipCell = tip && cells.get(tip.member)?.[tip.wi]
  const projectsText = prefs.projects?.map(k => pjName.get(k) ?? k).join(', ')
  const sameSet = (a: string[], b: string[]) => a.length === b.length && b.every(x => a.includes(x))
  const statusText = !prefs.statuses || sameSet(prefs.statuses, ALL_STATUS) ? 'すべて' : sameSet(prefs.statuses, NOT_DONE) ? '未完了（完了以外）' : prefs.statuses.length ? prefs.statuses.join(', ') : 'なし'
  // 条件のメニュー（状態・プロジェクト）
  const [cond, setCond] = useState<{ kind: 'status' | 'project'; el: HTMLElement } | null>(null)
  const curStatuses = prefs.statuses ?? ALL_STATUS
  const toggleStatus = (st: StatusName) => {
    const next = curStatuses.includes(st) ? curStatuses.filter(x => x !== st) : ALL_STATUS.filter(x => x === st || curStatuses.includes(x))
    setMembers({ statuses: sameSet(next, ALL_STATUS) ? null : next })
  }
  const curProjects = prefs.projects ?? registered.map(p => p.key)
  const toggleProject = (k: string) => {
    const next = curProjects.includes(k) ? curProjects.filter(x => x !== k) : registered.map(p => p.key).filter(x => x === k || curProjects.includes(x))
    setMembers({ projects: next.length === registered.length ? null : next })
  }
  const setOrigin = (iso: string) => {
    const d = toDay(iso)
    if (isValidDay(d)) setMembers({ origin: toIso(d) })
  }

  // 読み込み状態（表示するプロジェクト全体で）
  const projects = useData(s => s.projects)
  const load = useData(s => s.load)
  const setScreen = useUi(s => s.setScreen)
  const loading = projects.some(p => !load[p.key] || load[p.key].state === 'loading')
  const busy = loading || projects.some(p => load[p.key]?.busy)
  const stale = projects.map(p => load[p.key]).find(l => l?.state === 'ok' && l.error)
  const broken = projects.filter(p => load[p.key]?.state === 'error')
  // 読めなかったプロジェクト名（3件目からは「ほか N 件」）と、理由（種類ごとに1回）
  const brokenNames = broken.length > 2 ? `${broken.slice(0, 2).map(p => p.name).join('・')} ほか ${broken.length - 2} 件` : broken.map(p => p.name).join('・')
  const reasons = [...new Set(broken.map(p => errorText(load[p.key].error!)))].join('／')
  // 通信の失敗だけなら再試行、APIキーや権限なら設定を見直す
  const retryable = broken.every(p => ['net', 'limit', 'other'].includes(load[p.key].error!.kind))
  // ───── 出力（HTMLだけ。今の画面を写して、操作のための部品を外す） ─────
  const mainRef = useRef<HTMLElement>(null)
  const [outMenu, setOutMenu] = useState<HTMLElement | null>(null)
  const [done, setDone] = useState<{ id: number; path: string | null } | null>(null)
  useEffect(() => {
    if (!done) return
    const t = setTimeout(() => setDone(null), 8000)
    return () => clearTimeout(t)
  }, [done])
  const exportHtml = async () => {
    // 保存はアプリの中だけ（比較用のブラウザ表示ではメニューまで）
    if (!window.bpm) return
    const root = mainRef.current!.cloneNode(true) as HTMLElement
    const cond = [...root.querySelectorAll('.bar2 .chip:not(.add)')].map(c => (c as HTMLElement).innerText.trim().replace(/\s+/, '：'))
    root.querySelectorAll('.top, .bar2, .tip, .toast, .pop, .aipanel, .h2 > .sp ~ *, .h2 .chip .ti-x').forEach(e => e.remove())
    // ヒートマップは全員分を見せる（画面では高さを抑えてスクロール）
    root.querySelectorAll<HTMLElement>('.sq').forEach(e => { e.style.maxHeight = 'none' })
    const at = Math.max(0, ...projects.map(p => load[p.key]?.fetchedAt ?? 0))
    const html = await snapshotHtml({
      title: '全プロジェクト',
      sub: 'メンバー',
      meta: [[...new Set(projects.map(p => p.host))].filter(Boolean).join('・'), fetchedText(at || undefined), `Backlog PM ${__APP_VERSION__} で出力`].filter(Boolean),
      cond,
      note: `表示：${prefs.metric === 'count' ? '課題数' : prefs.metric === 'remain' ? '残工数' : '予定時間'}`
    }, root.innerHTML, scroller.current?.scrollLeft ?? 0)
    const path = await window.bpm!.saveFile(`メンバー_${toIso(today).replaceAll('-', '')}`, 'html', html)
    if (path) setDone({ id: Date.now(), path })
  }

  // AI相談（全プロジェクト横断の負荷・アサイン相談）
  const ai = useAiSide({
    threadKey: '@members',
    onIssue: k => {
      const pk = k.slice(0, k.lastIndexOf('-'))
      if (registered.some(p => p.key === pk)) { useJump.getState().set({ projectKey: pk, key: k }); setScreen({ kind: 'gantt', projectKey: pk }) }
    },
    world: () => {
      const ap = useAiPrefs.getState()
      const st = useData.getState()
      return {
        today, projectKey: '@members', projectName: '全プロジェクト（メンバー負荷）',
        issues, cross: [...st.issues, ...st.ext.issues], milestones: [...st.milestones, ...(st.ext.milestones ?? [])],
        members,
        membersOf: k => st.meta[k]?.users.map(u => u.name) ?? [],
        statusesOf: k => st.meta[k]?.statuses.map(s => s.name) ?? [],
        capacity: ap.capacity, memberCapacity: ap.memberCapacity, sendSummary: ap.sendSummary,
        projectNames: new Map([...st.projects, ...st.ext.projects].map(p => [p.key, p.name])),
        lockOf: k => {
          const pk = k.slice(0, k.lastIndexOf('-')), l = st.load[pk]
          return l?.error ? '再取得に失敗しているため変更できません' : l?.state !== 'ok' ? '読み込みが終わるまで変更できません' : null
        }
      }
    }
  })

  // APIキーが使えないなど、どのプロジェクトも読めないときは案内だけ
  if (projects.length && broken.length === projects.length) {
    const e = load[broken[0].key].error!
    return (
      <main className="main">
        <TopBar title="全プロジェクト" sub="メンバー" />
        <LoadError error={e} host={broken[0].host ?? ''} onSettings={() => setScreen({ kind: 'settings' })} onRetry={() => void refresh('full')} />
      </main>
    )
  }

  return (
    <main className="main" ref={mainRef} style={{ ['--rpanel' as string]: `${ai.open ? ai.width : 0}px` }}>
      <TopBar title="全プロジェクト" sub="メンバー">
        <Seg items={[['count', '課題数'], ['hours', '予定時間'], ['remain', '残工数']] as [Metric, string][]} value={prefs.metric} onChange={v => setMembers({ metric: v })} />
        <label className="field" title="起点（ヒートマップの最初の週）。次回もここから表示">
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
        <TSep />
        <button className={`btn icon aibtn ${ai.open ? 'on' : ''}`} title={`AIに相談（${keyLabel('J')}）`} aria-label="AIに相談" aria-pressed={ai.open} onClick={ai.toggle}><i className="ti ti-message-chatbot" /></button>
        <Btn icon={`refresh ${busy ? 'spin' : ''}`} title="Backlogから再取得" onClick={() => void refresh('full')} />
        <button
          className={`btn menub ${outMenu ? 'on' : ''}`}
          title="出力"
          aria-label="出力"
          aria-haspopup="menu"
          aria-expanded={!!outMenu}
          disabled={loading}
          onClick={e => setOutMenu(outMenu ? null : e.currentTarget)}
        >
          <i className="ti ti-download" />
          <i className="ti ti-chevron-down" />
        </button>
      </TopBar>

      <div className="bar2">
        {/* 条件：押すと選び直せる */}
        <span className={`chip btnchip ${cond?.kind === 'project' ? 'on' : ''}`} role="button" tabIndex={0} onClick={e => setCond(cond?.kind === 'project' ? null : { kind: 'project', el: e.currentTarget })}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCond({ kind: 'project', el: e.currentTarget }) } }}>
          プロジェクト <b>{!prefs.projects ? 'すべて' : projectsText || 'なし'}</b>
          {prefs.projects && <i className="ti ti-x" title="条件を外す" onClick={e => { e.stopPropagation(); setMembers({ projects: null }) }} />}
        </span>
        <span className={`chip btnchip ${useExt ? 'on' : ''}`} role="button" tabIndex={0} title="左メニューに登録していないプロジェクトの課題も含めるか切り替え"
          onClick={() => setMembers({ external: !useExt })}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setMembers({ external: !useExt }) } }}>
          ＋登録外 <b>{useExt ? '含む' : '除く'}</b>
        </span>
        <span className={`chip btnchip ${cond?.kind === 'status' ? 'on' : ''}`} role="button" tabIndex={0} onClick={e => setCond(cond?.kind === 'status' ? null : { kind: 'status', el: e.currentTarget })}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCond({ kind: 'status', el: e.currentTarget }) } }}>
          状態 <b>{statusText}</b>
          {prefs.statuses && <i className="ti ti-x" title="条件を外す（すべての状態）" onClick={e => { e.stopPropagation(); setMembers({ statuses: null }) }} />}
        </span>
        {ext.state === 'loading' && <span className="extnote"><i className="ti ti-loader-2 spin" />登録外のプロジェクトを読み込み中…</span>}
        {ext.state === 'error' && (
          <span className="extnote bad" title={ext.error?.message}><i className="ti ti-alert-triangle" />登録外のプロジェクトを読み込めませんでした（{errorText(ext.error!)}）
            <a onClick={() => void loadExternal(managed)}>再試行</a></span>
        )}
        <div className="sp" />
        <button type="button" className={`btn ${saveV ? 'on' : ''}`} onClick={e => {
          const r = e.currentTarget.getBoundingClientRect()
          setSaveV(saveV ? null : { x: r.right - 280, y: r.bottom + 6, anchor: e.currentTarget })
        }}>
          <i className="ti ti-bookmark" />
          表示を保存
        </button>
      </div>
      {saveV && (
        <SaveViewPop x={saveV.x} y={saveV.y} anchor={saveV.anchor} current={curView} note="今の条件（プロジェクト・状態・課題数／予定時間）を"
          onClose={() => setSaveV(null)} onSave={name => { saveMembersView(name); setSaveV(null) }} />
      )}
      {cond && (() => {
        const r = cond.el.getBoundingClientRect()
        return (
          <Menu x={r.left} y={r.bottom + 6} width={230} anchor={cond.el} onClose={() => setCond(null)}>
            {cond.kind === 'status' ? (
              <>
                <div className="t">数える課題の状態</div>
                {ALL_STATUS.map(st => <MenuItem key={st} check={curStatuses.includes(st)} onClick={() => toggleStatus(st)}>{st}</MenuItem>)}
                <div className="sep" />
                <MenuItem icon="filter" onClick={() => setMembers({ statuses: NOT_DONE })}>未完了だけ（完了以外）</MenuItem>
                <MenuItem icon="list" onClick={() => setMembers({ statuses: null })}>すべて</MenuItem>
              </>
            ) : (
              <>
                <div className="t">数えるプロジェクト</div>
                {registered.map(p => <MenuItem key={p.key} check={curProjects.includes(p.key)} onClick={() => toggleProject(p.key)}><span className="dot" style={{ background: p.color, width: 8, height: 8, borderRadius: '50%', display: 'inline-block', marginRight: 6 }} />{p.name}</MenuItem>)}
                <div className="sep" />
                <MenuItem icon="list" onClick={() => setMembers({ projects: null })}>すべて</MenuItem>
              </>
            )}
          </Menu>
        )
      })()}

      {stale?.error && <StaleBanner error={stale.error} fetchedAt={stale.fetchedAt} onRetry={() => void refresh('full')} />}
      {!stale && broken.length > 0 && (
        <div className="banner" role="alert">
          <i className="ti ti-alert-triangle" />
          <span><b>{brokenNames} を読み込めませんでした</b>　{reasons}。このプロジェクトの課題は数えていません</span>
          <div className="sp" />
          {retryable
            ? <button type="button" className="btn" onClick={() => void refresh('full')}><i className="ti ti-refresh" />再試行</button>
            : <button type="button" className="btn" onClick={() => setScreen({ kind: 'settings' })}><i className="ti ti-settings" />設定を開く</button>}
        </div>
      )}
      <div className="gsplit">
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div className="h2" title={prefs.metric === 'hours' ? '予定工数を、予定期間の営業日に均等に割り振って週ごとに足したもの' : undefined}>
        {person && (
          <button type="button" className="back" onClick={backToAll}>
            <i className="ti ti-arrow-left" />
            全員
          </button>
        )}
        負荷
        <span className="sp" />
        <span style={{ fontWeight: 400, color: 'var(--tx3)' }}>{person ? 'マスを押すとその週を示す' : '人を押すと、その人の課題をガントで表示'}</span>
      </div>
      {/* ツールチップが枠で切れないよう、スクロールする枠の外側に置く */}
      <div ref={heatRef} style={{ position: 'relative', flex: 'none' }}>
        <div className="sq" style={{ maxHeight: person ? undefined : '60vh', overflowY: 'auto' }}>
          <div className="mon">
            {monthMarks.map(m => <span key={m.left} style={{ left: m.left }}>{m.text}</span>)}
            {todayW >= 0 && <span className="td" style={{ left: todayW * SQ + 5 }} title="今日の週" />}
          </div>
          {loading ? (
            // 読み込み中：マスの形だけ灰色で出す
            Array.from({ length: 6 }, (_, r) => (
              <div key={r} className="sqr" aria-label={r === 0 ? '読み込み中' : undefined}>
                <span className="who"><i className="sk" style={{ width: 88 }} /></span>
                <div className="cells">{weeks.map(w => <i key={w} style={{ background: 'var(--wk)' }} />)}</div>
              </div>
            ))
          ) : members.length === 0 ? (
            <div className="empty" style={{ padding: '8px 4px' }}>条件に合う課題がありません</div>
          ) : (
            shownMembers.map(m => (
              <div key={m} className={`sqr ${person ? 'on' : ''}`}>
                <span className="who" role="button" tabIndex={0} title={`${person ? m : `${m} の課題をガントで表示`}${noPlanMap.get(m) ? `（予定日未設定 ${noPlanMap.get(m)}件）` : ''}`}
                  onClick={e => (person ? undefined : choose(e, m, null))}
                  onKeyDown={e => { if (!person && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(e, m, null) } }}>
                  <span className="nm">{names.get(m)}</span>
                  <span className="wn">{m}</span>
                </span>
                <div className="cells">
                  {cells.get(m)!.map((c, wi) => {
                    const on = person === m && week === weeks[wi]
                    const cap = capacityOf(aiPrefs, m)
                    return (
                      <i
                        key={wi}
                        className={on ? 'sel' : undefined}
                        style={{ background: SQ_COLORS[bucket(level(c, prefs.metric, cap))] }}
                        onClick={e => choose(e, m, c.issues.length ? weeks[wi] : null)}
                        onMouseEnter={c.issues.length ? e => {
                          const r = e.currentTarget.getBoundingClientRect(), h = heatRef.current!.getBoundingClientRect()
                          setTip({ member: m, wi, cell: { left: r.left - h.left, right: r.right - h.left, top: r.top - h.top } })
                        } : undefined}
                        onMouseLeave={() => setTip(null)}
                      />
                    )
                  })}
                </div>
              </div>
            ))
          )}
          {!person && !loading && members.length > 0 && (
            <div className="sqlg">
              少 {SQ_COLORS.map(c => <i key={c} style={{ background: c }} />)} 多
              <span className="sep" />
              {prefs.metric === 'count' ? '週ごとに期間が重なる課題の数' : prefs.metric === 'remain' ? `週ごとの残工数（${Math.round(((aiPrefs.capacity ?? 40) / 5) * 10) / 10}hで1段・個別稼働を反映）` : `週ごとの予定時間（${Math.round(((aiPrefs.capacity ?? 40) / 5) * 10) / 10}hで1段・個別稼働を反映）`}
            </div>
          )}
        </div>
        {tip && tipCell && (
          <HeatTip cell={tip.cell}>
            <b>{tip.member} · {fmtMD(weeks[tip.wi])}の週</b>
            <br />
            <span className="k">{tipCell.issues.length}件</span>&nbsp; {tipCell.byProject.map(([k, n]) => `${pjName.get(k) ?? k} ${n}`).join(' · ')}
            <br />
            <span className="k">{prefs.metric === 'remain' ? '残工数' : '予定時間'}</span>&nbsp; {Math.round((prefs.metric === 'remain' ? tipCell.remainHours : tipCell.hours) * 10) / 10}h
            {tipCell.noHours > 0 && <span className="k">（工数未設定 {tipCell.noHours}件）</span>}
            {(noPlanMap.get(tip.member) ?? 0) > 0 && <><br /><span className="k">予定日未設定</span>&nbsp; {noPlanMap.get(tip.member)}件</>}
          </HeatTip>
        )}
      </div>

      {person && (
        <>
          <div className="h2">
            {person} のガント <span style={{ fontWeight: 400, color: 'var(--tx3)' }}>· {count}件{(noPlanMap.get(person) ?? 0) > 0 ? `（予定日未設定 ${noPlanMap.get(person)}件）` : ''}</span>
            {week != null && (
              <span className="chip" style={{ fontWeight: 400 }}>
                <b>{fmtMD(week)}〜{fmtMD(week + 6)}</b> の週
                <i className="ti ti-x" title="週の表示を消す" onClick={() => setWeek(null)} />
              </span>
            )}
            <span className="sp" />
            <button type="button" className="btn" style={{ fontWeight: 400 }} title={`${person} の編集できるガントを開く`} onClick={() => setScreen({ kind: 'person', name: person })}>
              <i className="ti ti-edit" />人の画面で編集
            </button>
          </div>
          <div className="gwrap" ref={gridRef}>
            <div className={`grid gscroll ${panning ? 'panning' : ''}`} ref={scroller} onPointerDown={onPanDown}>
              <div className="hd" style={{ width: NAME_COL + tw }}>
                <div className="cols">
                  <div className="c" style={{ width: NAME_COL }}>プロジェクト / 課題</div>
                </div>
                <TimeHeader range={axis} zoom="week" ppd={PPD} today={today} width={tw} />
              </div>
              {count === 0 ? (
                <div className="empty" style={{ padding: '14px 18px' }}>起点より後に期間がある課題はありません{(noPlanMap.get(person) ?? 0) > 0 ? '（予定日未設定の課題は「人の画面で編集」で確かめられます）' : ''}</div>
              ) : (
                <div className="gbody mg" style={{ width: NAME_COL + tw, height: y }}>
                  <div className="bglayer" style={{ left: NAME_COL, width: tw }}>
                    {offs.map(o => <div key={o.x} className={o.holiday ? 'holcol' : 'wkcol'} style={{ left: o.x, width: o.w }} />)}
                    {/* 押したマスの週を薄く示す */}
                    {week != null && <div className="weekband" style={{ left: x(week), width: 7 * PPD }} />}
                  </div>
                  {rows}
                  {today >= axis.start && today <= axis.end && <div className="today" style={{ left: NAME_COL + x(today) + PPD / 2 }} />}
                </div>
              )}
            </div>
          </div>
        </>
      )}
      </div>
      {ai.panel}
      </div>
      {outMenu && <ExportMenu anchor={outMenu} onClose={() => setOutMenu(null)} onHtml={() => void exportHtml().catch(() => setDone({ id: Date.now(), path: null }))} />}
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

/** ヒートマップのツールチップ。モックどおりセルの右に出し、右端で収まらなければ左に出す */
function HeatTip({ cell, children }: { cell: { left: number; right: number; top: number }; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current!, w = el.offsetWidth, max = el.parentElement!.clientWidth
    setLeft(cell.right + 48 + w > max ? Math.max(0, cell.left - 48 - w) : cell.right + 48)
  }, [cell])
  return (
    <div ref={ref} className="tip" style={{ left: left ?? cell.right + 48, top: cell.top + 16, pointerEvents: 'none', visibility: left === null ? 'hidden' : undefined }}>
      {children}
    </div>
  )
}

/** 押したセルの位置から、ガントの領域いっぱいへ広がって消える枠（動きを減らす設定では出さない） */
function zoomFx(from: DOMRect, to: DOMRect) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const el = document.createElement('div')
  el.className = 'zoomfx'
  document.body.append(el)
  const box = (r: DOMRect) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
  el.animate([{ ...box(from), opacity: 0.9 }, { ...box(to), opacity: 0 }], { duration: 240, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' })
  // 隠れたウィンドウなどで動きが進まなくても、枠が残らないように時間で消す
  setTimeout(() => el.remove(), 300)
}
