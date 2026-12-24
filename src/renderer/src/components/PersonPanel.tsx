// 人が抱えている課題（全プロジェクト）：ガントの右のパネルと、担当者を選ぶときの負荷
// アサインを考えるときに「この人は今どれだけ抱えているか」を、見ているプロジェクトから離れずに確かめる
import { useCallback, useEffect, useMemo } from 'react'
import { bucket, heat, loadIssues, noPlanByMember, SQ_COLORS, weekStarts } from '../lib/load.ts'
import { planSpan } from '../lib/bars.ts'
import { fmtMD, mondayOf, type Day } from '../lib/date.ts'
import { ensureExternal, loadExternal, today, useData } from '../store/data.ts'
import { useUi } from '../store/ui.ts'
import { DEMO } from '../store/mode.ts'
import { statusStyle } from './GanttBody.tsx'
import type { Issue } from '../lib/types.ts'

/** パネルのヒートマップの週数 */
const WEEKS = 12
/** 画面いっぱいに出すときの週数（半年） */
const FULL_WEEKS = 26

/** その人たちの登録外の課題を読む（まだ読んでいなければ。人から調べるので、表示している人の分だけ） */
export function useExternalFor(people: string[]): void {
  const ready = useData(s => s.ready)
  const sig = people.join('\n')
  useEffect(() => {
    if (ready && sig) ensureExternal(sig.split('\n'))
  }, [ready, sig])
}

/**
 * 抱えている課題（全プロジェクト・完了以外）。登録外は、読んである人の分が入る（useExternalFor で読む）
 */
export function useCrossIssues(): Issue[] {
  const all = useData(s => s.issues)
  const ext = useData(s => s.ext.issues)
  return useMemo(() => loadIssues([...all, ...ext], { projects: null, statuses: null }).filter(i => i.status !== '完了'), [all, ext])
}

/** 課題のBacklogのページ（登録したプロジェクトか、読んだ登録外のプロジェクトのスペース）。デモやスペースが分からなければ null */
export function useIssueUrl(): (key: string) => string | null {
  const projects = useData(s => s.projects)
  const ext = useData(s => s.ext.projects)
  return useCallback((key: string) => {
    if (DEMO) return null
    const pk = key.slice(0, key.lastIndexOf('-'))
    const host = projects.find(p => p.key === pk)?.host ?? ext.find(p => p.key === pk)?.host
    return host ? `https://${host}/view/${encodeURIComponent(key)}` : null
  }, [projects, ext])
}

/** プロジェクトの名前と色（登録外は灰色） */
export function useProjectInfo() {
  const projects = useData(s => s.projects)
  const ext = useData(s => s.ext.projects)
  return useMemo(() => {
    const m = new Map<string, { name: string; color: string; order: number }>()
    projects.forEach((p, n) => m.set(p.key, { name: p.name, color: p.color, order: n }))
    // 登録外は名前の横の色を灰色にして見分ける（名前には何も付けない）
    ext.forEach((p, n) => m.set(p.key, { name: p.name, color: 'var(--tx3)', order: 1000 + n }))
    return m
  }, [projects, ext])
}

const md = (d: Day) => fmtMD(d)

/** ガントの右に出す、人が抱えている課題のパネル */
export function PersonPanel({ person, people = [], onPerson, onOpen, onClose, full }: {
  person: string
  /** 選べる人（このプロジェクトのメンバー） */
  people?: string[]
  onPerson?: (name: string) => void
  /** 課題を開く（登録したプロジェクトの課題だけ。登録外は開けない） */
  onOpen: (key: string) => void
  onClose?: () => void
  /** 画面いっぱいに出す（プロジェクト横断の「人」）。ガントだけ、期間を長く */
  full?: boolean
}) {
  const N = full ? FULL_WEEKS : WEEKS
  const issues = useCrossIssues()
  useExternalFor([person])
  const info = useProjectInfo()
  const ext = useData(s => s.ext)
  const weeks = useMemo(() => weekStarts(mondayOf(today), N), [N])
  const mine = useMemo(() => issues.filter(i => i.assignee === person), [issues, person])
  const cells = useMemo(() => heat(mine, [person], weeks).get(person) ?? [], [mine, person, weeks])
  // プロジェクトごと（左メニューの順、登録外は後ろ）、開始日順
  const groups = useMemo(() => {
    const m = new Map<string, Issue[]>()
    for (const i of mine) m.set(i.projectKey, [...(m.get(i.projectKey) ?? []), i])
    return [...m.entries()]
      .sort((a, b) => (info.get(a[0])?.order ?? 999) - (info.get(b[0])?.order ?? 999))
      .map(([k, list]) => ({ k, list: list.sort((a, b) => planSpan(a)!.start - planSpan(b)!.start) }))
  }, [mine, info])
  const options = people.includes(person) ? people : [person, ...people]
  const storedView = useUi(s => s.personView)
  const view = full ? 'gantt' : storedView
  const setView = useUi(s => s.setPersonView)
  const setScreen = useUi(s => s.setScreen)
  const registered = useData(s => s.issues)
  const noPlanCount = useMemo(() => noPlanByMember([...registered, ...ext.issues].filter(i => i.status !== '完了'), { projects: null, statuses: null }).get(person) ?? 0, [registered, ext.issues, person])
  const canOpen = useMemo(() => new Set(registered.map(i => i.key)), [registered])
  // ガント：負荷のマスと同じ週。left/width は％
  const t0 = weeks[0], span = N * 7
  const pct = (d: Day) => (Math.min(Math.max(d - t0, 0), span) / span) * 100
  const todayPct = ((today - t0) / span) * 100
  // 登録したプロジェクトの課題は編集画面、登録外はBacklogのページを開く
  const urlOf = useIssueUrl()
  const open = (i: Issue) => {
    if (canOpen.has(i.key)) onOpen(i.key)
    else { const u = urlOf(i.key); if (u) window.open(u) }
  }
  return (
    <aside className={`ppanel ${view === 'gantt' ? 'wide' : ''} ${full ? 'full' : ''}`} style={{ ['--wkn' as string]: N }} aria-label={`${person} が抱えている課題`}>
      {!full && <div className="pph">
        <select className="dd" aria-label="人" value={person} onChange={e => onPerson?.(e.target.value)}>
          {options.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <span className="ppn">完了以外 {mine.length}件{noPlanCount > 0 ? `（予定なし ${noPlanCount}件）` : ''}</span>
        <span className="seg" role="tablist" aria-label="出し方">
          <button type="button" role="tab" aria-selected={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>リスト</button>
          <button type="button" role="tab" aria-selected={view === 'gantt'} className={view === 'gantt' ? 'on' : ''} onClick={() => setView('gantt')}>ガント</button>
        </span>
        <i className="ti ti-arrows-maximize x" role="button" tabIndex={0} aria-label="人の画面で開く" title={`${person} の編集できるガントを開く`}
          onClick={() => setScreen({ kind: 'person', name: person })} onKeyDown={e => { if (e.key === 'Enter') setScreen({ kind: 'person', name: person }) }} />
        <i className="ti ti-x x" role="button" tabIndex={0} aria-label="閉じる" onClick={onClose} onKeyDown={e => { if (e.key === 'Enter') onClose?.() }} />
      </div>}
      <div className="pps">負荷（週ごと・全プロジェクト）</div>
      <div className="ppheat">
        {view === 'gantt' && <span className="ppl">{md(weeks[0])}〜</span>}
        {cells.map((c, k) => (
          <span key={k} className="sqm" style={{ background: SQ_COLORS[bucket(c.issues.length)] }}
            title={`${md(weeks[k])}〜 ${c.issues.length}件${c.hours ? `・${Math.round(c.hours * 10) / 10}h` : ''}`} />
        ))}
      </div>
      <div className="ppm" style={view === 'gantt' ? { marginLeft: 'var(--ppl)' } : undefined}>{weeks.filter((w, k) => (k === 0 && new Date(weeks[1] * 864e5).getUTCDate() > 14) || (k > 0 && new Date(w * 864e5).getUTCDate() <= 7)).map(w => <span key={w} style={{ left: view === 'gantt' ? `${(weeks.indexOf(w) / N) * 100}%` : weeks.indexOf(w) * 18 }}>{new Date(w * 864e5).getUTCMonth() + 1}月</span>)}</div>
      {ext.state === 'loading' && <div className="pps"><span className="spin-c sm" style={{ marginLeft: 0 }} /> 登録外のプロジェクトを読み込み中…</div>}
      {/* 読めなかったときは、登録したプロジェクトの分だけだと分かるように */}
      {ext.state === 'error' && (
        <div className="ppe" role="alert" style={{ color: 'var(--err)' }}>
          登録外のプロジェクトを読み込めませんでした（今は登録したプロジェクトの分だけ）。
          <a className="lnk" role="button" tabIndex={0} onClick={() => void loadExternal([person])}>もう一度</a>
        </div>
      )}
      <div className="pps" style={{ marginTop: 10 }}>抱えている課題</div>
      {!groups.length && <div className="ppe">予定日のある、完了以外の課題はありません</div>}
      {groups.map(g => (
        <div key={g.k} className="ppg">
          <div className="ppgh">
            <span className="dot" style={{ background: info.get(g.k)?.color ?? 'var(--tx3)' }} />
            {info.get(g.k)?.name ?? g.k}
            <span className="ppn">{g.list.length}件</span>
          </div>
          {view === 'gantt' ? g.list.map(i => {
            const s = planSpan(i)!
            const a = pct(s.start), b = pct(s.end + 1)
            return (
              <div key={i.key} className={`ppgr ${canOpen.has(i.key) || urlOf(i.key) ? 'can' : ''}`} title={`${i.key} ${i.summary}\n${i.status}・${md(s.start)}〜${md(s.end)}`} onClick={() => open(i)}>
                <span className="ppt">{i.summary}</span>
                <span className="pptl">
                  {weeks.map(w => <i key={w} />)}
                  {todayPct >= 0 && todayPct <= 100 && <b className="pptd" style={{ left: `${todayPct}%` }} />}
                  {b > a && <span className={`ppbar ${s.end < today ? 'past' : ''}`} style={{ left: `${a}%`, width: `${b - a}%`, background: statusStyle(i).background }} />}
                  {s.start - t0 >= span && <em className="ppcut">›</em>}
                  {s.end + 1 - t0 > span && s.start - t0 < span && <em className="ppcut">›</em>}
                  {s.end < t0 && <em className="ppcut l">‹</em>}
                </span>
              </div>
            )
          }) : g.list.map(i => {
            const s = planSpan(i)!
            return (
              <div key={i.key} className={`ppi ${canOpen.has(i.key) || urlOf(i.key) ? 'can' : ''}`} title={`${i.key} ${i.summary}`} onClick={() => open(i)}>
                <span className="st" style={statusStyle(i)}>{i.status}</span>
                <span className="ppt">{i.summary}</span>
                <span className="ppd">{md(s.start)}〜{md(s.end)}</span>
              </div>
            )
          })}
        </div>
      ))}
    </aside>
  )
}

/**
 * 担当者を選ぶときの負荷：選ぶ課題の予定期間（最大8週）に、ほかに抱えている課題の数を週ごとに並べる。
 * 予定日がなければ出さない
 */
export function usePickLoad(targets: Issue[], users: string[]): { weeks: Day[]; of: (name: string) => { levels: number[]; count: number } } | null {
  const issues = useCrossIssues()
  const sig = targets.map(t => `${t.key}:${t.start}:${t.due}`).join(',')
  return useMemo(() => {
    const spans = targets.map(t => planSpan(t)).filter((s): s is NonNullable<typeof s> => !!s && Number.isFinite(s.start))
    if (!spans.length) return null
    const s = Math.min(...spans.map(x => x.start)), e = Math.max(...spans.map(x => x.end))
    const mon = mondayOf(s)
    const weeks = weekStarts(mon, Math.min(8, Math.max(1, Math.ceil((e - mon + 1) / 7))))
    const keys = new Set(targets.map(t => t.key))
    const others = issues.filter(i => !keys.has(i.key))
    const cells = heat(others, users, weeks)
    const counts = new Map<string, number>()
    for (const i of others) {
      const p = planSpan(i)!
      if (p.start <= e && p.end >= s) counts.set(i.assignee!, (counts.get(i.assignee!) ?? 0) + 1)
    }
    return { weeks, of: (name: string) => ({ levels: (cells.get(name) ?? []).map(c => bucket(c.issues.length)), count: counts.get(name) ?? 0 }) }
    // 選ぶ課題の配列は描画のたびに作り直されるので、キーと予定日で見る（検索のたびに数え直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, users, issues])
}
