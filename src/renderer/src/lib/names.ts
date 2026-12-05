// 担当者の短い表示名：氏名の先頭2文字（例：佐藤）。同じになる人がいれば姓＋名の頭文字（例：佐藤健）
export function shortNames(names: string[]): Map<string, string> {
  const uniq = [...new Set(names)]
  const two = (n: string) => n.replace(/\s+/g, '').slice(0, 2)
  const count = new Map<string, number>()
  for (const n of uniq) count.set(two(n), (count.get(two(n)) ?? 0) + 1)
  const out = new Map<string, string>()
  for (const n of uniq) {
    if ((count.get(two(n)) ?? 0) < 2) out.set(n, two(n))
    else {
      const [family, given = ''] = n.split(/\s+/)
      out.set(n, family + given.slice(0, 1))
    }
  }
  return out
}

/** 課題キーの短い表示。長いキー（例 YAMAGATA_UNIV-123）は番号だけを「…-123」で出す（全体はマウスを乗せると出す） */
export function shortKey(key: string): string {
  if (key.length <= 8) return key
  const n = key.slice(key.lastIndexOf('-') + 1)
  return `…-${n}`
}

/**
 * 検索語に当たるか。大文字小文字・全角半角は区別しない。
 * % は「何文字でも」（例：山形%病院 → 山形大学病院）。% がなければ途中に含むかどうか（%語% と同じ）
 */
export function likeMatch(text: string, q: string): boolean {
  const norm = (s: string) => s.normalize('NFKC').toLowerCase()
  const parts = norm(q.trim()).split('%').map(p => p.trim())
  if (parts.every(p => !p)) return true
  const re = new RegExp(parts.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'))
  return re.test(norm(text))
}
