// 小さな共通部品（モックの .top / .seg / .btn をそのまま部品化）
import type { ReactNode } from 'react'

export function TopBar({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="top">
      <div className="crumb">
        {title} <span>/ {sub}</span>
      </div>
      <div className="sp" />
      {children}
    </div>
  )
}

export function Seg<T extends string>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {items.map(([v, label]) => (
        <b key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </b>
      ))}
    </div>
  )
}

/** 上の帯の仕切り（役割の切れ目） */
export const TSep = () => <span className="tsep" aria-hidden="true" />

export function Btn({ icon, children, pri, title, onClick }: { icon: string; children?: ReactNode; pri?: boolean; title?: string; onClick?: () => void }) {
  return (
    <button className={`btn ${pri ? 'pri' : ''} ${children ? '' : 'icon'}`} title={title} aria-label={children ? undefined : title} onClick={onClick}>
      <i className={`ti ti-${icon}`} />
      {children}
    </button>
  )
}

/**
 * 開け閉めの小さなボタン（見出しの行の左上に置く）：全部閉じる・段ごと（2段目まで・3段目まで…）・全部開く。
 * levels：見出しの段の名前（1段目から。例：大区分・中区分・小区分）。onLevel(k)：k段目の見出しまで出す。
 * selCount・onClearSel：課題を選んでいるときだけ、先頭に「選択を解除」を出す
 */
export function FoldButtons({ levels = [], onLevel, onOpenAll, onCloseAll, selCount = 0, onClearSel }: {
  levels?: string[]; onLevel?: (k: number) => void; onOpenAll: () => void; onCloseAll: () => void; selCount?: number; onClearSel?: () => void
}) {
  return (
    <span className="foldall" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
      {onClearSel && selCount > 0 && (
        <button type="button" className="fdb sel" title={`選択を解除（${selCount}件。Escでも解除）`} aria-label="選択を解除" onClick={onClearSel}><i className="ti ti-square-minus" /><span>{selCount}</span></button>
      )}
      <button type="button" className="fdb" title={levels.length ? `全部閉じる（${levels[0]}だけにする）` : '全部閉じる'} aria-label="全部閉じる" onClick={onCloseAll}><i className="ti ti-fold-up" /></button>
      {onLevel && levels.slice(1, 8).map((l, n) => (
        <button key={n} type="button" className="fdb" title={`${l}まで開く`} aria-label={`${l}まで開く`} onClick={() => onLevel(n + 2)}><i className={`ti ti-square-number-${n + 2}`} /></button>
      ))}
      <button type="button" className="fdb" title="全部開く" aria-label="全部開く" onClick={onOpenAll}><i className="ti ti-fold-down" /></button>
    </span>
  )
}
