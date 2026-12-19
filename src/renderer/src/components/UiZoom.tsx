// 画面全体の拡大・縮小。Shift＋ホイール・⌘＋／⌘－／⌘0（WindowsはCtrl）で、文字・行・バーをまとめて大きく・小さくする。
// アプリでは Electron の倍率（ブラウザの拡大と同じ）、デモ（ブラウザ）では CSS の zoom を使う。倍率は各PCに保存
import { useEffect, useRef, useState } from 'react'
import { useUi } from '../store/ui.ts'
import { modKey } from '../store/mode.ts'
import { stepZoom } from '../lib/uiZoom.ts'

const apply = (z: number) => {
  const b = typeof window !== 'undefined' ? window.bpm : undefined
  if (b?.setZoom) b.setZoom(z)
  else document.documentElement.style.zoom = z === 1 ? '' : String(z)
}

export function UiZoom() {
  const zoom = useUi(s => s.uiZoom)
  const setZoom = useUi(s => s.setUiZoom)
  // 変えたときだけ、倍率を画面の下に少しのあいだ出す
  const [hud, setHud] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const first = useRef(true)
  useEffect(() => {
    // 保存値が段にない・壊れているときは近い段に寄せる
    apply(stepZoom(zoom, 0))
    if (first.current) { first.current = false; return }
    setHud(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setHud(false), 900)
  }, [zoom])

  useEffect(() => {
    const step = (dir: 1 | -1) => setZoom(stepZoom(useUi.getState().uiZoom, dir))
    // Shift＋ホイール：細かい量（トラックパッド）はためて100ごとに1段。Macでは横向きの量として届く
    let acc = 0
    const onWheel = (e: WheelEvent) => {
      // バーをドラッグ中（ボタンを押したまま）は、Shiftがドラッグの操作なので拡大しない
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.buttons) return
      e.preventDefault()
      acc += e.deltaY || e.deltaX
      if (Math.abs(acc) < 100) return
      const dir = acc < 0 ? 1 : -1
      acc = 0
      step(dir)
    }
    const onKey = (e: KeyboardEvent) => {
      if (!modKey(e) || e.altKey || e.isComposing) return
      if (e.key === '+' || e.key === '=') { e.preventDefault(); step(1) }
      else if (e.key === '-') { e.preventDefault(); step(-1) }
      else if (e.key === '0') { e.preventDefault(); setZoom(1) }
    }
    window.addEventListener('wheel', onWheel, { passive: false, capture: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('wheel', onWheel, { capture: true })
      window.removeEventListener('keydown', onKey)
    }
  }, [setZoom])

  return hud ? <div className="zoomhud" role="status">{Math.round(zoom * 100)}%</div> : null
}
