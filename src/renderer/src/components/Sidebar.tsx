// 左メニュー（プロジェクト一覧・メンバー・保存した表示）。Ctrl+Bでたたむとアイコンだけのレールになる
import { useUi } from '../store/ui.ts'
import { useData } from '../store/data.ts'
import { keyLabel } from '../store/mode.ts'
import type { Project } from '../lib/types.ts'

/** setup：まだBacklogにつないでいない（プロジェクトの場所に案内だけ出す） */
export function Sidebar({ setup }: { setup?: boolean }) {
  const { screen, setScreen, toggleRail, rail, view, views, applyView, removeView } = useUi()
  const { projects, spaces } = useData()
  // 保存した表示は、今のプロジェクト（ガント以外の画面なら先頭のプロジェクト）のガントで開く
  const openView = (name: string) => {
    const key = screen.kind === 'gantt' && projects.some(p => p.key === screen.projectKey) ? screen.projectKey : projects[0]?.key
    applyView(name, key ?? null)
    if (key) setScreen({ kind: 'gantt', projectKey: key })
  }
  const cur = (key: string) => screen.kind === 'gantt' && screen.projectKey === key
  const me = spaces[0]
  const item = (p: Project) => (
    <a key={p.key} className={cur(p.key) ? 'on' : ''} title={rail ? p.name : undefined} onClick={() => setScreen({ kind: 'gantt', projectKey: p.key })}>
      <span className="dot" style={{ background: p.color }} />
      {p.name}
      <em>{p.key}</em>
    </a>
  )
  const settings = (
    <i className={`ti ti-settings ${screen.kind === 'settings' ? 'on' : ''}`} role="button" tabIndex={0} aria-label="設定" title="設定"
      onClick={() => setScreen({ kind: 'settings' })} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setScreen({ kind: 'settings' }))} />
  )
  return (
    <aside className="side">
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
        ))
      ) : (
        <>
          <div className="sec" style={{ paddingTop: 4 }}>プロジェクト</div>
          <nav className="nav">{projects.map(item)}</nav>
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
          </nav>
        </>
      )}
      {!setup && views.length > 0 && (
        <>
          <div className="sec">保存した表示</div>
          <nav className="nav sub">
            {views.map(v => (
              <a key={v.name} className={v.name === view ? 'cur' : ''} title={rail ? v.name : undefined} onClick={() => openView(v.name)}>
                <i className="ti ti-pin" />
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
          <i className="ti ti-moon" />
          {settings}
        </div>
      )}
    </aside>
  )
}
