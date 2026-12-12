// 新しい版のお知らせ（起動時にGitHubのリリースを確かめる）。「更新する」で取ってきて確かめ、
// Backlogへの保存が終わってから入れ替えて起動し直す（保存の途中で終了しないように）
import { useEffect, useState } from 'react'
import { useData } from '../store/data.ts'
import type { UpdateInfo } from '../../../shared/bridge'

type Phase = { kind: 'idle' } | { kind: 'download'; p: number } | { kind: 'wait' } | { kind: 'restart' }

/** Backlogへの保存が終わるまで待つ */
function saveIdle(): Promise<void> {
  if (!useData.getState().save?.running) return Promise.resolve()
  return new Promise(ok => {
    const off = useData.subscribe(s => { if (!s.save?.running) { off(); ok() } })
  })
}

export function UpdateNotice() {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [closed, setClosed] = useState(false)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    const b = window.bpm
    if (!b || b.demo) return
    let live = true
    // 起動の邪魔をしないよう、少し待ってから確かめる
    const t = setTimeout(() => void b.checkUpdate().then(v => { if (live) setInfo(v) }), 3000)
    return () => { live = false; clearTimeout(t) }
  }, [])

  if (!info || closed) return null
  const b = window.bpm!
  const start = async () => {
    setErr(null)
    setPhase({ kind: 'download', p: 0 })
    const off = b.onUpdateProgress(p => setPhase({ kind: 'download', p }))
    try {
      const r = await b.prepareUpdate()
      if (!r.ok) throw new Error(r.message)
      // 保存の途中なら終わるまで待つ。保存に失敗した変更が残っていれば、捨ててよいか聞く
      setPhase({ kind: 'wait' })
      await saveIdle()
      const failed = useData.getState().save?.failed.length ?? 0
      if (failed && !confirm(`Backlogに保存できなかった変更が ${failed}件あります。更新すると、この変更は捨てられます。更新しますか？`)) {
        setPhase({ kind: 'idle' })
        setErr('更新をやめました。保存できなかった変更を確かめてから、もう一度「更新する」を押してください')
        return
      }
      setPhase({ kind: 'restart' })
      const a = await b.applyUpdate()
      if (!a.ok) throw new Error(a.message)
    } catch (e) {
      setPhase({ kind: 'idle' })
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      off()
    }
  }
  const running = phase.kind !== 'idle'
  return (
    <div className="updn" role="status">
      <div className="updh">
        <i className="ti ti-sparkles" />
        <span>新しい版 <b>{info.version}</b> があります<em>今は {info.current}</em></span>
        {!running && <i className="ti ti-x x" role="button" tabIndex={0} aria-label="あとで" title="あとで（次に起動したときにまた知らせます）" onClick={() => setClosed(true)} />}
      </div>
      {info.failed && !running && <div className="upde">前回は入れ替えられませんでした。ダウンロードのページから入れてください</div>}
      {running ? (
        <div className="updp">
          <div className="bar"><span style={{ width: `${phase.kind === 'download' ? phase.p * 100 : 100}%` }} /></div>
          <span>
            {phase.kind === 'download' ? `ダウンロード中 ${Math.round(phase.p * 100)}%`
              : phase.kind === 'wait' ? 'Backlogへの保存が終わるのを待っています…'
              : '入れ替えて起動し直します…'}
          </span>
        </div>
      ) : (
        <div className="upda">
          {info.canInstall ? (
            <button type="button" className="btn pri" title="取ってきて入れ替え、起動し直します" onClick={() => void start()}>
              <i className="ti ti-download" />更新する
            </button>
          ) : (
            <button type="button" className="btn pri" title="このPCでは自動で入れ替えられないので、リリースのページから入れてください" onClick={() => void b.openUrl(info.url)}>
              <i className="ti ti-external-link" />ダウンロードのページ
            </button>
          )}
          <a className="lnk" role="button" tabIndex={0} onClick={() => void b.openUrl(info.url)}>変更点を見る</a>
        </div>
      )}
      {err && <div className="upde" role="alert">{err}</div>}
    </div>
  )
}
