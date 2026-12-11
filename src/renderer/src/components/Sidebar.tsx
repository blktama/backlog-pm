// 左メニュー（プロジェクト一覧・メンバー・保存した表示）。Ctrl+Bでたたむとアイコンだけのレールになる
import { useState } from 'react'
import { SIDE_W, useUi } from '../store/ui.ts'
import { hideProject, moveProject, showProject, today, useData } from '../store/data.ts'
import { Menu } from './Menu.tsx'
import { likeMatch } from '../lib/names.ts'
import { keyLabel } from '../store/mode.ts'
import type { Milestone, Project } from '../lib/types.ts'
import { toIso } from '../lib/date.ts'

/** setup：まだBacklogにつないでいない（プロジェクトの場所に案内だけ出す） */
export function Sidebar({ setup }: { setup?: boolean }) {
  const { screen, setScreen, toggleRail, rail, view, views, applyView, removeView, theme, toggleTheme } = useUi()
  const { projects, spaces, spaceProjects } = useData()
  // 保存した表示は、今のプロジェクト（ガント以外の画面なら先頭のプロジェクト）のガントで開く
  const openView = (name: string) => {
    if (views.find(v => v.name === name)?.screen === 'members') {
      applyView(name, null)
      setScreen({ kind: 'members' })
      return
    }
    const key = (screen.kind === 'gantt' || screen.kind === 'plan') && projects.some(p => p.key === screen.projectKey) ? screen.projectKey : projects[0]?.key
    applyView(name, key ?? null)
    if (key) setScreen({ kind: 'gantt', projectKey: key })
  }
  const cur = (key: string) => (screen.kind === 'gantt' || screen.kind === 'plan') && screen.projectKey === key
  const me = spaces[0]
  // 名前だけを1行で出す（長い名前は省略し、マウスを乗せると全体）。たたんだときはキーの頭4文字
  // ドラッグで並べ替える（同じスペースの中だけ）。drop＝落とす先（そのプロジェクトの前か後ろ）
  const [drag, setDrag] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null)
  const endDrag = () => { setDrag(null); setDrop(null) }
  // プロジェクト名の前に、最終マイルストーン（期日がいちばん遅いもの）の日。たいてい稼働日なので
  const milestones = useData(s => s.milestones)
  const lastMs = (key: string) => lastMilestone(milestones, key)
  const item = (p: Project) => {
    const last = lastMs(p.key)
    return (
    <a key={p.key} className={`${cur(p.key) ? 'on' : ''} ${drag === p.key ? 'dragging' : ''} ${drop?.key === p.key ? (drop.after ? 'dropa' : 'dropb') : ''}`}
      title={last ? `${p.name}\n最終マイルストーン：${last.name} ${last.due!.replaceAll('-', '/')}` : p.name}
      draggable={!rail}
      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.key); setDrag(p.key) }}
      onDragOver={e => {
        const from = projects.find(x => x.key === drag)
        if (!from || from.host !== p.host) return
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        const after = e.clientY > r.top + r.height / 2
        if (drop?.key !== p.key || drop.after !== after) setDrop({ key: p.key, after })
      }}
      onDrop={e => { e.preventDefault(); if (drag && drop) moveProject(drag, drop.key, drop.after); endDrag() }}
      onDragEnd={endDrag}
      onClick={() => setScreen({ kind: screen.kind === 'plan' ? 'plan' : 'gantt', projectKey: p.key })}>
      <span className="dot" style={{ background: p.color }} />
      <span className={`pjd ${last && last.due! < todayIso() ? 'past' : ''}`}>{last ? mdOf(last.due!) : '—'}</span>
      <span className="pnm">{p.name}</span>
      <em>{p.key.slice(0, 4)}</em>
      {!rail && (
        <i className="ti ti-x x" role="button" aria-label={`${p.name}を左のメニューから外す`} title="左のメニューから外す（Backlogのプロジェクトはそのまま）"
          onClick={e => { e.stopPropagation(); hideProject(p.key) }} />
      )}
    </a>
    )
  }
  // プロジェクトを追加：参加しているプロジェクトのうち、まだ出していないものを選ぶ
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const [q, setQ] = useState('')
  const addable = spaces.flatMap(s => (spaceProjects[s.origin]?.list ?? [])
    .filter(p => !projects.some(x => x.host === s.host && (x.id === p.id || x.key === p.key)))
    .filter(p => likeMatch(`${p.name} ${p.key}`, q))
    .map(p => ({ s, p })))
  const add = (
    <>
      <a className="addp" title={rail ? 'プロジェクトを追加' : undefined} onClick={e => { setQ(''); setAdding(adding ? null : e.currentTarget) }}>
        <i className="ti ti-plus" />
        <span className="pnm">プロジェクトを追加</span>
      </a>
      {adding && (() => {
        const r = adding.getBoundingClientRect()
        return (
          <Menu x={r.left} y={r.bottom + 4} width={260} anchor={adding} onClose={() => setAdding(null)} className="pop">
            <input autoFocus value={q} placeholder="プロジェクトを検索（% で何文字でも）" onChange={e => setQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && q.trim() && addable[0]) { showProject(addable[0].s.origin, addable[0].p); setAdding(null) } }} />
            <div className="scroll">
              {addable.map(({ s, p }) => (
                <div key={`${s.origin}|${p.id}`} className="o" role="menuitem" title={p.name}
                  onClick={() => { showProject(s.origin, p); setAdding(null); setScreen({ kind: 'gantt', projectKey: p.key }) }}>
                  <span className="pn">{p.name}</span>
                  {spaces.length > 1 && <em>{s.host}</em>}
                </div>
              ))}
              {!addable.length && <div className="empty">{q.trim() ? '見つかりません' : '追加できるプロジェクトはありません'}</div>}
            </div>
          </Menu>
        )
      })()}
    </>
  )
  // 右端のドラッグで幅を変える（ダブルクリックで元の幅）
  const onResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const x0 = e.clientX, w0 = useUi.getState().sideWidth
    document.documentElement.classList.add('side-drag')
    const move = (ev: PointerEvent) => useUi.getState().setSideWidth(w0 + ev.clientX - x0)
    const up = () => {
      document.documentElement.classList.remove('side-drag')
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }
  const settings = (
    <i className={`ti ti-settings ${screen.kind === 'settings' ? 'on' : ''}`} role="button" tabIndex={0} aria-label="設定" title="設定"
      onClick={() => setScreen({ kind: 'settings' })} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setScreen({ kind: 'settings' }))} />
  )
  return (
    <aside className="side">
      {!rail && !setup && (
        <div className="sidesz" title="ドラッグで幅を変える（ダブルクリックで元に戻す）" onPointerDown={onResize} onDoubleClick={() => useUi.getState().setSideWidth(SIDE_W)} />
      )}
      <div className="brand">
        <span className="logo" />
        <span className="lbl">Backlog PM</span>
        <i className="ti ti-layout-sidebar-left-collapse fold-side" title={`${rail ? 'メニューを開く' : 'メニューをたたむ'}（${keyLabel('B')}）`} onClick={toggleRail} />
      </div>
      {setup ? (
        <>
          <div className="sec" style={{ paddingTop: 4 }}>プロジェクト</div>
          <div className="none">接続するとここに出ます</div>
        </>
      ) : spaces.length > 1 ? (
        // スペースが2つ以上なら、スペースごとに分けて出す
        spaces.map((s, i) => (
          <div key={s.origin}>
            <div className="sec" style={i === 0 ? { paddingTop: 4 } : undefined}>{s.host}</div>
            <nav className="nav">{projects.filter(p => p.host === s.host).map(item)}</nav>
          </div>
        )).concat(<nav key="add" className="nav">{add}</nav>)
      ) : (
        <>
          <div className="sec" style={{ paddingTop: 4 }}>プロジェクト</div>
          <nav className="nav">
            {projects.map(item)}
            {add}
          </nav>
        </>
      )}
      {!setup && (
        <>
          <div className="sec">プロジェクト横断</div>
          <nav className="nav">
            <a className={screen.kind === 'members' ? 'on' : ''} title={rail ? 'メンバー' : undefined} onClick={() => setScreen({ kind: 'members' })}>
              <i className="ti ti-users" />
              メンバー
            </a>
            <a className={screen.kind === 'planAll' ? 'on' : ''} title={rail ? '大線表' : undefined} onClick={() => setScreen({ kind: 'planAll' })}>
              <i className="ti ti-timeline" />
              大線表
            </a>
          </nav>
        </>
      )}
      {!setup && views.length > 0 && (
        <>
          <div className="sec">保存した表示</div>
          <nav className="nav sub">
            {views.map(v => (
              <a key={v.name} className={v.name === view && (v.screen === 'members') === (screen.kind === 'members') ? 'cur' : ''}
                title={rail ? v.name : v.screen === 'members' ? 'メンバー画面で開く' : 'ガントで開く'} onClick={() => openView(v.name)}>
                <i className={`ti ti-${v.screen === 'members' ? 'users' : 'pin'}`} />
                {v.name}
                {!rail && (
                  <i className="ti ti-x x" role="button" aria-label={`${v.name}を削除`} title="この表示を削除"
                    onClick={e => { e.stopPropagation(); if (confirm(`保存した表示「${v.name}」を削除しますか？`)) removeView(v.name) }} />
                )}
              </a>
            ))}
          </nav>
        </>
      )}
      <div className="grow" />
      {setup || !me ? (
        <div className="me">{settings}</div>
      ) : (
        <div className="me">
          <span className="av">{me.userName.slice(0, 1)}</span>
          <div>
            <b>{me.userName}</b>
            <small>{me.host}</small>
          </div>
          <i className={`ti ti-${theme === 'dark' ? 'sun' : 'moon'}`} role="button" tabIndex={0}
            aria-label={theme === 'dark' ? '明るい表示にする' : '暗い表示にする'} title={theme === 'dark' ? '明るい表示にする' : '暗い表示にする'}
            onClick={toggleTheme} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggleTheme())} />
          {settings}
        </div>
      )}
    </aside>
  )
}

/** 最終マイルストーン（期日がいちばん遅いもの。期日のないものは数えない） */
export function lastMilestone(ms: Milestone[], projectKey: string): Milestone | null {
  let out: Milestone | null = null
  for (const m of ms) if (m.projectKey === projectKey && m.due && (!out || m.due > out.due!)) out = m
  return out
}
/** 'YYYY-MM-DD' → 'M/D' */
const mdOf = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`
const todayIso = () => toIso(today)
