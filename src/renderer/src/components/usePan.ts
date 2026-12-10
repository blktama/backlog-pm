// 何もない所をつかんで、上下左右にスクロールする（ガント・メンバー画面のガントで共通）
import { useState, type RefObject } from 'react'

/**
 * スクロールする枠の onPointerDown に渡す。時間軸の側（.tl）で、canStart が true の所だけつかめる。
 * 少し（4px未満）しか動かさなければクリックのまま。動かした後のクリックは無視する
 */
export function usePan(scroller: RefObject<HTMLElement | null>, canStart: (target: HTMLElement) => boolean = () => true) {
  const [panning, setPanning] = useState(false)
  const onPanDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement
    if (e.button !== 0 || !t.closest('.tl') || !canStart(t)) return
    const el = scroller.current
    if (!el) return
    const x0 = e.clientX, y0 = e.clientY, sl = el.scrollLeft, st = el.scrollTop
    let moved = false
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0
      if (!moved) {
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return
        moved = true
        setPanning(true)
      }
      ev.preventDefault()
      el.scrollLeft = sl - dx
      el.scrollTop = st - dy
    }
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      if (moved) {
        setPanning(false)
        // 離した所の行やメニューが反応しないように
        addEventListener('click', ev => ev.stopPropagation(), { capture: true, once: true })
      }
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }
  return { panning, onPanDown }
}
