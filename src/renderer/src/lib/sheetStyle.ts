// Excel出力（ガント・大線表）で共通の見た目：色・罫線・文字・印刷設定
import type ExcelJS from 'exceljs'
import type { Issue } from './types.ts'

/** 色（ARGB）。出力はいつも明るい色で作る */
export const C = {
  ink: 'FF1E293B', sub: 'FF64748B',
  /** 見出しの地／親課題・工程の行の地／土日祝の地／親の行の土日祝の地 */
  head: 'FFF1F5F9', band: 'FFF1F6FC', off: 'FFF8FAFC', bandOff: 'FFE9F0F8',
  /** 見出しの土曜／日曜・祝日の文字 */
  sat: 'FF5B7DB1', sun: 'FFC2575B',
  /** 今日・予定超過の赤／今日の見出しの地 */
  today: 'FFDC2626', todayBg: 'FFFEE2E2',
  /** 実績の下線 */
  act: 'FF334155',
  white: 'FFFFFFFF'
}

/** 状態の色。theme.css の --st-*（明るい表示）と同じ値（テストでそろっているか確かめる） */
export const STATUS_HEX: Record<string, string> = { 未対応: '#ED8077', 処理中: '#4488C5', 処理済み: '#5EB5A6', 完了: '#A1AF2F' }
export const STATUS_OTHER = '#8A8984'

/** 状態の色（ARGB）。画面の statusHue と同じ決め方：標準の4つ → Backlogに設定された色 → 灰 */
export function statusArgb(is: Pick<Issue, 'status' | 'statusColor'>): string {
  const hex = STATUS_HEX[is.status] ?? (/^#[0-9a-f]{6}$/i.test(is.statusColor ?? '') ? is.statusColor! : STATUS_OTHER)
  return `FF${hex.slice(1).toUpperCase()}`
}

/** 塗りの上の文字色。画面と同じ白が基本。追加した状態の色が明るすぎて白が読めないときだけ濃い文字 */
export function onArgb(bg: string): string {
  const [r, g, b] = [2, 4, 6].map(i => {
    const v = parseInt(bg.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  const contrast = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
  return contrast >= 2.3 ? C.white : C.ink
}

export const font = (o: Partial<ExcelJS.Font> & { argb?: string } = {}): Partial<ExcelJS.Font> => {
  const { argb = C.ink, ...rest } = o
  return { name: 'Arimo', size: 10, color: { argb }, ...rest }
}
export const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })

const side = (style: ExcelJS.BorderStyle, argb: string): Partial<ExcelJS.Border> => ({ style, color: { argb } })
/** 罫線の種類 */
const SIDES = {
  /** 薄いグレーの線 */
  line: side('thin', 'FFE2E8F0'),
  /** 月の変わり目 */
  month: side('thin', 'FFCBD5E1'),
  /** 見出しの下線 */
  head: side('medium', 'FF94A3B8'),
  /** バー・状態の札の上下の白いすき間 */
  gap: side('thick', C.white),
  /** 実績（予定超過は赤） */
  act: side('thick', C.act),
  late: side('thick', C.today),
  /** 見込みの点線 */
  forecast: side('mediumDashed', 'FF8FA3C2'),
  today: side('thin', C.today)
}
export type Side = keyof typeof SIDES
export type Sides = Partial<Record<'top' | 'left' | 'bottom' | 'right', Side | null>>

/** セルの見た目のもと。同じ指定は同じ書式を使い回す（セルが多いので、書き出しが速くなる） */
export interface CellLook { font?: Partial<ExcelJS.Font>; fill?: string | null; sides?: Sides; align?: Partial<ExcelJS.Alignment>; numFmt?: string }
export function styler() {
  const cache = new Map<string, Partial<ExcelJS.Style>>()
  return (cell: ExcelJS.Cell, look: CellLook) => {
    const key = JSON.stringify(look)
    let s = cache.get(key)
    if (!s) {
      s = {}
      if (look.font) s.font = look.font
      if (look.fill) s.fill = fill(look.fill)
      if (look.align) s.alignment = look.align
      if (look.numFmt) s.numFmt = look.numFmt
      const border: Partial<ExcelJS.Borders> = {}
      for (const k of ['top', 'left', 'bottom', 'right'] as const) {
        const v = look.sides?.[k]
        if (v) border[k] = SIDES[v]
      }
      if (Object.keys(border).length) s.border = border
      cache.set(key, s)
    }
    cell.style = s
  }
}

/** 凡例（印と説明を1つのセルに並べる） */
export const legend = (items: { mark: string; argb: string; label: string }[]): ExcelJS.CellRichTextValue => ({
  richText: items.flatMap(({ mark, argb, label }) => [
    { font: font({ size: 9, bold: true, argb }), text: `${mark} ` },
    { font: font({ size: 9, argb: C.sub }), text: `${label}　` }
  ])
})

/** A3横（exceljs の型に A3 がないので番号で指定）、横1ページ。見出しは2ページ目以降にも出す */
export const pageSetup = (headRows: number): Partial<ExcelJS.PageSetup> => ({
  orientation: 'landscape', paperSize: 8 as unknown as ExcelJS.PaperSize,
  fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
  margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
  printTitlesRow: `1:${headRows}`
})
