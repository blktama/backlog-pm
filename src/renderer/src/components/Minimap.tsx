// ミニマップ：全期間の縮小図と、今見ている範囲の枠。枠のドラッグで移動、ダブルクリックで全期間表示
import { useEffect, useMemo, useRef, useState } from 'react'
import { miniMonths, miniSpans, type Range } from '../lib/timeline.ts'
import type { Day } from '../lib/date.ts'
import type { Issue, Milestone } from '../lib/types.ts'

const LANE_TOP = [2, 8, 14]

interface Props {
  range: Range
  issues: Issue[]
  milestones: Milestone[]
  today: Day
  /** 見えている範囲（日数、小数可） */
  viewStart: number
  viewDays: number
  /** 左端を指定日（小数可）へ移動 */
  onMove: (startDay: number) => void
  onFit: () => void
}

export function Minimap({ range, issues, milestones, today, viewStart, viewDays, onMove, onFit }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const days = range.end - range.start + 1
  const mppd = w / days
  const spans = useMemo(() => miniSpans(issues, milestones), [issues, milestones])
  const months = useMemo(() => miniMonths(range, mppd), [range, mppd])

  // 枠をつかんで動かす。枠の外を押したらそこを中心に移動してからつかむ（ポインタを捕まえるので離し損ねても残らない）
  const grab = useRef<number | null>(null)
  const atDay = (clientX: number) => range.start + (clientX - ref.current!.getBoundingClientRect().left) / mppd
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !mppd) return
    const inWin = (e.target as HTMLElement).classList.contains('win')
    grab.current = inWin ? atDay(e.clientX) - viewStart : viewDays / 2
    if (!inWin) onMove(atDay(e.clientX) - grab.current)
    ref.current!.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (grab.current !== null) onMove(atDay(e.clientX) - grab.current)
  }
  const onUp = () => { grab.current = null }

  return (
    <div
      className="mini"
      ref={ref}
      onPointerDown={onDown}
      onPointerMove={onPointerMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={onFit}
      title="ドラッグで移動／ダブルクリックで全期間"
    >
      {mppd > 0 && (
        <>
          {spans.map((s, i) => (
            <div key={i} className="m" style={{ left: (s.start - range.start) * mppd, width: Math.max(1, (s.end - s.start + 1) * mppd), top: LANE_TOP[s.lane] }} />
          ))}
          {months.map(m => (
            <div key={m.day} className="lbl" style={{ left: (m.day - range.start) * mppd + 3 }}>
              {m.text}
            </div>
          ))}
          <div className="win" style={{ left: (viewStart - range.start) * mppd, width: viewDays * mppd }} />
          <div style={{ position: 'absolute', top: 0, bottom: 0, left: (today - range.start) * mppd, borderLeft: '1.5px solid var(--accent)' }} />
        </>
      )}
    </div>
  )
}
