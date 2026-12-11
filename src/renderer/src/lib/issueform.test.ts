// 編集画面の値とBacklogの項目の変換のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedForm, checkFields, customDraftForm, fieldsOf, missingRequired } from './issueform.ts'
import { patchAllowed, postAllowed } from '../../../shared/writes.ts'
import type { BCustomField, BIssue } from './backlog.ts'

const defs: BCustomField[] = [
  { id: 1, typeId: 4, name: '実績開始日' },
  { id: 2, typeId: 5, name: '発生環境', required: true, applicableIssueTypes: [20], items: [{ id: 51, name: '本番' }, { id: 52, name: '検証' }] },
  { id: 3, typeId: 6, name: '影響範囲', items: [{ id: 61, name: '受注' }, { id: 62, name: '在庫' }] },
  { id: 4, typeId: 3, name: '見積点' },
  { id: 5, typeId: 8, name: '顧客確認', allowInput: true, items: [{ id: 81, name: '要' }, { id: 82, name: '不要' }] }
]
const raw: BIssue = {
  id: 1012, issueKey: 'KAN-12', summary: '詳細画面設計', description: '説明', status: { id: 2, name: '処理中' }, resolution: null,
  assignee: { id: 12, name: '田中 翔' }, issueType: { id: 10, name: 'タスク' }, priority: { id: 3, name: '中' }, category: [{ id: 7, name: '画面' }],
  milestone: [{ id: 100 }], versions: [], parentIssueId: null, startDate: '2026-12-01T00:00:00Z', dueDate: '2026-12-09T00:00:00Z', estimatedHours: 16, actualHours: 6.5,
  customFields: [{ id: 1, value: '2026-12-03T00:00:00Z' }, { id: 3, value: [{ id: 61, name: '受注' }] }, { id: 5, value: { id: 82, name: '不要' }, otherValue: null }]
}

test('取得した課題を編集画面の値にする', () => {
  const v = fieldsOf(raw, defs)
  assert.equal(v.startDate, '2026-12-01')
  assert.deepEqual(v.categoryIds, [7])
  assert.equal(v.custom[1], '2026-12-03')
  assert.equal(v.custom[2], '')
  assert.deepEqual(v.custom[3], ['61'])
  assert.equal(v.custom[5], '82')
  assert.equal(v.other[5], '')
  assert.equal(v.estimatedHours, '16')
})

test('変えた項目だけを送る', () => {
  const b = fieldsOf(raw, defs)
  assert.deepEqual(changedForm(b, { ...b }, defs), {})
  const a = { ...b, summary: ' 詳細画面設計（受注） ', parentIssueId: 1010, categoryIds: [], estimatedHours: '16.0', custom: { ...b.custom, 3: ['62', '61'], 4: '5' } }
  const f = changedForm(b, a, defs, 'メモ')
  assert.deepEqual(f, { summary: '詳細画面設計（受注）', parentIssueId: '1010', 'categoryId[]': [], 'customField_3[]': ['62', '61'], customField_4: '5', comment: 'メモ' })
  assert.equal(patchAllowed('/api/v2/issues/KAN-12', f), true)
  // 複数選ぶものは並びが変わっただけなら送らない
  assert.deepEqual(changedForm({ ...b, custom: { ...b.custom, 3: ['61', '62'] } }, { ...b, custom: { ...b.custom, 3: ['62', '61'] } }, defs), {})
  // 消すときは空で送る
  assert.deepEqual(changedForm(b, { ...b, milestoneId: null, assigneeId: null, startDate: '', custom: { ...b.custom, 1: '' } }, defs),
    { 'milestoneId[]': [], assigneeId: '', startDate: '', customField_1: '' })
})

test('必須・数の検査（その種別で使う属性だけ）', () => {
  const b = fieldsOf(raw, defs)
  assert.equal(checkFields(b, defs), null)
  assert.equal(missingRequired(defs, b.custom, 20), '「発生環境」を入れてください')
  assert.equal(checkFields({ ...b, issueTypeId: 20, custom: { ...b.custom, 2: '51' } }, defs), null)
  assert.equal(checkFields({ ...b, summary: ' ' }, defs), '件名を入れてください')
  assert.equal(checkFields({ ...b, actualHours: 'x' }, defs), '実績時間は数で入れてください（例：8、2.5）')
  assert.equal(checkFields({ ...b, custom: { ...b.custom, 4: '三' } }, defs), '「見積点」は数で入れてください')
})

test('追加のときのカスタム属性（入れたものだけ、その種別で使うものだけ）', () => {
  const f = customDraftForm(defs, { 2: '51', 3: [], 4: ' 3 ' }, { 5: ' 先方次第 ' }, 20)
  assert.deepEqual(f, { customField_2: '51', customField_4: '3', customField_5_otherValue: '先方次第' })
  assert.deepEqual(customDraftForm(defs, { 2: '51' }, {}, 10), {})
  assert.equal(postAllowed('/api/v2/issues', { projectId: '1', summary: 'a', issueTypeId: '20', priorityId: '3', ...f }), true)
})

test('見かけだけの違いは変えたことにしない（件名の空白・詳細の改行・数値の 5 と 5.0）。2つ目からのマイルストーンは残す', () => {
  const r = { ...raw, summary: 'x ', description: 'a\r\nb', customFields: [...raw.customFields!, { id: 4, value: 5 }], milestone: [{ id: 1 }, { id: 2 }] } as BIssue
  const b = fieldsOf(r, defs)
  const same = { ...b, summary: 'x', description: 'a\nb', custom: { ...b.custom, 4: '5.0' } }
  assert.deepEqual(changedForm(b, same, defs), {})
  assert.deepEqual(changedForm(b, { ...b, milestoneId: 3 }, defs), { 'milestoneId[]': ['3', '2'] })
})
