// 今の表示を1つのHTMLファイルにする（ブラウザで開くだけで見られるよう、スタイルと使う文字のフォントを中に入れる）

/** Tabler Icons の形（出力に出るのはツリーの開閉だけなので、図形で描く） */
const ICON_PATH: Record<string, string> = {
  'chevron-down': 'M6 9l6 6l6 -6',
  'chevron-right': 'M9 6l6 6l-6 6'
}

/** アイコン（フォント）を同じ形のSVGに置き換える。ほかのアイコンは消す */
function inlineIcons(root: ParentNode): void {
  root.querySelectorAll('i.ti').forEach(i => {
    const name = [...i.classList].find(c => c.startsWith('ti-'))?.slice(3) ?? ''
    const d = ICON_PATH[name]
    if (!d) return i.remove()
    const span = document.createElement('span')
    span.className = 'ico'
    span.setAttribute('style', i.getAttribute('style') ?? '')
    span.innerHTML = `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`
    i.replaceWith(span)
  })
}

/** unicode-range（U+3000-30FF, U+4E00 など）に、使っている文字が1つでもあるか */
function usesRange(range: string, codes: Set<number>): boolean {
  if (!range) return true
  return range.split(',').some(part => {
    const m = part.trim().replace(/^U\+/i, '').split('-')
    const a = parseInt(m[0].replace(/\?/g, '0'), 16), b = m[1] ? parseInt(m[1], 16) : parseInt(m[0].replace(/\?/g, 'F'), 16)
    for (const c of codes) if (c >= a && c <= b) return true
    return false
  })
}

/** 画面のスタイルのうち出力に要るもの。フォントは使う文字を含む分だけ、中身ごと入れる */
async function collectCss(text: string): Promise<string> {
  const codes = new Set([...text].map(c => c.codePointAt(0)!))
  const out: string[] = []
  const fonts: { css: string; urls: string[] }[] = []
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    for (const r of [...rules]) {
      if (r instanceof CSSFontFaceRule) {
        const family = r.style.getPropertyValue('font-family')
        // アイコンのフォントは使わない（形はSVGで入れる）
        if (/tabler/i.test(family)) continue
        if (!usesRange(r.style.getPropertyValue('unicode-range'), codes)) continue
        const base = sheet.href ?? location.href
        const urls: string[] = []
        const css = r.cssText.replace(/url\((['"]?)([^'")]+)\1\)/g, (_m, _q, u: string) => {
          const abs = new URL(u, base).href
          urls.push(abs)
          return `url("${abs}")`
        })
        fonts.push({ css, urls })
        continue
      }
      // アイコン1つずつの指定（数千件）は入れない
      if (r instanceof CSSStyleRule && /^\.ti[-\s.:,]|^\.ti$/.test(r.selectorText)) continue
      out.push(r.cssText)
    }
  }
  const data = (await window.bpm?.fontData(fonts.flatMap(f => f.urls))) ?? {}
  for (const f of fonts) {
    let css = f.css
    for (const u of f.urls) {
      // 読めなかったフォントは入れない（その文字はOSのフォントで出る）
      if (!data[u]) {
        css = ''
        break
      }
      css = css.replace(`url("${u}")`, `url(data:font/woff2;base64,${data[u]})`)
    }
    if (css) out.unshift(css)
  }
  return out.join('\n')
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export interface SnapshotHead {
  title: string
  sub: string
  color?: string
  /** 見出しの下の行（スペース・取得時刻・版） */
  meta: string[]
  /** 表示条件（右側のチップ） */
  cond: string[]
  /** 末尾の注記（表示：週 など） */
  note?: string
}

/**
 * body：出力する部分のHTML（画面と同じクラス名で描いたもの）。
 * scrollLeft：開いたときの横の位置（画面で見ていた位置）
 */
export async function snapshotHtml(head: SnapshotHead, body: string, scrollLeft = 0): Promise<string> {
  const tpl = document.createElement('template')
  tpl.innerHTML = body
  // 操作のための部品は出さない（行のチェック・マイルストーンの開閉）
  tpl.content.querySelectorAll('.ck, .rw.grp .cols > .c:first-child > *, .rw.grp .tog').forEach(e => e.remove())
  inlineIcons(tpl.content)
  const hd = `<div class="snaphd">
    <div><h1>${head.color ? `<span class="dot" style="background:${esc(head.color)}"></span>` : ''}${esc(head.title)} <span>${esc(head.sub)}</span></h1>
    <p>${head.meta.map(esc).join('　·　')}</p></div>
    <div class="sp"></div><div class="cond">${head.cond.length ? '条件　' : ''}${head.cond.map(c => `<b>${esc(c)}</b>`).join('')}${head.note ? `　${esc(head.note)}` : ''}</div></div>`
  const html = hd + tpl.innerHTML
  const css = await collectCss(html.replace(/<[^>]+>/g, '') + '0123456789/:-()・　')
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="generator" content="Backlog PM">
<title>${esc(head.title)} ${esc(head.sub)}</title>
<style>
${css}
html,body{height:100%}
.ico{display:inline-flex;vertical-align:-2px}
</style>
</head>
<body class="snap">
<div class="app"><main class="main">${html}</main></div>
<script>document.querySelector('.gscroll')&&(document.querySelector('.gscroll').scrollLeft=${Math.max(0, Math.round(scrollLeft))})</script>
</body>
</html>
`
}
