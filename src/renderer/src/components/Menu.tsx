// 小さなメニュー（列メニュー・範囲・右クリック）。見た目はモックの .colmenu。
// 外側を押す・Esc・ウィンドウの切替で閉じる。画面の端からはみ出さないよう位置を寄せる
import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * anchor：メニューを開いたボタン。押したときはボタン側で開閉するので「外側」とみなさない。
 * above：y をメニューの下端にする（画面下の操作バーから上へ開く）
 */
export function Menu({ x, y, width, anchor, above, onClose, children, className = 'colmenu', role = 'menu', label }: { x: number; y: number; width?: number; anchor?: HTMLElement; above?: boolean; onClose: () => void; children: ReactNode; className?: string; role?: 'menu' | 'dialog'; label?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect()
    const top = above ? y - r.height : y
    const next = { left: Math.max(8, Math.min(x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(top, innerHeight - r.height - 8)) }
    // 中身が変わって大きさが変わったときも位置を直す（同じ位置なら描き直さない）
    setPos(p => (p.left === next.left && p.top === next.top ? p : next))
  })
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !anchor?.contains(t)) onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    // 開いたクリック自体で閉じないよう、次の操作から受け付ける
    const t = setTimeout(() => {
      addEventListener('pointerdown', down, true)
      addEventListener('keydown', key)
      addEventListener('blur', onClose)
      addEventListener('resize', onClose)
    })
    return () => {
      clearTimeout(t)
      removeEventListener('pointerdown', down, true)
      removeEventListener('keydown', key)
      removeEventListener('blur', onClose)
      removeEventListener('resize', onClose)
    }
  }, [onClose, anchor])
  return (
    <div ref={ref} className={className} role={role} aria-label={label} style={{ position: 'fixed', left: pos.left, top: pos.top, width }}>
      {children}
    </div>
  )
}

/** メニューの1項目。押したらメニューを閉じる */
export function MenuItem({ icon, check, note, disabled, onClick, children }: {
  icon?: string; check?: boolean; note?: string; disabled?: boolean; onClick: () => void; children: ReactNode
}) {
  return (
    <div className={`o ${disabled ? 'off' : ''}`} role="menuitem" aria-disabled={disabled} onClick={disabled ? undefined : onClick}>
      {check !== undefined && <span className={`ck ${check ? 'on' : ''}`} />}
      {icon && <i className={`ti ti-${icon}`} />}
      {children}
      {note && <em>{note}</em>}
    </div>
  )
}
