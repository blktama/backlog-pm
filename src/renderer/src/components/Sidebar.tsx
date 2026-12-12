// 左メニュー（プロジェクト一覧・メンバー・保存した表示）。Ctrl+Bでたたむとアイコンだけのレールになる
import { useRef, useState } from 'react'
import { SIDE_W, useUi } from '../store/ui.ts'
import { hideProject, menuOrder, moveProject, showProject, today, useData } from '../store/data.ts'
import { useSettings } from '../store/settings.ts'
import { Menu } from './Menu.tsx'
import { likeMatch } from '../lib/names.ts'
import { DEMO, keyLabel } from '../store/mode.ts'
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
  // 人を追加：左メニューのプロジェクトのメンバーから選ぶ
  const { people, addPerson, removePerson } = useUi()
  const projectUsers = useData(s => s.users)
  const allPeople = [...new Set(projects.flatMap(p => projectUsers[p.key] ?? []))].sort((a, b) => a.localeCompare(b, 'ja'))
  const [addingP, setAddingP] = useState<HTMLElement | null>(null)
  const [pq, setPq] = useState('')
  const [drag, setDrag] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null)
  const endDrag = () => { setDrag(null); setDrop(null) }
  // プロジェクト名の前に、最終マイルストーン（期日がいちばん遅いもの）の日。たいてい稼働日なので
  const milestones = useData(s => s.milestones)
  const lastMs = (key: string) => lastMilestone(milestones, key)
  // ドラッグで並べ替える：プロジェクトは同じスペースの中だけ、区切りはどこへでも
  const dnd = (id: string, host: string | undefined) => ({
    draggable: !rail,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); setDrag(id) },
    onDragOver: (e: React.DragEvent) => {
      if (!drag) return
      const from = projects.find(x => x.key === drag)
      if (from && host !== undefined && from.host !== host) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      const after = e.clientY > r.top + r.height / 2
      if (drop?.key !== id || drop.after !== after) setDrop({ key: id, after })
    },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (drag && drop) moveProject(drag, drop.key, drop.after); endDrag() },
    onDragEnd: endDrag
  })
  const dndCls = (id: string) => `${drag === id ? 'dragging' : ''} ${drop?.key === id ? (drop.after ? 'dropa' : 'dropb') : ''}`
  // 区切り：入れたい所にだけ。文字は入れても入れなくてもよい（ダブルクリックで書き換え）
  const { spacers, order, addSpacer, setSpacerLabel, removeSpacer } = useSettings()
  const [editSp, setEditSp] = useState<string | null>(null)
  const spEsc = useRef(false)
  // 区切りは属するスペース（host）の中でだけ、プロジェクトを前後に落とせる
  const spacer = (id: string, host: string | undefined) => (
    <div key={`~${id}`} className={`spc ${dndCls(`~${id}`)}`} {...dnd(`~${id}`, host)} draggable={!rail && editSp !== id} title={rail ? spacers[id] : 'ドラッグで動かす／ダブルクリックで文字を書く'}
      onDoubleClick={() => !rail && setEditSp(id)}>
      {editSp === id ? (
        <input autoFocus defaultValue={spacers[id]} placeholder="文字（なくてもよい）" aria-label="区切りの文字"
          onBlur={e => { if (!spEsc.current) setSpacerLabel(id, e.target.value.trim()); spEsc.current = false; setEditSp(null) }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { spEsc.current = true; e.currentTarget.blur() } }} />
      ) : (
        <span>{rail ? '' : spacers[id]}</span>
      )}
      {!rail && editSp !== id && <i className="ti ti-x x" role="button" aria-label="区切りを外す" title="区切りを外す" onClick={e => { e.stopPropagation(); removeSpacer(id) }} />}
    </div>
  )
  // プロジェクトと区切りを並び順に。スペースが2つ以上のときは、区切りは前のプロジェクト（先頭なら次）のスペースに入れる
  const ids = menuOrder(projects, order, spacers)
  const hostOf = (i: number): string | undefined => {
    for (let j = i; j >= 0; j--) { const p = projects.find(x => x.key === ids[j]); if (p) return p.host }
    for (let j = i; j < ids.length; j++) { const p = projects.find(x => x.key === ids[j]); if (p) return p.host }
    return undefined
  }
  // 区切りを足す：そのスペースの最後のプロジェクトの後ろ（スペースが1つなら末尾）
  const addSp = (host?: string) => {
    let at = ids.length
    if (host !== undefined) { const last = ids.findLastIndex((k, i) => !k.startsWith('~') && hostOf(i) === host); if (last >= 0) at = last + 1 }
    setEditSp(addSpacer(ids, at))
  }
  const addSpBtn = (host?: string) => !rail && (
    <a className="addp" onClick={() => addSp(host)}>
      <i className="ti ti-separator" />
      <span className="pnm">区切りを追加</span>
    </a>
  )
  const entries = (host?: string) => ids.flatMap((k, i) => {
    if (host !== undefined && hostOf(i) !== host) return []
    if (k.startsWith('~')) return [spacer(k.slice(1), hostOf(i))]
    const p = projects.find(x => x.key === k)
    return p ? [item(p)] : []
  })
  const item = (p: Project) => {
    const last = lastMs(p.key)
    return (
    <a key={p.key} className={`${cur(p.key) ? 'on' : ''} ${dndCls(p.key)}`}
      title={last ? `${p.name}\n最終マイルストーン：${last.name} ${last.due!.replaceAll('-', '/')}` : p.name}
      {...dnd(p.key, p.host)}
      onClick={() => setScreen({ kind: screen.kind === 'plan' ? 'plan' : 'gantt', projectKey: p.key })}>
      <span className="dot" style={{ background: p.color }} />
      <span className={`pjd ${last && last.due! < todayIso() ? 'past' : ''}`}>{last ? mdOf(last.due!) : '—'}</span>
      <span className="pnm">{p.name}</span>
      <em>{p.key.slice(0, 4)}</em>
      {!rail && !DEMO && (
        <i className="ti ti-external-link x home" role="button" aria-label={`${p.name}をBacklogで開く`} title="Backlogでこのプロジェクトのホームを開く"
          onClick={e => { e.stopPropagation(); window.open(`https://${p.host}/projects/${encodeURIComponent(p.key)}`) }} />
      )}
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
            <nav className="nav">{entries(s.host)}{addSpBtn(s.host)}</nav>
          </div>
        )).concat(<nav key="add" className="nav">{add}</nav>)
      ) : (
        <>
          <div className="sec" style={{ paddingTop: 4 }}>プロジェクト</div>
          <nav className="nav">
            {entries()}
            {add}
            {addSpBtn()}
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
          {/* 人：自分と、気にかけている人。その人の全プロジェクトの課題を画面いっぱいに */}
          <div className="sec">人</div>
          <nav className="nav">
            {[...(me ? [me.userName] : []), ...people.filter(n => n !== me?.userName)].map(n => (
              <a key={n} className={screen.kind === 'person' && screen.name === n ? 'on' : ''} title={rail ? n : undefined} onClick={() => setScreen({ kind: 'person', name: n })}>
                <i className={`ti ${n === me?.userName ? 'ti-user-circle' : 'ti-user'}`} />
                <span className="pnm">{n === me?.userName ? `自分（${n}）` : n}</span>
                {!rail && n !== me?.userName && (
                  <i className="ti ti-x x" role="button" aria-label={`${n}を外す`} title="外す"
                    onClick={e => { e.stopPropagation(); removePerson(n); if (screen.kind === 'person' && screen.name === n) setScreen({ kind: 'members' }) }} />
                )}
              </a>
            ))}
            <a className="addp" title={rail ? '人を追加' : undefined} onClick={e => { setPq(''); setAddingP(addingP ? null : e.currentTarget) }}>
              <i className="ti ti-plus" />
              <span className="pnm">人を追加</span>
            </a>
            {addingP && (() => {
              const r = addingP.getBoundingClientRect()
              const cands = allPeople.filter(n => n !== me?.userName && !people.includes(n) && likeMatch(n, pq))
              return (
                <Menu x={r.left} y={r.bottom + 4} width={220} anchor={addingP} onClose={() => setAddingP(null)} className="pop">
                  <input autoFocus value={pq} placeholder="名前を検索" onChange={e => setPq(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && cands[0]) { addPerson(cands[0]); setAddingP(null); setScreen({ kind: 'person', name: cands[0] }) } }} />
                  <div className="scroll">
                    {cands.map(n => (
                      <div key={n} className="o" role="menuitem" onClick={() => { addPerson(n); setAddingP(null); setScreen({ kind: 'person', name: n }) }}>{n}</div>
                    ))}
                    {!cands.length && <div className="empty">{pq.trim() ? '見つかりません' : '追加できる人はいません'}</div>}
                  </div>
                </Menu>
              )
            })()}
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
