// 行の組み立て（ツリー・フィルタ・ソート）のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay } from './date.ts'
import { buildRows, collapsibleIds, comparator, effectiveFilters, matches, NO_FILTERS, type Filters, type Row } from './tree.ts'
import { DEMO_FIELDS, DEMO_ISSUES as ALL_ISSUES, DEMO_MILESTONES as ALL_MS, DEMO_TODAY } from '../demo/data.ts'
import { filterFields, filterValues, groupersOf, listFields } from './grouping.ts'

import { filterAttrs } from './backlog.ts'
import { likeMatch } from './names.ts'

// デモデータのうち、モックと見比べる基幹刷新（KAN）だけ
const DEMO_ISSUES = ALL_ISSUES.filter(i => i.projectKey === 'KAN')
const DEMO_MILESTONES = ALL_MS.filter(m => m.projectKey === 'KAN')

const today = toDay(DEMO_TODAY)
const opt = { flat: false, collapsed: new Set<string>(), today, me: '青木' }
const keys = (rows: Row[]) => rows.map(r => (r.kind === 'ms' ? `[${r.milestone?.name ?? 'なし'}]` : r.kind === 'proj' ? r.name : r.kind === 'grp' ? `${'> '.repeat(r.depth)}<${r.label} ${r.count}>` : (r.depth ? '  ' : '') + r.issue.key + (r.dim ? '(薄)' : '')))

// モックと同じ条件：4人・完了以外＋直近7日に完了・完了予定日の昇順
const MOCK: Filters = {
  assignees: ['佐藤 健', '田中 翔', '鈴木 美咲', '高橋 由衣'],
  statuses: ['未対応', '処理中', '処理済み'],
  doneThisWeek: true,
  sort: { key: 'due', asc: true }
}

test('モックの条件：過去に完了した要件定義は出ず、直近7日に完了したKAN-11は出る', () => {
  const r = keys(buildRows(DEMO_ISSUES, DEMO_MILESTONES, MOCK, { ...opt, collapsed: new Set(['KAN-30']) }))
  assert.deepEqual(r.slice(0, 6), ['[基本設計完了]', 'KAN-14', 'KAN-10', '  KAN-11', '  KAN-12', '  KAN-13'])
  assert.ok(!r.includes('[要件定義完了]'))
  assert.deepEqual(r.slice(6, 12), ['[詳細設計完了]', 'KAN-20', '  KAN-21', '  KAN-22', '  KAN-23', 'KAN-24'])
  // たたんだ親の子は出さない
  assert.deepEqual(r.slice(12, 15), ['[実装完了]', 'KAN-30', 'KAN-31'])
})

test('たたんだ親は子の件数を持つ', () => {
  const rows = buildRows(DEMO_ISSUES, DEMO_MILESTONES, MOCK, { ...opt, collapsed: new Set(['KAN-30']) })
  const p = rows.find(r => r.kind === 'issue' && r.issue.key === 'KAN-30')
  assert.ok(p && p.kind === 'issue' && p.collapsed && p.childCount === 4)
})

test('親の工数は子の合計', () => {
  const rows = buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, opt)
  const p = rows.find(r => r.kind === 'issue' && r.issue.key === 'KAN-20')
  assert.ok(p && p.kind === 'issue')
  assert.equal(p.est, 56)
  assert.equal(p.sum, true)
})

test('子だけが条件に合う親は薄く出す', () => {
  const f: Filters = { ...NO_FILTERS, assignees: ['鈴木 美咲'] }
  const r = keys(buildRows(DEMO_ISSUES, DEMO_MILESTONES, f, opt))
  assert.ok(r.includes('KAN-10(薄)'))
  assert.ok(r.includes('  KAN-13'))
  assert.ok(!r.includes('  KAN-11'))
})

test('マイルストーンの行をたたむと配下を出さない', () => {
  const r = keys(buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, collapsed: new Set(['ms:2']) }))
  const i = r.indexOf('[基本設計完了]')
  assert.equal(r[i + 1], '[詳細設計完了]')
})

test('フラット表示は親子を崩して全課題を並べ替える。日付なしは末尾', () => {
  const issues = [...DEMO_ISSUES, { ...DEMO_ISSUES[0], key: 'KAN-99', due: null, start: null, parentKey: null }]
  const r = buildRows(issues, DEMO_MILESTONES, { ...NO_FILTERS, sort: { key: 'due', asc: false } }, { ...opt, flat: true })
  assert.ok(r.every(x => x.kind === 'issue' && x.depth === 0))
  assert.equal(r[0].kind === 'issue' && r[0].issue.key, 'KAN-52') // 期限が最も遅い
  assert.equal(r[r.length - 1].kind === 'issue' && r[r.length - 1].kind === 'issue' && (r[r.length - 1] as { issue: { key: string } }).issue.key, 'KAN-99')
})

test('担当者の「未割当」「自分」', () => {
  const issues = [{ ...DEMO_ISSUES[2], key: 'KAN-90', assignee: null, parentKey: null }, { ...DEMO_ISSUES[2], key: 'KAN-91', assignee: '青木', parentKey: null }]
  const r1 = keys(buildRows(issues, DEMO_MILESTONES, { ...NO_FILTERS, assignees: ['未割当'] }, opt))
  assert.ok(r1.includes('KAN-90') && !r1.includes('KAN-91'))
  const r2 = keys(buildRows(issues, DEMO_MILESTONES, { ...NO_FILTERS, assignees: ['自分'] }, opt))
  assert.ok(r2.includes('KAN-91') && !r2.includes('KAN-90'))
})

test('マイルストーン未設定の課題は最後のグループ', () => {
  const issues = [...DEMO_ISSUES, { ...DEMO_ISSUES[0], key: 'KAN-98', milestoneId: null }]
  const rows = buildRows(issues, DEMO_MILESTONES, NO_FILTERS, opt)
  const last = rows.filter(r => r.kind === 'ms').pop()
  assert.ok(last && last.kind === 'ms' && last.milestone === null)
})

test('マイルストーン・種別・キーワードで絞る（どれもAND、マイルストーンなし＝0）', () => {
  const keys = (f: Filters) => buildRows(DEMO_ISSUES, DEMO_MILESTONES, { ...NO_FILTERS, ...f }, { ...opt, flat: true }).flatMap(r => (r.kind === 'issue' ? [r.issue.key] : []))
  const ms = DEMO_MILESTONES.find(m => m.projectKey === 'KAN' && m.name === '基本設計完了')!
  const inMs = keys({ ...NO_FILTERS, milestones: [ms.id] })
  assert.ok(inMs.length > 0 && inMs.every(k => DEMO_ISSUES.find(i => i.key === k)!.milestoneId === ms.id))
  assert.ok(keys({ ...NO_FILTERS, milestones: [0] }).every(k => DEMO_ISSUES.find(i => i.key === k)!.milestoneId === null))
  assert.deepEqual(keys({ ...NO_FILTERS, keyword: 'api設計' }).sort(), DEMO_ISSUES.filter(i => /API設計/i.test(i.summary)).map(i => i.key).sort())
  assert.deepEqual(keys({ ...NO_FILTERS, keyword: 'kan-14' }), ['KAN-14'])
  assert.ok(keys({ ...NO_FILTERS, types: ['要望'] }).every(k => DEMO_ISSUES.find(i => i.key === k)!.issueType === '要望'))
})

test('ほかのプロジェクトで足した状態は効かせない（条件自体は残す）', () => {
  const names = ['未対応', '処理中', '処理済み', '完了']
  const f: Filters = { ...NO_FILTERS, statuses: ['処理中', 'レビュー待ち'] }
  assert.deepEqual(effectiveFilters(f, names).statuses, ['処理中'])
  assert.deepEqual(effectiveFilters(f, [...names, 'レビュー待ち']), f)
  // 効く状態がひとつもなければ状態では絞らない
  assert.equal(effectiveFilters({ ...NO_FILTERS, statuses: ['レビュー待ち'] }, names).statuses, null)
  assert.deepEqual(f.statuses, ['処理中', 'レビュー待ち'])
})

test('状態で並べ替える：プロジェクトの状態の順、知らない状態は後ろ', () => {
  const order = ['未対応', 'レビュー待ち', '処理中', '完了']
  const is = ['完了', '謎', '処理中', 'レビュー待ち', '未対応'].map((st, n) => ({ ...DEMO_ISSUES[n], status: st }))
  assert.deepEqual([...is].sort(comparator({ key: 'status', asc: true }, order)).map(i => i.status), ['未対応', 'レビュー待ち', '処理中', '完了', '謎'])
  assert.deepEqual([...is].sort(comparator({ key: 'status', asc: false }, order)).map(i => i.status)[0], '謎')
})

test('入力もれ：どれかに当たる課題だけ', () => {
  const base = { ...NO_FILTERS }
  const all = ALL_ISSUES.filter(i => matches(i, { ...base, missing: ['plan'] }, toDay(DEMO_TODAY), '青木'))
  assert.ok(all.every(i => !i.start && !i.due))
  const ae = ALL_ISSUES.filter(i => matches(i, { ...base, missing: ['actualEnd'] }, toDay(DEMO_TODAY), '青木'))
  assert.ok(ae.length > 0 && ae.every(i => !i.actualEnd))
  const both = ALL_ISSUES.filter(i => matches(i, { ...base, missing: ['plan', 'actualEnd'] }, toDay(DEMO_TODAY), '青木'))
  assert.equal(both.length, ALL_ISSUES.filter(i => (!i.start && !i.due) || !i.actualEnd).length)
})

// まとめ方：大区分（f:7）→中区分（f:8）。子は親のまとめに入る（KAN-21 は共通基盤／認証だが親 KAN-20 の受注検索に出る）
test('まとめ方：大区分→中区分の見出し、選択肢の順、未設定は最後', () => {
  const g = groupersOf(['f:7', 'f:8'], listFields(DEMO_FIELDS.KAN), DEMO_MILESTONES, DEMO_ISSUES)
  assert.equal(g.length, 2)
  const r = keys(buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, group: g }))
  assert.deepEqual(r.slice(0, 7), ['<受注管理 9>', '> <受注登録 5>', 'KAN-10', '  KAN-11', '  KAN-12', '  KAN-13', 'KAN-40'])
  assert.deepEqual(r.slice(7, 12), ['> <受注検索 4>', 'KAN-20', '  KAN-21', '  KAN-22', '  KAN-23'])
  assert.equal(r[12], '<在庫管理 6>')
  assert.ok(r.indexOf('<共通基盤 6>') > r.indexOf('<在庫管理 6>'))
  // 中区分がみな未設定なら「（中区分 未設定）」の見出しは挟まない（その区分を使っていないだけ）
  assert.deepEqual(r.slice(-4), ['<（大区分 未設定） 3>', 'KAN-24', 'KAN-41', 'KAN-25'])
})

// 3段：大区分→中区分→小区分（画面）。小区分は親の値で分かれ、同じ画面はフェーズ（マイルストーン）をまたいで同じ見出しに入る
test('まとめ方：3段（大区分→中区分→小区分）。4段目は使わない', () => {
  const fs = listFields(DEMO_FIELDS.KAN)
  const g = groupersOf(['f:7', 'f:8', 'f:9', 'cat'], fs, DEMO_MILESTONES, DEMO_ISSUES)
  assert.deepEqual(g.map(x => x.key), ['f:7', 'f:8', 'f:9'])
  const r = keys(buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, group: g }))
  assert.deepEqual(r.slice(0, 8), ['<受注管理 9>', '> <受注登録 5>', '> > <受注入力画面 5>', 'KAN-10', '  KAN-11', '  KAN-12', '  KAN-13', 'KAN-40'])
  assert.deepEqual(r.slice(8, 10), ['> <受注検索 4>', '> > <受注検索画面 4>'])
})

test('まとめ方：たたんだ見出しの中は出さない。マイルストーン→大区分も作れる。消えた属性は無視', () => {
  const fs = listFields(DEMO_FIELDS.KAN)
  const g = groupersOf(['f:7', 'f:8'], fs, DEMO_MILESTONES, DEMO_ISSUES)
  const r = keys(buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, group: g, collapsed: new Set(['g:f:7=受注管理']) }))
  assert.deepEqual(r.slice(0, 2), ['<受注管理 9>', '<在庫管理 6>'])
  const m = keys(buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, group: groupersOf(['ms', 'f:7'], fs, DEMO_MILESTONES, DEMO_ISSUES) }))
  assert.deepEqual(m.slice(0, 2), ['[要件定義完了]', '> <共通基盤 2>'])
  assert.equal(groupersOf(['f:99', 'f:7'], fs, DEMO_MILESTONES, DEMO_ISSUES).map(x => x.key).join(), 'f:7')
})

test('区分の条件：選んだ値（未設定は空）のどれかに当たる課題だけ。属性ごとはAND', () => {
  const t = toDay(DEMO_TODAY)
  const v = DEMO_ISSUES.find(i => i.attrs?.[7])!.attrs![7]
  const hit = DEMO_ISSUES.filter(i => matches(i, { ...NO_FILTERS, attrs: { 7: [v] } }, t, '青木'))
  assert.ok(hit.length > 0 && hit.every(i => i.attrs?.[7] === v))
  const none = DEMO_ISSUES.filter(i => matches(i, { ...NO_FILTERS, attrs: { 7: [''] } }, t, '青木'))
  assert.ok(none.every(i => !i.attrs?.[7]))
  assert.equal(DEMO_ISSUES.filter(i => matches(i, { ...NO_FILTERS, attrs: { 7: [v, ''] } }, t, '青木')).length, hit.length + none.length)
  // 空の選択は条件なし
  assert.equal(DEMO_ISSUES.filter(i => matches(i, { ...NO_FILTERS, attrs: { 7: [] } }, t, '青木')).length, DEMO_ISSUES.length)
})

test('全部閉じる：開け閉めできる行（見出しと子を持つ課題）を集める', () => {
  const g = groupersOf(['f:7', 'f:8'], listFields(DEMO_FIELDS.KAN), DEMO_MILESTONES, DEMO_ISSUES)
  const rows = buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, group: g })
  const ids = collapsibleIds(rows)
  assert.ok(ids.includes('KAN-10') && !ids.includes('KAN-11'))
  const closed = buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, group: g, collapsed: new Set(ids) })
  assert.ok(closed.every(r => r.kind === 'grp' && r.depth === 0))
})

test('マイルストーン行は閉じていても配下課題と件数を持つ', () => {
  const m1 = DEMO_MILESTONES[0]
  const openRows = buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, opt)
  const closedRows = buildRows(DEMO_ISSUES, DEMO_MILESTONES, NO_FILTERS, { ...opt, collapsed: new Set([`ms:${m1.id}`]) })
  const msOpen = openRows.find(r => r.kind === 'ms' && r.milestone?.id === m1.id)
  const msClosed = closedRows.find(r => r.kind === 'ms' && r.milestone?.id === m1.id)
  assert.ok(msOpen && msOpen.kind === 'ms' && msClosed && msClosed.kind === 'ms')
  assert.ok(msClosed.count > 0)
  assert.equal(msClosed.count, msOpen.count)
  assert.equal(msClosed.issues.length, msClosed.count)
})

test('文字列の属性を担当者・状態・リストの属性と組み合わせる（#466）', () => {
  const defs = [{ id: 46, typeId: 1, name: 'リーダー／窓口' }, { id: 47, typeId: 2, name: '詳細' }, ...DEMO_FIELDS.KAN]
  const issues = [
    ['　廣田  ', '鈴木 一郎', '処理中', '受注管理'],
    ['廣田', '田中 翔', '処理中', '受注管理'],
    ['廣田／佐藤', '鈴木 一郎', '処理中', '受注管理'],
    ['廣田 一郎', '鈴木 一郎', '処理中', '受注管理'],
    ['廣田', '鈴木 一郎', '完了', '受注管理'],
    ['廣田', '鈴木 一郎', '処理中', '在庫管理'],
    ['　 ', '鈴木 一郎', '処理中', '受注管理'],
    [null, '鈴木 一郎', '処理中', '受注管理'],
    ['廣田/佐藤', '鈴木 一郎', '処理中', '受注管理']
  ].map(([value, assignee, status, area], n) => ({
    ...DEMO_ISSUES[0], key: `KAN-${n + 1}`, assignee, status: status!,
    attrs: filterAttrs({ customFields: [{ id: 46, value }, { id: 7, value: { name: area } }] })
  }))
  const fields = filterFields(defs)
  const leader = fields.find(f => f.id === 46)
  assert.equal(leader?.name, 'リーダー／窓口')
  assert.equal(fields.some(f => f.id === 47), false)
  const values = filterValues(leader, 46, issues, [])
  assert.deepEqual(new Set(values), new Set(['廣田', '廣田／佐藤', '廣田/佐藤', '廣田 一郎']))
  assert.deepEqual(values.filter(v => likeMatch(v, '廣田/佐藤')).sort(), ['廣田/佐藤', '廣田／佐藤'])
  const hits = (selected: string[]) => issues.filter(issue => matches(issue, {
    ...NO_FILTERS, assignees: ['鈴木 一郎'], statuses: ['処理中'], attrs: { 7: ['受注管理'], 46: selected }
  }, today, opt.me)).map(i => i.key)
  assert.deepEqual(hits(['廣田']), ['KAN-1'])
  assert.deepEqual(hits(['廣田', '廣田／佐藤']), ['KAN-1', 'KAN-3'])
  assert.deepEqual(hits(['']), ['KAN-7', 'KAN-8'])
  assert.deepEqual(hits(['廣田', '']), ['KAN-1', 'KAN-7', 'KAN-8'])
  assert.ok(filterValues(leader, 46, issues, ['以前の値']).includes('以前の値'))
})
