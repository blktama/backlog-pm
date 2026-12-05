// 読み込み中・0件・エラー・保存中などの表示（モック loading / empty / error-* / saving / save-failed）
import type { ReactNode } from 'react'
import type { Col } from './GanttBody.tsx'
import type { ApiError } from '../../../shared/bridge.ts'
import type { Failed, SaveState } from '../store/data.ts'
import { errorText } from '../lib/backlog.ts'

type Action = { icon: string; label: string; pri?: boolean; onClick: () => void }

/** 画面の中央に出す案内（アイコン・見出し・説明・ボタン） */
export function Blank({ icon, tone, title, children, action, fill }: { icon: string; tone?: 'bad'; title: string; children?: ReactNode; action?: Action; fill?: boolean }) {
  return (
    <div className="blank" style={fill ? { flex: 1 } : undefined}>
      <i className={`ti ti-${icon}`} style={tone === 'bad' ? { color: 'var(--late)' } : undefined} />
      <b>{title}</b>
      {children && <span>{children}</span>}
      {action && (
        <button type="button" className={`btn ${action.pri ? 'pri' : ''}`} onClick={action.onClick}>
          <i className={`ti ti-${action.icon}`} />
          {action.label}
        </button>
      )}
    </div>
  )
}

/** 読み込めなかったときの案内（APIキー・権限・通信） */
export function LoadError({ error, host, onSettings, onRetry }: { error: ApiError; host: string; onSettings: () => void; onRetry: () => void }) {
  if (error.kind === 'auth')
    return (
      <Blank icon="key-off" tone="bad" title="APIキーが使えません" fill action={{ icon: 'settings', label: '設定を開く', pri: true, onClick: onSettings }}>
        {host} から「認証に失敗しました」と返されました。<br />キーが削除されたか、持ち主のアカウントが停止されている可能性があります。
      </Blank>
    )
  if (error.kind === 'perm' || error.kind === 'notfound')
    return (
      <Blank icon="lock" tone="bad" title="このプロジェクトを見る権限がありません" fill action={{ icon: 'settings', label: '設定を開く', pri: true, onClick: onSettings }}>
        APIキーの持ち主がプロジェクトから外れたか、プロジェクトが削除された可能性があります。<br />設定で、左のメニューに出すプロジェクトを選び直せます。
      </Blank>
    )
  return (
    <Blank icon="wifi-off" tone="bad" title={error.kind === 'net' ? 'Backlogに接続できません' : '読み込めませんでした'} fill action={{ icon: 'refresh', label: '再試行', onClick: onRetry }}>
      {error.kind === 'net' ? 'ネットワークを確認してください。' : errorText(error)}
    </Blank>
  )
}

/** 再取得に失敗したとき、前回の内容の上に出す帯 */
export function StaleBanner({ error, fetchedAt, onRetry }: { error: ApiError; fetchedAt?: number; onRetry: () => void }) {
  // 今日取得したものは時刻だけ、前の日なら日付も（古さを読み違えないように）
  const t = fetchedAt ? new Date(fetchedAt) : null
  const hm = t ? `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}` : ''
  const when = !t ? null : t.toDateString() === new Date().toDateString() ? hm : `${t.getMonth() + 1}/${t.getDate()} ${hm}`
  return (
    <div className="banner" role="alert">
      <i className={`ti ti-${error.kind === 'net' ? 'wifi-off' : 'alert-triangle'}`} />
      <span>
        <b>{errorText(error)}</b>　{error.kind === 'net' ? 'ネットワークを確認してください。' : ''}{when ? `表示中の内容は ${when} に取得したものです` : '表示中の内容の取得時刻は不明です'}（編集はできません）
      </span>
      <div className="sp" />
      <button type="button" className="btn" onClick={onRetry}><i className="ti ti-refresh" />再試行</button>
    </div>
  )
}

/** 行の形だけ灰色で出す（初めての読み込み中） */
export function SkeletonRows({ cols, width }: { cols: Col[]; width: number }) {
  // モック loading と同じ並び（6行ごとにマイルストーン見出し）
  const wid = [[0, 0, 140, 0, 0, 0], [14, 44, 96, 34, 58, 30], [14, 44, 120, 34, 58, 30], [14, 44, 84, 34, 58, 30], [14, 44, 110, 34, 58, 30]]
  const bars = [[0, 0], [10, 140], [26, 60], [40, 90], [12, 70], [0, 0], [118, 200], [118, 90], [170, 100], [210, 120], [250, 230]]
  return (
    <div className="skel" aria-label="読み込み中" style={{ width }}>
      {Array.from({ length: 14 }, (_, k) => {
        const grp = k % 6 === 0, w = wid[grp ? 0 : 1 + (k % 4)], b = bars[k % bars.length]
        return (
          <div key={k} className={`rw ${grp ? 'grp' : ''}`}>
            <div className="cols">
              {cols.map((c, i) => (
                <div key={c.id} className="c" style={{ width: c.width, display: 'flex', alignItems: 'center' }}>
                  {w[i] ? <i className="sk" style={{ width: Math.min(w[i], c.width - 16) }} /> : null}
                </div>
              ))}
            </div>
            <div className="tl" style={{ flex: 1 }}>
              {!grp && b[1] ? <i className="sk" style={{ position: 'absolute', left: b[0] + 60, top: 12, width: b[1], height: 8 }} /> : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 保存中（右下）。失敗が残っていれば、失敗した課題と理由・再試行 */
export function SaveToast({ save, onRetry, onClose }: { save: SaveState; onRetry: () => void; onClose: () => void }) {
  if (save.running)
    return (
      <div className="toast" role="status">
        <span className="spin-c" />
        保存中… <span style={{ color: 'var(--tx2)', fontVariantNumeric: 'tabular-nums' }}>{save.total}件中 {save.done}件</span>
      </div>
    )
  const list: Failed[] = save.failed.slice(0, 5)
  return (
    <div className="toast err" role="alert">
      <span className="ngc"><i className="ti ti-exclamation-mark" /></span>
      <div>
        <b>{save.total}件中 {save.failed.length}件を保存できませんでした</b>
        {list.map(f => (
          <div key={f.key} className="fl"><span className="key">{f.key}</span> {f.summary}<em>{errorText(f.error)}</em></div>
        ))}
        {save.failed.length > list.length && <div className="fl" style={{ color: 'var(--tx3)' }}>ほか{save.failed.length - list.length}件</div>}
        <div className="sub">保存できなかった課題は元の日付に戻しました</div>
      </div>
      <div className="acts">
        <button type="button" onClick={onRetry}>再試行</button>
        <button type="button" className="dim" onClick={onClose}>閉じる</button>
      </div>
    </div>
  )
}
