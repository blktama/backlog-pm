// メンバー画面（プロジェクト横断）：負荷ヒートマップ（人×週）＋メンバー別ガント。
// ヒートマップのセルを押すと、その人・その週に期間が掛かる課題だけにガントを絞る（同じセルか × で戻る）
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TopBar, Seg, Btn } from '../components/parts.tsx'
import { TimeHeader } from '../components/TimeHeader.tsx'
import { useUi, type MembersPrefs } from '../store/ui.ts'
import { refresh, today, useData, useIssues } from '../store/data.ts'
import { LoadError, StaleBanner } from '../components/states.tsx'
import { errorText } from '../lib/backlog.ts'
import { type Day, fmtMD, fmtYMD, isValidDay, mondayOf, toDay, toIso } from '../lib/date.ts'
import { offCols, type Range } from '../lib/timeline.ts'
import { actualSpan, planSpan } from '../lib/bars.ts'
import { heat, level, loadIssues, memberOrder, overlaps, shade, weekLabel, weekStarts, type Metric } from '../lib/load.ts'
import { shortKey, shortNames } from '../lib/names.ts'
import type { Issue, StatusName } from '../lib/types.ts'
import { ExportMenu, baseName } from '../components/Export.tsx'
import { snapshotHtml } from '../lib/snapshot.ts'
import { fetchedText } from '../lib/backlog.ts'

/** ヒートマップの週の数・ガントの1日の幅・件名列の幅・行の高さ（モックと同じ） */
const WEEKS = 12
const PPD = 9
const NAME_COL = 330
const RH = 32
const GH = 30
const NOT_DONE: StatusName[] = ['未対応', '処理中', '処理済み']

export function MembersView() {
  const prefs: MembersPrefs = useUi(s => s.members)
  const setMembers = useUi(s => s.setMembers)
  const all = useIssues(s => s.issues)
  const saved = prefs.origin ? toDay(prefs.origin) : NaN
  // ヒートマップは週単位なので起点はその週の月曜に揃える
  const origin = mondayOf(isValidDay(saved) ? saved : today)
  const weeks = useMemo(() => weekStarts(origin, WEEKS), [origin])

  // 負荷に数える課題と、それを持つ人（ヒートマップとガントで同じ基準）
  const issues = useMemo(() => loadIssues(all, { projects: prefs.projects, statuses: prefs.statuses }), [all, prefs.projects, prefs.statuses])
  const spaceMembers = useData(s => s.members)
  // プロジェクトはコードでなく名前で出す
  const pjList = useData(s => s.projects)
  const pjName = useMemo(() => new Map(pjList.map(p => [p.key, p.name])), [pjList])
  const members = useMemo(() => memberOrder(spaceMembers, issues), [spaceMembers, issues])
  const cells = useMemo(() => heat(issues, members, weeks), [issues, members, weeks])
  const names = useMemo(() => shortNames(members), [members])

  // 押したセル（その人・その週に絞る）とツールチップ
  const [picked, setFocus] = useState<{ member: string; week: Day } | null>(null)
  // ツールチップ：押せるセルの位置（ヒートマップの枠に対する座標）
  const [tip, setTip] = useState<{ member: string; wi: number; cell: { left: number; right: number; top: number } } | null>(null)
  const heatRef = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // 条件や起点が変わって、押したセルが表から消えた（または空になった）ら絞り込みは外れる
  const focus = picked && (cells.get(picked.member)?.[weeks.indexOf(picked.week)]?.issues.length ?? 0) > 0 ? picked : null

  const onCell = (e: { currentTarget: Element }, member: string, week: Day) => {
    if (focus?.member === member && focus.week === week) return setFocus(null)
    setFocus({ member, week })
    setTip(null)
    // 押したセルからガントへ広がる動き（共有要素の拡大）
    const to = scroller.current?.getBoundingClientRect()
    if (to) zoomFx(e.currentTarget.getBoundingClientRect(), to)
  }

  // ガントの行：メンバーごとにまとめ、開始日順。ヒートマップの期間（とその前の週）に掛かる課題だけ。
  // 絞り込み中はその人のその週の課題だけ
  const groups = useMemo(() => {
    const [from, to] = focus ? [focus.week, focus.week + 6] : [origin - 7, origin + WEEKS * 7 - 1]
    return members
      .filter(m => !focus || m === focus.member)
      .map(m => ({ m, list: issues.filter(i => i.assignee === m && overlaps(i, from, to)).sort((a, b) => planSpan(a)!.start - planSpan(b)!.start || a.key.localeCompare(b.key)) }))
      .filter(g => g.list.length > 0)
  }, [members, issues, focus, origin])

  // 時間軸：起点の前の週から。ヒートマップの期間・課題の終わり・画面幅のいちばん遠いところまで
  // 幅は日数で持つ（1pxごとに時間軸を作り直さない）
  const [viewDays, setViewDays] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current!
    const ro = new ResizeObserver(() => setViewDays(Math.max(0, Math.floor((el.clientWidth - NAME_COL) / PPD))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const axis: Range = useMemo(() => {
    const start = origin - 7
    // 遠い先の課題が1件あっても時間軸が伸びすぎないよう、起点から1年で止める
    const lastEnd = Math.min(Math.max(...groups.flatMap(g => g.list.map(i => planSpan(i)!.end + 7)), origin + WEEKS * 7 - 1), origin + 365)
    return { start, end: Math.max(lastEnd, start + viewDays - 1) }
  }, [origin, groups, viewDays])
  const tw = (axis.end - axis.start + 1) * PPD
  const x = (d: Day) => (d - axis.start) * PPD
  const offs = useMemo(() => offCols(axis, 'week', PPD), [axis])

  // 絞り込んだら、ガントを上端に戻し、その週が見える位置へ
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !focus) return
    el.scrollTop = 0
    const wx = x(focus.week)
    if (wx < el.scrollLeft || wx + 7 * PPD > el.scrollLeft + el.clientWidth - NAME_COL) el.scrollLeft = Math.max(0, wx - 7 * PPD)
    // x は axis から決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  // ホバーなどで描き直すとき、行は作り直さない
  const { rows, y } = useMemo(() => {
  const rows: ReactNode[] = []
  let y = 0
  for (const g of groups) {
    const collapsed = prefs.collapsed.includes(g.m) && !focus
    rows.push(
      <div key={`g:${g.m}`} className="rw grp" style={{ top: y, width: NAME_COL + tw }}>
        <div className="cols">
          <div className="c" style={{ width: NAME_COL, fontWeight: 600 }}>
            <i className={`ti ti-chevron-${collapsed ? 'right' : 'down'} tog`} style={{ color: 'var(--tx3)', cursor: focus ? 'default' : undefined }} onClick={() => !focus && setMembers({ collapsed: collapsed ? prefs.collapsed.filter(c => c !== g.m) : [...prefs.collapsed, g.m] })} />
            &nbsp;<span className="nm">{names.get(g.m)}</span>&nbsp; {g.m} <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>&nbsp;· {g.list.length}件</span>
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
              <span className="pjtag">{pjName.get(i.projectKey) ?? i.projectKey}</span>
              <span className="key">{shortKey(i.key)}</span>&nbsp; {i.summary}
            </div>
          </div>
          <div className="tl" style={{ width: tw }}>
            <div className="b p" style={{ left: x(ps.start), width: (ps.end - ps.start + 1) * PPD }} />
            {ac && <div className={`b a ${ac.late ? 'late' : ''} ${ac.running ? 'run' : ''}`} style={{ left: x(ac.start), width: (ac.end - ac.start + 1) * PPD }} />}
          </div>
        </div>
      )
      y += RH
    }
  }
  return { rows, y }
    // x は axis から決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, prefs.collapsed, focus, names, axis, setMembers, pjName])

  const tipCell = tip && cells.get(tip.member)?.[tip.wi]
  const label = (w: Day) => weekLabel(w)
  const projectsText = prefs.projects?.map(k => pjName.get(k) ?? k).join(', ')
  const statusText = prefs.statuses && (prefs.statuses.length === NOT_DONE.length && NOT_DONE.every(s => prefs.statuses!.includes(s)) ? '完了以外' : prefs.statuses.join(', '))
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
    root.querySelectorAll('.top, .bar2, .tip, .toast, .pop, .h2 > .sp ~ span, .h2 .chip .ti-x').forEach(e => e.remove())
    // ヒートマップは全員分を見せる（画面では高さを抑えてスクロール）
    root.querySelectorAll<HTMLElement>('.heat').forEach(e => { e.style.maxHeight = 'none' })
    const at = Math.max(0, ...projects.map(p => load[p.key]?.fetchedAt ?? 0))
    const html = await snapshotHtml({
      title: '全プロジェクト',
      sub: 'メンバー',
      meta: [[...new Set(projects.map(p => p.host))].filter(Boolean).join('・'), fetchedText(at || undefined), `Backlog PM ${__APP_VERSION__} で出力`].filter(Boolean),
      cond,
      note: `表示：${prefs.metric === 'count' ? '課題数' : '予定時間'}`
    }, root.innerHTML, scroller.current?.scrollLeft ?? 0)
    const path = await window.bpm!.saveFile(`メンバー_${toIso(today).replaceAll('-', '')}`, 'html', html)
    if (path) setDone({ id: Date.now(), path })
  }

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
    <main className="main" ref={mainRef}>
      <TopBar title="全プロジェクト" sub="メンバー">
        <Seg items={[['count', '課題数'], ['hours', '予定時間']] as [Metric, string][]} value={prefs.metric} onChange={v => setMembers({ metric: v })} />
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
        <Btn icon={`refresh ${busy ? 'spin' : ''}`} title="Backlogから再取得" onClick={() => void refresh('full')} />
        <button
          className={`btn ${outMenu ? 'on' : ''}`}
          disabled={loading}
          onClick={e => setOutMenu(outMenu ? null : e.currentTarget)}
        >
          <i className="ti ti-download" />
          出力
        </button>
      </TopBar>

      <div className="bar2">
        {projectsText && (
          <span className="chip">
            プロジェクト <b>{projectsText}</b>
            <i className="ti ti-x" title="条件を外す" onClick={() => setMembers({ projects: null })} />
          </span>
        )}
        {statusText && (
          <span className="chip">
            状態 <b>{statusText}</b>
            <i className="ti ti-x" title="条件を外す" onClick={() => setMembers({ statuses: null })} />
          </span>
        )}
        <span className="chip add">
          <i className="ti ti-plus" />
          条件
        </span>
      </div>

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
      <div className="h2" title={prefs.metric === 'hours' ? '予定工数を、予定期間の営業日に均等に割り振って週ごとに足したもの' : undefined}>
        {prefs.metric === 'count' ? '負荷（週ごとに期間が重なる課題の数）' : '負荷（週ごとの予定時間 h）'}
      </div>
      {/* ツールチップが枠で切れないよう、スクロールする枠の外側に置く */}
      <div ref={heatRef} style={{ position: 'relative', flex: 'none' }}>
      <div className="heat" style={{ maxHeight: '42vh', overflowY: 'auto' }}>
        {loading ? (
          // 読み込み中：セルの形だけ灰色で出す
          <table aria-label="読み込み中">
            <tbody>
              <tr>
                <th />
                {weeks.map(w => <th key={w}>{label(w).week}<br />{label(w).date}</th>)}
              </tr>
              {Array.from({ length: 6 }, (_, r) => (
                <tr key={r}>
                  <td className="n"><i className="sk" style={{ width: 88 }} /></td>
                  {weeks.map(w => <td key={w}><div className="hc" style={{ background: '#F3F2EF' }} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        ) : members.length === 0 ? (
          <div className="empty" style={{ padding: '8px 4px' }}>条件に合う課題がありません</div>
        ) : (
          <table>
            <tbody>
              <tr>
                <th />
                {weeks.map(w => (
                  <th key={w}>
                    {label(w).week}
                    <br />
                    {label(w).date}
                  </th>
                ))}
              </tr>
              {members.map(m => (
                <tr key={m}>
                  <td className="n">
                    <span className="nm">{names.get(m)}</span>&nbsp; {m}
                  </td>
                  {cells.get(m)!.map((c, wi) => {
                    const lv = level(c, prefs.metric)
                    const on = focus?.member === m && focus.week === weeks[wi]
                    const value = prefs.metric === 'count' ? c.issues.length : Math.round(c.hours)
                    return (
                      <td key={wi}>
                        <div
                          className={`hc ${on ? 'focus' : ''}`}
                          style={{ ...shade(lv), lineHeight: '28px', cursor: c.issues.length ? 'pointer' : undefined }}
                          // 押せるセルはキーボードでも選べる（Enter／Space）
                          role={c.issues.length ? 'button' : undefined}
                          tabIndex={c.issues.length ? 0 : undefined}
                          aria-pressed={c.issues.length ? on : undefined}
                          onClick={c.issues.length ? e => onCell(e, m, weeks[wi]) : undefined}
                          onKeyDown={c.issues.length ? e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              onCell(e, m, weeks[wi])
                            }
                          } : undefined}
                          onMouseEnter={c.issues.length ? e => {
                            const r = e.currentTarget.getBoundingClientRect(), h = heatRef.current!.getBoundingClientRect()
                            setTip({ member: m, wi, cell: { left: r.left - h.left, right: r.right - h.left, top: r.top - h.top } })
                          } : undefined}
                          onMouseLeave={() => setTip(null)}
                        >
                          {value || ''}
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
        {tip && tipCell && (
          <HeatTip cell={tip.cell}>
            <b>{tip.member} · {label(weeks[tip.wi]).week}（{fmtMD(weeks[tip.wi])}〜）</b>
            <br />
            <span className="k">{tipCell.issues.length}件</span>&nbsp; {tipCell.byProject.map(([k, n]) => `${k} ${n}`).join(' · ')}
            <br />
            <span className="k">予定時間</span>&nbsp; {Math.round(tipCell.hours)}h
            {tipCell.noHours > 0 && <span className="k">（工数未設定 {tipCell.noHours}件）</span>}
          </HeatTip>
        )}
      </div>

      <div className="h2">
        メンバー別ガント
        {focus && (
          <span className="chip" style={{ fontWeight: 400 }}>
            担当 <b>{focus.member}</b> · <b>{label(focus.week).week}（{fmtMD(focus.week)}〜{fmtMD(focus.week + 6)}）</b>
            <i className="ti ti-x" title="全員に戻る" onClick={() => setFocus(null)} />
          </span>
        )}
        <span className="sp" />
        <span style={{ fontWeight: 400, color: 'var(--tx3)' }}>{focus ? '同じセルをもう一度押すか × で全員に戻る' : 'ヒートマップのセルを押すと、その人・その週に絞って表示'}</span>
      </div>
      <div className="gwrap">
        <div className="grid gscroll" ref={scroller}>
          <div className="hd" style={{ width: NAME_COL + tw }}>
            <div className="cols">
              <div className="c" style={{ width: NAME_COL }}>担当者 / 課題</div>
            </div>
            <TimeHeader range={axis} zoom="week" ppd={PPD} today={today} width={tw} />
          </div>
          <div className="gbody mg" style={{ width: NAME_COL + tw, height: y }}>
            <div className="bglayer" style={{ left: NAME_COL, width: tw }}>
              {offs.map(o => <div key={o.x} className={o.holiday ? 'holcol' : 'wkcol'} style={{ left: o.x, width: o.w }} />)}
              {/* 絞り込んだ週を薄く示す */}
              {focus && <div className="weekband" style={{ left: x(focus.week), width: 7 * PPD }} />}
            </div>
            {rows}
            {today >= axis.start && today <= axis.end && <div className="today" style={{ left: NAME_COL + x(today) + PPD / 2 }} />}
          </div>
        </div>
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
