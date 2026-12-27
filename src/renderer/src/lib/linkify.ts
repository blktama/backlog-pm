// 本文を「ふつうの文字」と「URL」に分ける（画面側は React の要素として描く。HTML として解釈しない）

export interface TextPart { type: 'text' | 'link'; value: string }

// URL に使える半角の文字だけを拾う（日本語の文が続けて書かれていても、そこで URL が終わる）
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi

/** URL の後ろに付いた句読点や、対になっていない閉じかっこは URL に含めない */
function trimUrl(url: string): string {
  // かっこの数は最初に1回だけ数え、末尾を削るたびに減らす（かっこが長く続いても固まらないように）
  const n: Record<string, number> = { '(': 0, ')': 0, '[': 0, ']': 0 }
  for (const c of url) if (c in n) n[c]++
  let end = url.length
  for (;;) {
    const last = url[end - 1]
    if (!(/[.,;:!?'*]/.test(last) || (last === ')' && n[')'] > n['(']) || (last === ']' && n[']'] > n['[']))) return url.slice(0, end)
    if (last in n) n[last]--
    end--
  }
}

/** 開ける URL か。ホスト名のない書きかけや、[環境URL] のような置き換え前の文字はリンクにしない */
function openable(url: string): boolean {
  if (!/^https?:\/\/[^/?#]/i.test(url)) return false
  try {
    const u = new URL(url)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== ''
  } catch {
    return false
  }
}

export function splitLinks(text: string): TextPart[] {
  const out: TextPart[] = []
  let done = 0
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0])
    if (!openable(url)) continue
    if (m.index > done) out.push({ type: 'text', value: text.slice(done, m.index) })
    out.push({ type: 'link', value: url })
    done = m.index + url.length
  }
  if (done < text.length) out.push({ type: 'text', value: text.slice(done) })
  return out
}
