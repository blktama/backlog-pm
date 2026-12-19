// 画面全体の倍率の段（ブラウザの拡大・縮小と同じ考え方）。1＝100%
// 上限は150%（ウィンドウの最小幅1100pxでも画面が崩れない範囲）
export const UI_ZOOMS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5] as const

/** 今の倍率から dir 段（＋で大きく）動かした倍率。段の間の値は近い段に寄せてから動かす。端では止まる */
export function stepZoom(cur: number, dir: 1 | -1 | 0): number {
  if (!Number.isFinite(cur)) cur = 1
  let i = 0
  for (let k = 1; k < UI_ZOOMS.length; k++) if (Math.abs(UI_ZOOMS[k] - cur) < Math.abs(UI_ZOOMS[i] - cur)) i = k
  return UI_ZOOMS[Math.min(UI_ZOOMS.length - 1, Math.max(0, i + dir))]
}
