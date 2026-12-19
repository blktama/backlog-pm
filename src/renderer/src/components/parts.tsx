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

export function Btn({ icon, children, pri, title, onClick }: { icon: string; children?: ReactNode; pri?: boolean; title?: string; onClick?: () => void }) {
  return (
    <button className={`btn ${pri ? 'pri' : ''} ${children ? '' : 'icon'}`} title={title} onClick={onClick}>
      <i className={`ti ti-${icon}`} />
      {children}
    </button>
  )
}

/** 折りたたみを全部開く・全部閉じる（ガント・人の画面の表の上） */
export function FoldButtons({ onOpenAll, onCloseAll }: { onOpenAll: () => void; onCloseAll: () => void }) {
  return (
    <span className="foldall">
      <button className="btn" title="マイルストーン・区分・親課題をすべて開く" aria-label="全部開く" onClick={onOpenAll}><i className="ti ti-fold-down" />全部開く</button>
      <button className="btn" title="マイルストーン・区分・親課題をすべて閉じる" aria-label="全部閉じる" onClick={onCloseAll}><i className="ti ti-fold-up" />全部閉じる</button>
    </span>
  )
}
