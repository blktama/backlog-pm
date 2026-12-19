// 時間軸ヘッダ（2段：上段＝年月／年、下段＝日・週・月・四半期）と今日の印
import { memo, useMemo } from 'react'
import { header, PPD, type Range, type Zoom } from '../lib/timeline.ts'
import type { Day } from '../lib/date.ts'

/** 11pxの文字の概算幅（全角11px・半角6.5px） */
const textWidth = (s: string) => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0xff ? 11 : 6.5), 0)
/** 今日の線と重なる下段ラベルに敷く背景（丸より下だけ覆い、丸は残す） */
const COVER = { background: 'linear-gradient(var(--panel),var(--panel)) bottom/100% calc(100% - 4px) no-repeat', zIndex: 3, padding: '0 2px' }

type Mark = { id: number; day: Day; name: string; due: string }
const BASE_H = 44, LANE_H = 14
/**
 * マイルストーンの名前の置き方（大線表と同じ）：◆の位置から右へ「◆ 名前」。右端からはみ出すなら左へ。
 * 重なるものは下の段へ詰める。height：見出しの高さ（名前の段の分だけ高くなる）
 */
export function msLayout(marks: Mark[] | undefined, range: Range, ppd: number, width: number) {
  const labels: { m: Mark; x: number; lane: number; right: boolean }[] = []
  const ends: number[] = []
  for (const m of [...(marks ?? [])].sort((a, b) => a.day - b.day)) {
    if (m.day < range.start || m.day > range.end) continue
    const x = (m.day - range.start) * ppd + ppd / 2
    const w = [...`◆ ${m.name}`].reduce((a, c) => a + (c.charCodeAt(0) > 0xff ? 10.5 : 6.5), 0) + 8
    const right = x + w > width
    const l0 = right ? x - w : x - 5, r0 = right ? x + 5 : x + w
    let lane = ends.findIndex(e => e <= l0)
    if (lane < 0) { lane = ends.length; ends.push(0) }
    ends[lane] = r0
    labels.push({ m, x, lane, right })
  }
  return { labels, height: BASE_H + (labels.length ? ends.length * LANE_H + 2 : 0) }
}

// スクロールでは中身が変わらないので、引数が同じなら描き直さない
/** ppd：1日の幅を表示単位の既定から変えるとき（メンバー別ガント） */
/** marks：マイルストーンの期日（下段の下に「◆ 名前」。hl・onMark：クリックで強調） */
export const TimeHeader = memo(function TimeHeader({ range, zoom, today, width, ppd = PPD[zoom], marks, hl, onMark }: { range: Range; zoom: Zoom; today: Day; width: number; ppd?: number; marks?: Mark[]; hl?: number | null; onMark?: (id: number) => void }) {
  const h = useMemo(() => header(range, zoom, ppd), [range, zoom, ppd])
  const { labels, height } = useMemo(() => msLayout(marks, range, ppd, width), [marks, range, ppd, width])
  const todayX = (today - range.start) * ppd + ppd / 2
  return (
    <div className="tl" style={{ width, height }}>
      {h.top.map(l => (
        // 先頭のラベルは表をたたむ丸ボタンと重ならないよう少し右へ
        <div key={`t${l.x}`} className="thd" style={{ left: Math.max(l.x, 16), top: 8, color: 'var(--tx2)', fontWeight: 500 }}>
          {l.text}
        </div>
      ))}
      {h.bottom.map(l => {
        // 今日の線がラベルの文字を貫く場合は、ラベルを線の上に出す。日表示では今日の日付を強調する
        const w = textWidth(l.text)
        const left = zoom === 'day' ? l.x - w / 2 : l.x
        const hit = todayX >= left - 2 && todayX <= left + w + 2
        const isToday = zoom === 'day' && Math.floor(l.x / ppd) === today - range.start
        return (
          <div
            key={`b${l.x}`}
            className="thd"
            style={{
              left: l.x, top: 26,
              ...(zoom === 'day' ? { transform: 'translateX(-50%)' } : {}),
              ...(hit ? COVER : {}),
              ...(isToday ? { color: 'var(--accent)', fontWeight: 600 } : {})
            }}
          >
            {l.text}
          </div>
        )
      })}
      {/* 左端（x=0）の線は表の区切り線と重なるので描かない */}
      {h.lines.filter(l => l.x > 0).map(l => (
        <div key={`l${l.x}`} style={{ position: 'absolute', left: l.x, top: 24, bottom: 0, borderLeft: '1px solid var(--line)' }} />
      ))}
      {labels.map(l => (
        <div key={l.m.id} className={`mpml ${hl === l.m.id ? 'on' : ''} ${l.right ? 'r' : ''}`} style={{ left: l.x, top: BASE_H - 2 + l.lane * LANE_H, cursor: onMark ? 'pointer' : 'default' }}
          role={onMark ? 'button' : undefined} aria-pressed={onMark ? hl === l.m.id : undefined}
          title={`◆ ${l.m.name}　${l.m.due.replaceAll('-', '/')}${onMark ? (hl === l.m.id ? '（クリックで強調を解除）' : '（クリックで、この課題と縦線を強調）') : ''}`}
          onClick={() => onMark?.(l.m.id)}>◆ {l.m.name}</div>
      ))}
      {today >= range.start && today <= range.end && <div className="today head" style={{ left: todayX }} />}
    </div>
  )
})
