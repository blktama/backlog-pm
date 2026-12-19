import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildGroupPhases, buildPhases, progressOf, projectLine, zigDay } from './masterplan.ts'
import { groupersOf } from './grouping.ts'
import { toDay } from './date.ts'
import type { Issue, Milestone } from './types.ts'

const base: Issue = { key: 'K-1', projectKey: 'K', summary: 's', assignee: null, status: '未対応', start: null, due: null, actualStart: null, actualEnd: null, milestoneId: null, parentKey: null, estimatedHours: null, actualHours: null, predecessors: [], issueType: null, categories: [], priority: null } as Issue
const is = (k: string, o: Partial<Issue>): Issue => ({ ...base, key: k, ...o })
const T = toDay('2026-12-05')

test('進み：予定時間の重み。予定時間のない課題は平均として数える', () => {
  assert.equal(progressOf([is('a', { status: '完了', estimatedHours: 30 }), is('b', { estimatedHours: 10 })]), 0.75)
  // 予定時間がひとつもなければ件数
  assert.equal(progressOf([is('a', { status: '処理済み' }), is('b', {}), is('c', {}), is('d', {})]), 0.25)
  assert.equal(progressOf([is('a', { status: '完了', estimatedHours: 10 }), is('b', {})]), 0.5)
  assert.equal(progressOf([]), 0)
})

test('工程：期間・件数・見込み・大きな課題', () => {
  const ms: Milestone[] = [
    { id: 2, projectKey: 'K', name: '設計', due: '2026-12-11', description: '顧客確認待ち' },
    { id: 1, projectKey: 'K', name: '要件', due: '2026-11-27' },
    { id: 3, projectKey: 'K', name: '空', due: null }
  ]
  const list = [
    is('K-1', { milestoneId: 1, status: '完了', start: '2026-10-05', due: '2026-11-20' }),
    is('K-2', { milestoneId: 2, status: '処理中', start: '2026-11-02', due: '2026-12-11', estimatedHours: 10 }),
    is('K-3', { milestoneId: 2, parentKey: 'K-2', status: '完了', start: '2026-11-02', due: '2026-11-20', estimatedHours: 10 }),
    // 期限を過ぎた未対応：見込みは今日から期間ぶん
    is('K-4', { milestoneId: 2, start: '2026-11-24', due: '2026-12-04', estimatedHours: 20 }),
    is('K-5', { start: '2026-12-01', due: '2026-12-02' })
  ]
  const ph = buildPhases(list, ms, T)
  assert.deepEqual(ph.map(p => p.name), ['要件', '設計', 'マイルストーンなし'])
  const d = ph[1]
  assert.equal(d.start, toDay('2026-11-02'))
  assert.equal(d.end, toDay('2026-12-11'))
  assert.equal(d.due, toDay('2026-12-11'))
  assert.deepEqual([d.done, d.all], [1, 3])
  assert.equal(d.progress, 0.25)
  assert.ok(d.forecast != null && d.forecast > d.end)
  assert.equal(d.memo, '顧客確認待ち')
  // 親（K-2）は子を含めて1行、K-4 は親なしで1行
  assert.deepEqual(d.items.map(i => i.key), ['K-2', 'K-4'])
  assert.equal(d.items[0].progress, 1)
  assert.equal(ph[2].due, null)
  // 処理中で実績開始日のない課題は、予定どおりに始めたとみなす（見込みを延ばさない）
  const run = buildPhases([is('K-9', { milestoneId: 1, status: '処理中', start: '2026-11-02', due: '2026-12-20' })], ms, T)
  assert.equal(run[0].forecast, null)
})

test('イナズマ線と全体の行', () => {
  // 始まっていない・済んだ工程は今日
  assert.equal(zigDay(T + 3, T + 10, 0, T), T + 0.5)
  assert.equal(zigDay(T - 10, T - 1, 1, T), T + 0.5)
  assert.equal(zigDay(T - 10, T + 9, 0.5, T), T)
  const ms: Milestone[] = [{ id: 1, projectKey: 'K', name: 'A', due: '2026-11-20' }, { id: 2, projectKey: 'K', name: 'B', due: '2026-12-25' }]
  const line = projectLine(buildPhases([
    is('a', { milestoneId: 1, status: '完了', start: '2026-11-01', due: '2026-11-20' }),
    is('b', { milestoneId: 2, start: '2026-11-21', due: '2026-12-25' })
  ], ms, T), T)!
  assert.equal(line.current?.name, 'B')
  assert.deepEqual([line.done, line.all], [1, 2])
  assert.equal(line.at, toDay('2026-11-21'))
  // 開始日だけのマイルストーン：開始日の1日。課題のない過去の工程は今の工程にしない
  const odd = buildPhases([], [{ id: 1, projectKey: 'K', name: 'S', due: null, start: '2026-12-01' }, { id: 2, projectKey: 'K', name: '空', due: '2026-11-27' }], T)
  assert.deepEqual(odd.map(p => [p.name, p.start === p.end]), [['空', true], ['S', true]])
  assert.ok(odd.every(p => Number.isFinite(p.start) && Number.isFinite(p.end)))
  assert.equal(projectLine(odd, T)!.current, null)
})

test('まとめ方：1段目の値ごとの工程（選択肢の順、未設定は最後、子は親のまとめ）。2段目は開いたときの行', () => {
  const fields = [{ id: 7, name: '大区分', items: ['受注', '在庫'] }, { id: 8, name: '小区分', items: ['登録', '検索', '照会'] }]
  const list = [
    is('P', { start: '2026-12-01', due: '2026-12-20', attrs: { 7: '受注', 8: '登録' } }),
    is('C', { parentKey: 'P', start: '2026-12-01', due: '2026-12-10', attrs: { 7: '在庫', 8: '照会' } }),
    is('A', { start: '2027-01-04', due: '2027-01-08', attrs: { 7: '在庫', 8: '照会' } }),
    is('B', { start: '2026-12-14', due: '2026-12-18', attrs: { 7: '受注', 8: '検索' } }),
    is('N', { start: '2026-12-07', due: '2026-12-09' })
  ]
  const ps = buildGroupPhases(list, [], groupersOf(['f:7', 'f:8'], fields, [], list), T)
  assert.deepEqual(ps.map(p => `${p.name}:${p.all}`), ['受注:3', '在庫:1', '（大区分 未設定）:1'])
  assert.deepEqual(ps[0].items.map(i => i.summary), ['登録', '検索'])
  assert.equal(ps[0].id, 'g:受注')
  assert.equal(ps[2].id, null)
  // 2段目のまとめを開くと、中の大きな課題（親課題か、親がまとめにない課題）が出る。子は親の行にまとまる
  assert.deepEqual(ps[0].items[0].kids?.map(k => k.key), ['P'])
  assert.deepEqual(ps[0].items[1].kids?.map(k => k.key), ['B'])
})

test('まとめ方：3段なら、2段目を開くと3段目のまとめ、それを開くと中の大きな課題', () => {
  const fields = [{ id: 7, name: '大区分', items: ['受注'] }, { id: 8, name: '中区分', items: ['登録'] }, { id: 9, name: '小区分', items: ['入力画面', '確認画面'] }]
  const list = [
    is('P', { start: '2026-12-01', due: '2026-12-20', attrs: { 7: '受注', 8: '登録', 9: '入力画面' } }),
    is('C', { parentKey: 'P', start: '2026-12-01', due: '2026-12-10' }),
    is('Q', { start: '2027-01-04', due: '2027-01-08', attrs: { 7: '受注', 8: '登録', 9: '入力画面' } }),
    is('R', { start: '2026-12-14', due: '2026-12-18', attrs: { 7: '受注', 8: '登録', 9: '確認画面' } })
  ]
  const [p] = buildGroupPhases(list, [], groupersOf(['f:7', 'f:8', 'f:9'], fields, [], list), T)
  const sub = p.items[0]
  assert.equal(sub.summary, '登録')
  assert.deepEqual(sub.kids?.map(k => k.summary), ['入力画面', '確認画面'])
  assert.deepEqual(sub.kids?.[0].kids?.map(k => k.key), ['P', 'Q'])
})

test('イナズマ線：期日が先でも、課題の予定でいうと済んだ日の分で折れる（期日に引っ張られない）', () => {
  // 期日は半年先。課題は12月中の3件で、2件済み・最後の1件（12/14〜12/18）が未着手
  const m: Milestone = { id: 1, projectKey: 'K', name: 'P2', due: '2027-07-30', start: null }
  const list = [
    is('a', { milestoneId: 1, status: '完了', start: '2026-11-02', due: '2026-11-06', estimatedHours: 10 }),
    is('b', { milestoneId: 1, status: '完了', start: '2026-11-09', due: '2026-11-13', estimatedHours: 10 }),
    is('c', { milestoneId: 1, start: '2026-11-30', due: '2026-12-04', estimatedHours: 10 })
  ]
  const [p] = buildPhases(list, [m], T)
  // 帯×進み（2/3）なら翌年3月あたりまで前に折れていたが、課題の予定では c が始まるはずだった日（11/30）。
  // b の終わり（11/13）から c の始まりまでは予定のない期間なので、遅れには数えない
  assert.ok(Math.abs(p.at - toDay('2026-11-30')) < 0.01)
  assert.ok(p.at < T)
  // 課題の予定の最後（c の期限）から期日までは「課題がまだない期間」
  assert.equal(p.work, toDay('2026-12-04'))
  assert.equal(p.end, toDay('2027-07-30'))
})

test('イナズマ線：済んだ課題と、まだ始まらない課題だけなら、予定どおり（今日）', () => {
  const m: Milestone = { id: 1, projectKey: 'K', name: 'P', due: '2027-08-31', start: null }
  const [p] = buildPhases([
    is('a', { milestoneId: 1, status: '完了', start: '2026-08-03', due: '2026-09-25', estimatedHours: 40 }),
    is('b', { milestoneId: 1, start: '2027-01-11', due: '2027-03-31', estimatedHours: 40 })
  ], [m], T)
  assert.equal(p.at, T + 0.5)
})

test('工程の並び：期日の早い順（課題の予定が期日を越えても順番は変えない）', () => {
  const ms: Milestone[] = [
    { id: 1, projectKey: 'K', name: 'A', due: '2027-05-31' },
    { id: 2, projectKey: 'K', name: 'B', due: '2027-03-31' },
    { id: 3, projectKey: 'K', name: 'C', due: null }
  ]
  const ph = buildPhases([
    is('K-1', { milestoneId: 1, start: '2027-01-04', due: '2027-05-20' }),
    // B の課題は期日を越えて6月まで
    is('K-2', { milestoneId: 2, start: '2026-08-03', due: '2027-06-30' }),
    is('K-3', { milestoneId: 3, start: '2027-01-04', due: '2027-01-29' })
  ], ms, T)
  assert.deepEqual(ph.map(p => p.name), ['B', 'A', 'C'])
})
