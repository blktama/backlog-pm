// 日付と営業日の計算。日付は「1970-01-01からの日数（UTC基準の整数）」で扱い、時差のずれを避ける
import holidayJp from '@holiday-jp/holiday_jp'

export type Day = number

const HOLIDAYS = new Set(Object.keys(holidayJp.holidays))

/** 'YYYY-MM-DD' → 日数（形式が違えばNaN。Date.UTCは0〜99年を1900年代扱いするためsetUTCFullYearを使う） */
export function toDay(iso: string): Day {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return NaN
  const t = new Date(0)
  t.setUTCFullYear(+m[1], +m[2] - 1, +m[3])
  return t.getTime() / 864e5
}

/** アプリで扱う日付として妥当か（2000〜2100年） */
export function isValidDay(d: Day): boolean {
  return Number.isInteger(d) && d >= toDay('2000-01-01') && d <= toDay('2100-12-31')
}

/** 日数 → 'YYYY-MM-DD' */
export function toIso(d: Day): string {
  return new Date(d * 864e5).toISOString().slice(0, 10)
}

/** 日数 → Date（UTC） */
export function toDate(d: Day): Date {
  return new Date(d * 864e5)
}

/** 端末の今日（ローカル日付） */
export function localToday(): Day {
  const n = new Date()
  return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 864e5
}

/** 曜日（0=日〜6=土） */
export function dow(d: Day): number {
  return toDate(d).getUTCDay()
}

export const isWeekend = (d: Day): boolean => dow(d) % 6 === 0
export const isHoliday = (d: Day): boolean => HOLIDAYS.has(toIso(d))
/** 土日または祝日（会社独自の休日は扱わない） */
export const isOff = (d: Day): boolean => isWeekend(d) || isHoliday(d)

/** 'M/DD' 形式（時間軸・ツールチップ用） */
export function fmtMD(d: Day): string {
  const t = toDate(d)
  return `${t.getUTCMonth() + 1}/${String(t.getUTCDate()).padStart(2, '0')}`
}

/** 'YYYY/MM/DD' 形式（起点の表示用） */
export function fmtYMD(d: Day): string {
  return toIso(d).replaceAll('-', '/')
}

/** その週の月曜日（週は月曜始まり） */
export function mondayOf(d: Day): Day {
  return d - ((dow(d) + 6) % 7)
}

/** ISO週番号 */
export function isoWeek(d: Day): number {
  const thu = mondayOf(d) + 3
  const y = toDate(thu).getUTCFullYear()
  const jan4 = Date.UTC(y, 0, 4) / 864e5
  return Math.floor((thu - mondayOf(jan4)) / 7) + 1
}

/**
 * 営業日差（a→b）。aの翌日からbまで（bを含む）にある営業日の数。b<aなら逆向きに数えて負。
 * 端が休日のときは向きで値が変わる（例：土→金は-1、金→土は0）。差異は「予定終了→実績終了」の向きで使う
 */
export function bizDiff(a: Day, b: Day): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN
  const s = Math.sign(b - a)
  let n = 0
  for (let d = a; d !== b; d += s) if (!isOff(d + s)) n += s
  return n
}

/** aからk営業日進めた日（k<0なら戻す）。k=0でaが休日のときはそのまま返す */
export function addBiz(a: Day, k: number): Day {
  const s = Math.sign(k)
  let d = a
  for (let left = Math.abs(k); left > 0; ) {
    d += s
    if (!isOff(d)) left--
  }
  return d
}

/** その日以降で最初の営業日 */
export function nextBizOrSame(d: Day): Day {
  while (isOff(d)) d++
  return d
}

/** 月の初日 */
export function firstOfMonth(d: Day): Day {
  const t = toDate(d)
  return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) / 864e5
}

/** nか月後の月初 */
export function addMonths(d: Day, n: number): Day {
  const t = toDate(d)
  return Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + n, 1) / 864e5
}
