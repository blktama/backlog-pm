import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applied, applyEdit, before, canParent, draftForm, editForm, fieldApplies, parseHours, withActuals, type ProjectMeta } from './edit.ts'
import { encodeForm, patchAllowed, postAllowed, versionPostAllowed } from '../../../shared/writes.ts'
import { DEMO_ISSUES } from '../demo/data.ts'

const meta: ProjectMeta = {
  projectId: 7,
  users: [{ id: 11, name: '佐藤 健' }, { id: 12, name: '田中 翔' }],
  statuses: [{ id: 1, name: '未対応' }, { id: 2, name: '処理中' }, { id: 3, name: '処理済み' }, { id: 4, name: '完了' }],
  types: [{ id: 5, name: 'タスク' }],
  predField: 99,
  actualStartField: 97,
  actualEndField: 98,
  idOf: k => ({ 'KAN-10': 1010, 'KAN-20': 1020 } as Record<string, number>)[k]
}
const kan12 = DEMO_ISSUES.find(i => i.key === 'KAN-12')!

test('変更をBacklogの項目にする', () => {
  assert.deepEqual(editForm({ key: 'KAN-12', assignee: '佐藤 健', status: '完了', estimatedHours: 8, actualHours: null }, meta),
    { assigneeId: '11', statusId: '4', estimatedHours: '8', actualHours: '' })
  assert.deepEqual(editForm({ key: 'KAN-12', assignee: null, milestoneId: null, parentKey: null }, meta), { assigneeId: '', 'milestoneId[]': [], parentIssueId: '' })
  assert.deepEqual(editForm({ key: 'KAN-12', milestoneId: 3, parentKey: 'KAN-20', predecessors: ['KAN-10', 'KAN-11'] }, meta),
    { 'milestoneId[]': ['3'], parentIssueId: '1020', customField_99: 'KAN-10,KAN-11' })
})

test('知らない担当者・状態・親、先行課題の属性なしは送らない', () => {
  assert.throws(() => editForm({ key: 'K-1', assignee: '知らない人' }, meta))
  assert.throws(() => editForm({ key: 'K-1', status: '保留' }, meta))
  assert.throws(() => editForm({ key: 'K-1', parentKey: 'KAN-99' }, meta))
  assert.throws(() => editForm({ key: 'K-1', predecessors: [] }, { ...meta, predField: null }))
})

test('重ねる・戻す値・反映済みの判定', () => {
  const e = { key: 'KAN-12', status: '完了' as const, predecessors: ['KAN-10'] }
  const n = applyEdit(kan12, e)
  assert.equal(n.status, '完了')
  assert.equal(n.summary, kan12.summary)
  assert.deepEqual(before(kan12, e), { key: 'KAN-12', status: kan12.status, predecessors: kan12.predecessors })
  assert.equal(applied(n, e), true)
  assert.equal(applied(kan12, e), false)
})

test('親にできるか（1階層まで）', () => {
  const kan10 = DEMO_ISSUES.find(i => i.key === 'KAN-10')!, kan14 = DEMO_ISSUES.find(i => i.key === 'KAN-14')!
  assert.equal(canParent(kan14, kan10, DEMO_ISSUES), true)
  // 子を持つ課題は子にできない、子の課題は親にできない、自分は不可
  assert.equal(canParent(kan10, kan14, DEMO_ISSUES), false)
  assert.equal(canParent(kan14, kan12, DEMO_ISSUES), false)
  assert.equal(canParent(kan14, kan14, DEMO_ISSUES), false)
})

test('工数の入力', () => {
  assert.equal(parseHours(''), null)
  assert.equal(parseHours(' 6.5 '), 6.5)
  assert.equal(parseHours('１２'), 12)
  assert.equal(parseHours('-1'), undefined)
  assert.equal(parseHours('abc'), undefined)
  assert.equal(parseHours('1.234'), undefined)
})

test('追加の項目（空は送らない）', () => {
  const f = draftForm({ summary: ' レビュー ', typeId: 5, priority: '中', assignee: '田中 翔', milestoneId: null, parentKey: 'KAN-10', start: '2026-12-07', due: null, estimatedHours: 8 }, meta)
  assert.deepEqual(f, { projectId: '7', summary: 'レビュー', issueTypeId: '5', priorityId: '3', assigneeId: '12', parentIssueId: '1010', startDate: '2026-12-07', estimatedHours: '8' })
  assert.equal(postAllowed('/api/v2/issues', f), true)
  // 詳細説明：入れたときだけ送る
  const g = draftForm({ summary: 'a', description: '1行目\n2行目', typeId: 5, priority: '中', assignee: null, milestoneId: null, parentKey: null, start: null, due: null, estimatedHours: null }, meta)
  assert.equal(g.description, '1行目\n2行目')
  assert.equal(postAllowed('/api/v2/issues', g), true)
  assert.equal('description' in draftForm({ summary: 'a', description: '  ', typeId: 5, priority: '中', assignee: null, milestoneId: null, parentKey: null, start: null, due: null, estimatedHours: null }, meta), false)
})

test('メインプロセスの検査：書き込める項目と形だけ通す', () => {
  const ok = editForm({ key: 'KAN-12', assignee: '佐藤 健', status: '完了', milestoneId: null, parentKey: 'KAN-10', predecessors: ['KAN-10'], start: '2026-12-01', estimatedHours: 1.5 }, meta)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', ok), true)
  // 編集画面で書く項目
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { summary: '書き換え', description: '1行目\n2行目', issueTypeId: '5', priorityId: '2', resolutionId: '', comment: 'メモ', 'categoryId[]': ['1', '2'], 'versionId[]': [] }), true)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { customField_9: 'a b', 'customField_10[]': ['3'], customField_11_otherValue: 'その他' }), true)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { summary: '' }), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { summary: '1行目\n2行目' }), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { issueTypeId: '' }), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { 'categoryId[]': ['a'] }), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { 'customField_10[]': 'x' }), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { customField_x: 'a' }), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { startDate: '12/01' }), false)
  assert.equal(postAllowed('/api/v2/issues', { projectId: '1', summary: 'a', issueTypeId: '2', priorityId: '3', comment: 'x' }), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', {}), false)
  assert.equal(patchAllowed('/api/v2/projects/1', { startDate: '' }), false)
  assert.equal(postAllowed('/api/v2/issues', { projectId: '1', summary: 'a', issueTypeId: '2' }), false)
  assert.equal(postAllowed('/api/v2/issues', { projectId: '1', summary: 'a', issueTypeId: '2', priorityId: '3', statusId: '4' }), false)
  assert.equal(encodeForm({ 'milestoneId[]': [], assigneeId: '1' }), 'milestoneId%5B%5D=&assigneeId=1')
  // 継承した名前（constructor など）は項目として通さない
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { constructor: 'a' } as unknown as Record<string, string>), false)
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', { toString: 'x' } as unknown as Record<string, string>), false)
  assert.equal(postAllowed('/api/v2/issues', { projectId: '1', summary: 'a', issueTypeId: '2', priorityId: '3', valueOf: 'x' } as unknown as Record<string, string>), false)
})

test('マイルストーンの追加として送ってよいもの', () => {
  const p = '/api/v2/projects/123/versions'
  assert.equal(versionPostAllowed(p, { name: '総合テスト完了', startDate: '2027-01-01', releaseDueDate: '2027-04-30', description: 'メモ' }), true)
  assert.equal(versionPostAllowed(p, { name: '名前だけ' }), true)
  assert.equal(versionPostAllowed(p, { startDate: '2027-01-01' }), false)
  assert.equal(versionPostAllowed(p, { name: '' }), false)
  assert.equal(versionPostAllowed(p, { name: 'a', releaseDueDate: '2027/04/30' }), false)
  assert.equal(versionPostAllowed(p, { name: 'a', archived: 'true' }), false)
  assert.equal(versionPostAllowed(p, { name: 'a', constructor: 'x' }), false)
  assert.equal(versionPostAllowed(p, { name: 'a', description: 'x'.repeat(10001) }), false)
  assert.equal(versionPostAllowed('/api/v2/projects/123/versions/1', { name: 'a' }), false)
  assert.equal(versionPostAllowed('/api/v2/projects/abc/versions', { name: 'a' }), false)
  assert.equal(postAllowed(p, { name: 'a' }), false)
})

test('状態を変えたら、空の実績日に今日を入れる（対応付けが無ければ入れない）', () => {
  const T = '2026-12-14', none = { actualStart: null, actualEnd: null }
  assert.deepEqual(withActuals({ key: 'A-1', status: '処理中' }, none, meta, T), { key: 'A-1', status: '処理中', actualStart: T })
  assert.deepEqual(withActuals({ key: 'A-1', status: '処理済み' }, none, meta, T), { key: 'A-1', status: '処理済み', actualEnd: T })
  assert.deepEqual(withActuals({ key: 'A-1', status: '完了' }, none, meta, T), { key: 'A-1', status: '完了', actualEnd: T })
  // 入っていれば変えない
  assert.deepEqual(withActuals({ key: 'A-1', status: '処理中' }, { actualStart: '2026-12-01', actualEnd: null }, meta, T), { key: 'A-1', status: '処理中' })
  // 同じ変更で実績日を変えていればそちら
  assert.deepEqual(withActuals({ key: 'A-1', status: '完了', actualEnd: '2026-12-10' }, none, meta, T), { key: 'A-1', status: '完了', actualEnd: '2026-12-10' })
  // 未対応・状態を変えない・属性が無い
  assert.deepEqual(withActuals({ key: 'A-1', status: '未対応' }, none, meta, T), { key: 'A-1', status: '未対応' })
  assert.deepEqual(withActuals({ key: 'A-1', due: T }, none, meta, T), { key: 'A-1', due: T })
  assert.deepEqual(withActuals({ key: 'A-1', status: '処理中' }, none, { actualStartField: null, actualEndField: 98 }, T), { key: 'A-1', status: '処理中' })
  // 書き込む項目
  assert.deepEqual(editForm({ key: 'A-1', status: '処理中', actualStart: T }, meta), { statusId: '2', customField_97: T })
})

test('リストの属性：重ねる・戻す値・反映済み・送る項目', () => {
  const m: ProjectMeta = { ...meta, fields: [{ id: 7, typeId: 5, name: '大区分', items: [{ id: 71, name: '受注管理' }, { id: 72, name: '在庫管理' }] }] }
  const i = { ...DEMO_ISSUES[0], attrs: { 7: '受注管理' }, cf: { 大区分: '受注管理' } }
  const e = { key: i.key, cf: { 7: { name: '大区分', value: '在庫管理' } } }
  const n = applyEdit(i, e)
  assert.equal(n.attrs?.[7], '在庫管理')
  assert.equal(n.cf?.大区分, '在庫管理')
  assert.deepEqual(before(i, e).cf, { 7: { name: '大区分', value: '受注管理' } })
  assert.ok(applied(n, e))
  assert.ok(!applied(i, e))
  assert.equal(editForm(e, m).customField_7, '72')
  // 空にする
  const c = applyEdit(i, { key: i.key, cf: { 7: { name: '大区分', value: null } } })
  assert.equal(c.attrs, undefined)
  assert.equal(editForm({ key: i.key, cf: { 7: { name: '大区分', value: null } } }, m).customField_7, '')
  // 選択肢にない値は送らない
  assert.throws(() => editForm({ key: i.key, cf: { 7: { name: '大区分', value: 'なにか' } } }, m))
})

test('属性を使う種別か', () => {
  const types = [{ id: 21, name: 'タスク' }, { id: 22, name: 'バグ' }]
  assert.ok(fieldApplies({}, { issueType: 'タスク' }, types))
  assert.ok(fieldApplies({ applicableIssueTypes: [22] }, { issueType: 'バグ' }, types))
  assert.ok(!fieldApplies({ applicableIssueTypes: [22] }, { issueType: 'タスク' }, types))
  // 種別が分からなければ送ってBacklogに任せる
  assert.ok(fieldApplies({ applicableIssueTypes: [22] }, { issueType: null }, types))
})
