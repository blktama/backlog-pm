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
