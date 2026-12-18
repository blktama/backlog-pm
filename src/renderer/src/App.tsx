// 画面全体の枠（左メニュー＋選択中の画面）。Backlogにまだつないでいなければ接続の画面
import { useEffect } from 'react'
import { Sidebar } from './components/Sidebar.tsx'
import { Blank } from './components/states.tsx'
import { GanttView } from './views/GanttView.tsx'
import { MembersView } from './views/MembersView.tsx'
import { MasterplanView } from './views/MasterplanView.tsx'
import { SettingsView } from './views/SettingsView.tsx'
import { SetupView } from './views/SetupView.tsx'
import { PersonView } from './views/PersonView.tsx'
import { useUi } from './store/ui.ts'
import { refresh, reloadIfNewDay, useData } from './store/data.ts'
import { BROKEN, modKey } from './store/mode.ts'

export function App() {
  const { screen, rail, toggleRail, setScreen, sideWidth } = useUi()
  const ready = useData(s => s.ready)
  // 明るい／暗い：html の data-theme で theme.css の色を切り替える
  const theme = useUi(s => s.theme)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  // アクセントカラー：html の data-accent（出力のページには付けないので、出力はいつも青）
  const accent = useUi(s => s.accent)
  useEffect(() => {
    document.documentElement.dataset.accent = accent
  }, [accent])
  // テーマ：html の data-look で themes.css を当てる（出力のページには付けない）
  const look = useUi(s => s.look)
  useEffect(() => {
    document.documentElement.dataset.look = look
  }, [look])
  const noSpace = useData(s => s.spaces.length === 0)
  const projects = useData(s => s.projects)

  // Ctrl+B（MacはCommand+B）：左メニューをたたむ／開く
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modKey(e) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        toggleRail()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleRail])

  // 再取得：起動時・画面を切り替えたとき・ウィンドウが前面に戻ったとき（前回以降に更新された課題だけ）
  useEffect(() => {
    void refresh('diff')
  }, [screen.kind, screen.kind === 'gantt' || screen.kind === 'plan' ? screen.projectKey : ''])
  useEffect(() => {
    const onFocus = () => {
      // 開いたまま日付が変わっていれば、今日の線や遅れの判定を新しくするため読み込み直す
      reloadIfNewDay()
      void refresh('diff')
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  if (BROKEN)
    return (
      <div className="app"><main className="main">
        <Blank icon="alert-triangle" tone="bad" title="アプリを起動できませんでした">アプリのファイルが壊れている可能性があります。入れ直してください。</Blank>
      </main></div>
    )
  if (!ready) return <div className={`app ${rail ? 'rail' : ''}`}><Sidebar /><main className="main" /></div>
  if (noSpace) return <div className="app"><Sidebar setup /><SetupView /></div>

  // 保存していたプロジェクトが対象から外れていたら先頭のプロジェクトを開く
  const projectKey = (screen.kind === 'gantt' || screen.kind === 'plan') && projects.some(p => p.key === screen.projectKey) ? screen.projectKey : projects[0]?.key
  return (
    <div className={`app ${rail ? 'rail' : ''}`} style={rail ? undefined : { gridTemplateColumns: `${sideWidth}px 1fr` }}>
      <Sidebar />
      {screen.kind === 'settings' ? <SettingsView />
        : screen.kind === 'members' ? <MembersView />
        : screen.kind === 'person' ? <PersonView key={screen.name} name={screen.name} />
        : screen.kind === 'planAll' ? <MasterplanView />
        : screen.kind === 'plan' && projectKey ? <MasterplanView key={projectKey} projectKey={projectKey} />
        : projectKey ? <GanttView key={projectKey} projectKey={projectKey} />
        : (
          <main className="main">
            <Blank icon="folder-plus" title="プロジェクトを追加してください" action={{ icon: 'settings', label: '設定で選ぶ', onClick: () => setScreen({ kind: 'settings' }) }}>
              左のメニューの「＋ プロジェクトを追加」から、見たいプロジェクトを選びます。選んだものだけを読み込みます。
            </Blank>
          </main>
        )}
    </div>
  )
}
