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
