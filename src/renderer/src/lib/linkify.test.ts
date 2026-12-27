// 本文の URL を分けるテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitLinks } from './linkify.ts'

const links = (s: string) => splitLinks(s).filter(p => p.type === 'link').map(p => p.value)

test('URL と文字に分ける（つなげると元の文になる）', () => {
  const s = '仕様は https://example.com/a?b=1&c=2#d を参照。\n旧: http://example.jp/x\n以上'
  assert.deepEqual(splitLinks(s), [
    { type: 'text', value: '仕様は ' },
    { type: 'link', value: 'https://example.com/a?b=1&c=2#d' },
    { type: 'text', value: ' を参照。\n旧: ' },
    { type: 'link', value: 'http://example.jp/x' },
    { type: 'text', value: '\n以上' }
  ])
  assert.equal(splitLinks(s).map(p => p.value).join(''), s)
  assert.deepEqual(splitLinks('リンクなし'), [{ type: 'text', value: 'リンクなし' }])
  assert.deepEqual(splitLinks(''), [])
})

test('日本語・かっこ・句読点は URL に含めない', () => {
  assert.deepEqual(links('詳しくはhttps://example.com/docsを見てください'), ['https://example.com/docs'])
  assert.deepEqual(links('（https://example.com/a）、https://example.com/b。'), ['https://example.com/a', 'https://example.com/b'])
  assert.deepEqual(links('(see https://example.com/c).'), ['https://example.com/c'])
  assert.deepEqual(links('[資料](https://example.com/d) [[資料>https://example.com/e]] <https://example.com/f>'),
    ['https://example.com/d', 'https://example.com/e', 'https://example.com/f'])
  // URL の中で対になっているかっこは残す
  assert.deepEqual(links('https://example.com/wiki/A_(B)'), ['https://example.com/wiki/A_(B)'])
})

test('http・https 以外と、中身のないものはリンクにしない', () => {
  assert.deepEqual(links('javascript:alert(1) file:///etc/passwd ftp://example.com https:// です'), [])
  assert.deepEqual(links('<img src=x onerror=alert(1)>'), [])
})

test('開けない書きかけの URL はリンクにしない（文はそのまま残す）', () => {
  for (const s of ['https://[環境URL]/login', 'https://[ENV_URL]/login', 'https://:3000', 'https://?a=1', 'https://#top', 'https:///path', 'http://.', 'https://example.com:port/', 'https://{host}/x']) {
    assert.deepEqual(splitLinks(s), [{ type: 'text', value: s }], s)
  }
  assert.deepEqual(links('http://localhost:3000/a http://[::1]:8080/ https://192.168.0.1'), ['http://localhost:3000/a', 'http://[::1]:8080/', 'https://192.168.0.1'])
})

test('かっこが大量に続いても、すぐに終わる', () => {
  const n = 100_000
  const t0 = performance.now()
  assert.deepEqual(links(`https://example.com/${')'.repeat(n)}`), ['https://example.com/'])
  assert.deepEqual(links(`https://example.com/${']'.repeat(n)}`), ['https://example.com/'])
  // 対になっている分は残す
  assert.deepEqual(links(`https://example.com/${'('.repeat(n)}${')'.repeat(n * 2)}`), [`https://example.com/${'('.repeat(n)}${')'.repeat(n)}`])
  // 1文字削るたびに数え直すと数十秒かかる
  assert.ok(performance.now() - t0 < 2000)
})

