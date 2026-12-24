// 日程の変更（ドラッグ・←→キー）のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay } from './date.ts'
import { amount, collectTargets, planShift, shifted, fmtAmount, fmtCount, doneMessage } from './shift.ts'
import type { Issue } from './types.ts'

const base: Issue = {
  key: 'X-1', projectKey: 'X', summary: '', assignee: null, status: '未対応', milestoneId: null, parentKey: null,
  start: '2026-12-07', due: '2026-12-11', actualStart: null, actualEnd: null, estimatedHours: null, actualHours: null, predecessors: [], issueType: null, categories: [], priority: null
}
const mk = (key: string, o: Partial<Issue> = {}): Issue => ({ ...base, key, ...o })

// 親P（子C1・C2）、Pの後続S（Sの子SC）、Sの後続S2、無関係のZ
const ISSUES = [
  mk('P'), mk('C1', { parentKey: 'P' }), mk('C2', { parentKey: 'P' }),
  mk('S', { predecessors: ['P'] }), mk('SC', { parentKey: 'S' }), mk('S2', { predecessors: ['S'] }), mk('Z')
]

test('一緒に動かす課題', () => {
  const keys = (edge: 'move' | 'start' | 'end', alone = false) => collectTargets(ISSUES, ['P'], edge, alone).map(t => `${t.key}:${t.kind}`)
  assert.deepEqual(keys('move'), ['P:main', 'C1:child', 'C2:child', 'S:succ', 'SC:child', 'S2:succ'])
  // 期限だけ変えるときは子は動かさず、後続（とその子）は動かす
  assert.deepEqual(keys('end'), ['P:main', 'S:succ', 'SC:child', 'S2:succ'])
  assert.deepEqual(keys('start'), ['P:main'])
  assert.deepEqual(keys('move', true), ['P:main'])
  // 選んだ課題同士は main のまま（子を選んでいても重ねて数えない）
  assert.deepEqual(collectTargets(ISSUES, ['P', 'C1'], 'move', false).filter(t => t.kind === 'main').map(t => t.key), ['P', 'C1'])
  // 先行関係が輪になっていても止まる
  const loop = [mk('A', { predecessors: ['B'] }), mk('B', { predecessors: ['A'] })]
  assert.deepEqual(collectTargets(loop, ['A'], 'move', false).map(t => t.key), ['A', 'B'])
})

test('カーソルの移動量を営業日に直す', () => {
  const mon = toDay('2026-12-07')
  assert.equal(amount(mon, 3, 'biz'), 3) // 月→木
  assert.equal(amount(mon, 5, 'biz'), 4) // 月→土は金まで
  assert.equal(amount(mon, 7, 'biz'), 5) // 次の月曜
  assert.equal(amount(mon, -1, 'biz'), 0) // 日曜は休日なので動かない（元の位置寄りに止まる）
  assert.equal(amount(mon, -3, 'biz'), -1) // 前の金曜
  assert.equal(amount(mon, 5, 'cal'), 5)
})

test('新しい日付', () => {
  // 月〜金を+1営業日 → 火〜翌月
  assert.deepEqual(shifted(base, 'move', 1, 'biz'), { key: 'X-1', start: '2026-12-08', due: '2026-12-14' })
  assert.deepEqual(shifted(base, 'move', 1, 'cal'), { key: 'X-1', start: '2026-12-08', due: '2026-12-12' })
  assert.deepEqual(shifted(base, 'end', 2, 'biz'), { key: 'X-1', start: '2026-12-07', due: '2026-12-15' })
  assert.deepEqual(shifted(base, 'start', -1, 'biz'), { key: 'X-1', start: '2026-12-04', due: '2026-12-11' })
  // 開始は期限を越えない／期限は開始より前にならない
  assert.deepEqual(shifted(base, 'start', 10, 'biz'), { key: 'X-1', start: '2026-12-11', due: '2026-12-11' })
  assert.deepEqual(shifted(base, 'end', -10, 'biz'), { key: 'X-1', start: '2026-12-07', due: '2026-12-07' })
  // 片方しか日付がなければ移動として扱う
  assert.deepEqual(shifted({ ...base, start: null }, 'end', 1, 'biz'), { key: 'X-1', start: null, due: '2026-12-14' })
})

test('1回分の変更と表示', () => {
  const items = planShift(ISSUES, ['P'], 'move', 3, 'biz', false)
  assert.equal(items.length, 6)
  assert.equal(fmtCount(items), '1件 ＋ 子3件 ＋ 後続2件')
  assert.equal(doneMessage(items, 'move', 3, 'biz'), 'P ほか5件を +3営業日 動かしました')
  assert.deepEqual(planShift(ISSUES, ['P'], 'move', 0, 'biz', false), [])
  // 期限が開始で止まって変わらない課題は含めない
  assert.deepEqual(planShift([mk('A', { start: '2026-12-07', due: '2026-12-07' })], ['A'], 'end', -2, 'biz', false), [])
  const one = planShift(ISSUES, ['P'], 'end', 2, 'biz', true)
  assert.equal(fmtCount(one), '')
  assert.equal(doneMessage(one, 'end', 2, 'biz'), 'P の期限を 12/15 にしました')
  assert.equal(fmtAmount(-2, 'cal'), '-2日')
  assert.equal(fmtAmount(0, 'biz'), '±0')
})

test('衝突のみ押し出し（push）：余裕がある後続は動かさず、ぶつかる後続だけ玉突きで後ろへずらす', () => {
  const chain = [
    mk('A', { start: '2026-12-07', due: '2026-12-09' }),
    mk('B', { start: '2026-12-11', due: '2026-12-14', predecessors: ['A'] }), // Aと1営業日の余裕あり（12/10が空）
    mk('C', { start: '2026-12-15', due: '2026-12-16', predecessors: ['B'] })  // Bと隙間なし
  ]
  // Aを+1営業日（期限12/10）：B（12/11開始）と衝突しないのでAだけ動く
  const r1 = planShift(chain, ['A'], 'move', 1, 'biz', false, 'push')
  assert.deepEqual(r1.map(x => x.key), ['A'])
  // Aを+2営業日（期限12/11）：B（12/11開始）と衝突→Bは12/14〜12/15へ押し出され、C（12/15開始）も12/16〜12/17へ玉突き
  const r2 = planShift(chain, ['A'], 'move', 2, 'biz', false, 'push')
  assert.deepEqual(r2.map(x => [x.key, x.start, x.due]), [
    ['A', '2026-12-09', '2026-12-11'],
    ['B', '2026-12-14', '2026-12-15'],
    ['C', '2026-12-16', '2026-12-17']
  ])
  // 前倒し（-1営業日）では後続を引っ張らない
  const r3 = planShift(chain, ['A'], 'move', -1, 'biz', false, 'push')
  assert.deepEqual(r3.map(x => x.key), ['A'])
})

test('衝突のみ押し出し（push）：循環があれば連動分を取り消す', () => {
  const issues = [
    mk('A'),
    mk('B', { predecessors: ['A', 'C'] }),
    mk('C', { predecessors: ['B'] }),
    mk('D', { predecessors: ['A'] })
  ]
  const explicit = [{ key: 'A', start: '2026-12-07', due: '2026-12-12', kind: 'main' }]
  assert.deepEqual(planShift(issues, ['A'], 'end', 1, 'cal', false, 'push'), explicit)
  const cycleWithSelected = [mk('A', { predecessors: ['B'] }), mk('B', { predecessors: ['A'] })]
  assert.deepEqual(planShift(cycleWithSelected, ['A'], 'end', 1, 'cal', false, 'push'), explicit)
})

test('衝突のみ押し出し（push）：親も後続の子は、二つの制約のうち大きい移動量を使う', () => {
  const issues = [
    mk('A', { due: '2026-12-07' }),
    mk('P', { start: '2026-12-08', due: '2026-12-09', predecessors: ['A'] }),
    mk('C1', { parentKey: 'P', start: '2026-12-07', due: '2026-12-08', predecessors: ['A'] }),
    mk('C2', { parentKey: 'P', start: '2026-12-09', due: '2026-12-10', predecessors: ['A'] })
  ]
  const shift = (list: Issue[]) => planShift(list, ['A'], 'end', 2, 'cal', false, 'push')
  const result = shift(issues)
  assert.deepEqual(result.find(x => x.key === 'C1'), { key: 'C1', start: '2026-12-10', due: '2026-12-11', kind: 'succ' })
  assert.deepEqual(result.find(x => x.key === 'C2'), { key: 'C2', start: '2026-12-11', due: '2026-12-12', kind: 'child' })
  assert.deepEqual(shift([...issues].reverse()), result)
})

test('衝突のみ押し出し（push）：期限が同じか早まるだけなら、衝突があっても後続は動かさない', () => {
  const issues = [mk('A', { due: '2026-12-07' }), mk('B', { start: '2026-12-05', predecessors: ['A'] })]
  assert.deepEqual(planShift(issues, ['A'], 'end', -1, 'cal', false, 'push'), [])
  assert.deepEqual(planShift(issues, ['A'], 'move', -1, 'cal', false, 'push').map(i => i.key), ['A'])
})
