// プロジェクト横断の「人」：その人が抱えている課題（全プロジェクト・完了以外）を、週ごとの負荷とガントで画面いっぱいに
import { TopBar, Btn } from '../components/parts.tsx'
import { PersonPanel } from '../components/PersonPanel.tsx'
import { refresh, useData } from '../store/data.ts'
import { useUi } from '../store/ui.ts'

export function PersonView({ name }: { name: string }) {
  const setScreen = useUi(s => s.setScreen)
  const issues = useData(s => s.issues)
  const busy = useData(s => Object.values(s.load).some(l => l.state === 'loading' || l.busy))
  const me = useData(s => s.spaces[0]?.userName)
  // 課題を押すと、そのプロジェクトのガントへ
  const open = (key: string) => {
    const p = issues.find(i => i.key === key)?.projectKey
    if (p) setScreen({ kind: 'gantt', projectKey: p })
  }
  return (
    <main className="main">
      <TopBar title="全プロジェクト" sub={name === me ? `${name}（自分）` : name}>
        <Btn icon={`refresh ${busy ? 'spin' : ''}`} title="Backlogから再取得" onClick={() => void refresh('full')} />
      </TopBar>
      <div className="gsplit" style={{ overflow: 'auto' }}>
        <PersonPanel key={name} person={name} full onOpen={open} />
      </div>
    </main>
  )
}
