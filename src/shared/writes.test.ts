import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeForm, patchAllowed, postAllowed, versionDeleteAllowed, versionPatchAllowed, versionPostAllowed } from './writes.ts'

const ISSUE = '/api/v2/issues/PRJ-12'

test('課題の更新：許可した項目と正しい形の値だけ通す', () => {
  assert.equal(patchAllowed(ISSUE, { startDate: '2026-12-01', dueDate: '' }), true)
  assert.equal(patchAllowed(ISSUE, { statusId: '3', comment: '完了にしました', 'milestoneId[]': ['10'] }), true)
  assert.equal(patchAllowed(ISSUE, { 'milestoneId[]': ['1', '2'] }), true)
  assert.equal(patchAllowed(ISSUE, { assigneeId: '', estimatedHours: '1.5', actualHours: '' }), true)
  assert.equal(patchAllowed(ISSUE, { summary: '件名', 'categoryId[]': [], 'versionId[]': ['1', '2'] }), true)
  assert.equal(patchAllowed('/api/v2/issues/A_B2-1', { dueDate: '2026-01-31' }), true)
})

test('課題の更新：許可外のパス・空・知らない項目・不正な値は通さない', () => {
  assert.equal(patchAllowed('/api/v2/issues/12', { dueDate: '' }), false)
  assert.equal(patchAllowed('/api/v2/issues/prj-12', { dueDate: '' }), false)
  assert.equal(patchAllowed('/api/v2/projects/1', { dueDate: '' }), false)
  assert.equal(patchAllowed(`${ISSUE}/comments`, { dueDate: '' }), false)
  assert.equal(patchAllowed(ISSUE, {}), false)
  assert.equal(patchAllowed(ISSUE, { notifiedUserId: '1' }), false)
  assert.equal(patchAllowed(ISSUE, { projectId: '1' }), false)
  assert.equal(patchAllowed(ISSUE, { startDate: '2026/12/01' }), false)
  assert.equal(patchAllowed(ISSUE, { dueDate: ['2026-12-01'] }), false)
  assert.equal(patchAllowed(ISSUE, { statusId: '' }), false)
  assert.equal(patchAllowed(ISSUE, { statusId: 'abc' }), false)
  assert.equal(patchAllowed(ISSUE, { estimatedHours: '1.234' }), false)
  assert.equal(patchAllowed(ISSUE, { summary: '' }), false)
  assert.equal(patchAllowed(ISSUE, { summary: '   ' }), false)
  assert.equal(patchAllowed(ISSUE, { summary: '1行目\n2行目' }), false)
  assert.equal(patchAllowed(ISSUE, { summary: 'あ'.repeat(256) }), false)
  assert.equal(patchAllowed(ISSUE, { 'milestoneId[]': Array.from({ length: 21 }, (_, i) => String(i + 1)) }), false)
  assert.equal(patchAllowed(ISSUE, { 'milestoneId[]': '1' }), false)
  assert.equal(patchAllowed(ISSUE, { 'categoryId[]': ['x'] }), false)
  assert.equal(patchAllowed(ISSUE, null), false)
  assert.equal(patchAllowed(ISSUE, ['dueDate']), false)
  assert.equal(patchAllowed(ISSUE, 'dueDate='), false)
})

test('課題の更新：継承した項目・プロトタイプを差し替えたオブジェクトは通さない', () => {
  assert.equal(patchAllowed(ISSUE, JSON.parse('{"__proto__": {"statusId": "1"}}')), false)
  assert.equal(patchAllowed(ISSUE, { constructor: '1' }), false)
  assert.equal(patchAllowed(ISSUE, { toString: '1' }), false)
  assert.equal(patchAllowed(ISSUE, { hasOwnProperty: '1' }), false)
  assert.equal(patchAllowed(ISSUE, Object.create({ dueDate: '' })), false)
  const noProto = Object.assign(Object.create(null), { dueDate: '' })
  assert.equal(patchAllowed(ISSUE, noProto), false)
  class F { dueDate = '' }
  assert.equal(patchAllowed(ISSUE, new F()), false)
})

test('課題の更新：カスタム属性は決まった名前と形だけ通す', () => {
  assert.equal(patchAllowed(ISSUE, { customField_123: '2026-12-01' }), true)
  assert.equal(patchAllowed(ISSUE, { 'customField_123[]': ['1', '2'] }), true)
  assert.equal(patchAllowed(ISSUE, { 'customField_123[]': [] }), true)
  assert.equal(patchAllowed(ISSUE, { customField_123_otherValue: 'その他' }), true)
  assert.equal(patchAllowed(ISSUE, { customField_: 'x' }), false)
  assert.equal(patchAllowed(ISSUE, { customField_abc: 'x' }), false)
  assert.equal(patchAllowed(ISSUE, { customField_1: ['x'] }), false)
  assert.equal(patchAllowed(ISSUE, { 'customField_1[]': ['a'] }), false)
  assert.equal(patchAllowed(ISSUE, { 'customField_1[]': '1' }), false)
  assert.equal(patchAllowed(ISSUE, { customField_1_otherValue: 'x'.repeat(1001) }), false)
  assert.equal(patchAllowed(ISSUE, { customField_1: 'x'.repeat(100001) }), false)
})

const NEW = { projectId: '1', summary: '新しい課題', issueTypeId: '2', priorityId: '3' }

test('課題の追加：必須の項目があり、許可した項目だけなら通す', () => {
  assert.equal(postAllowed('/api/v2/issues', NEW), true)
  assert.equal(postAllowed('/api/v2/issues', { ...NEW, startDate: '2026-12-01', parentIssueId: '99', customField_5: 'a', description: '説明' }), true)
})

test('課題の追加：必須の欠落・不正な値・更新だけの項目・許可外のパスは通さない', () => {
  for (const k of Object.keys(NEW)) {
    const f: Record<string, string> = { ...NEW }
    delete f[k]
    assert.equal(postAllowed('/api/v2/issues', f), false, `${k} が無い`)
  }
  assert.equal(postAllowed('/api/v2/issues', { ...NEW, projectId: '' }), false)
  assert.equal(postAllowed('/api/v2/issues', { ...NEW, projectId: 'PRJ' }), false)
  assert.equal(postAllowed('/api/v2/issues', { ...NEW, summary: '' }), false)
  assert.equal(postAllowed('/api/v2/issues', { ...NEW, statusId: '1' }), false)
  assert.equal(postAllowed('/api/v2/issues', { ...NEW, comment: 'x' }), false)
  assert.equal(postAllowed('/api/v2/issues', { ...NEW, notifiedUserId: '1' }), false)
  assert.equal(postAllowed('/api/v2/issues/PRJ-1', NEW), false)
  assert.equal(postAllowed('/api/v2/issues?x=1', NEW), false)
  assert.equal(postAllowed('/api/v2/issues', Object.create(NEW)), false)
  assert.equal(postAllowed('/api/v2/issues', JSON.parse('{"__proto__": {"projectId": "1", "summary": "x", "issueTypeId": "2", "priorityId": "3"}}')), false)
})

test('マイルストーンの追加：名前が必須で、決まった項目だけ通す', () => {
  const p = '/api/v2/projects/10/versions'
  assert.equal(versionPostAllowed(p, { name: 'v1.0' }), true)
  assert.equal(versionPostAllowed(p, { name: 'v1.0', startDate: '2026-12-01', releaseDueDate: '', description: 'メモ' }), true)
  assert.equal(versionPostAllowed(p, {}), false)
  assert.equal(versionPostAllowed(p, { startDate: '2026-12-01' }), false)
  assert.equal(versionPostAllowed(p, { name: '' }), false)
  assert.equal(versionPostAllowed(p, { name: 'v1', archived: 'true' }), false)
  assert.equal(versionPostAllowed(p, { name: 'v1', customField_1: 'x' }), false)
  assert.equal(versionPostAllowed(p, { name: 'v1', releaseDueDate: '12/01' }), false)
  assert.equal(versionPostAllowed('/api/v2/projects/PRJ/versions', { name: 'v1' }), false)
  assert.equal(versionPostAllowed('/api/v2/projects/10/versions/1', { name: 'v1' }), false)
  assert.equal(versionPostAllowed(p, JSON.parse('{"__proto__": {"name": "v1"}}')), false)
})

test('送る形：配列は同じ名前で並べ、空の配列は名前だけ送り、文字はエスケープする', () => {
  assert.equal(encodeForm({ dueDate: '2026-12-01' }), 'dueDate=2026-12-01')
  assert.equal(encodeForm({ 'versionId[]': ['1', '2'] }), 'versionId%5B%5D=1&versionId%5B%5D=2')
  assert.equal(encodeForm({ 'categoryId[]': [] }), 'categoryId%5B%5D=')
  assert.equal(encodeForm({ assigneeId: '' }), 'assigneeId=')
  assert.equal(encodeForm({ summary: 'a&b=c 日本' }), `summary=${new URLSearchParams({ summary: 'a&b=c 日本' }).toString().slice(8)}`)
  assert.deepEqual(new URLSearchParams(encodeForm({ summary: 'a&b=c', comment: '改行\nあり' })).get('summary'), 'a&b=c')
})

const VER = '/api/v2/projects/12/versions/34'
test('マイルストーンの更新：名前があり、許可した項目だけなら通す', () => {
  assert.equal(versionPatchAllowed(VER, { name: '結合テスト' }), true)
  assert.equal(versionPatchAllowed(VER, { name: '結合', startDate: '', releaseDueDate: '2027-01-20', description: '説明' }), true)
  assert.equal(versionPatchAllowed(VER, { name: '結合', archived: 'true' }), true)
})
test('マイルストーンの更新：名前なし・不正な値・許可外の項目やパスは通さない', () => {
  assert.equal(versionPatchAllowed(VER, { releaseDueDate: '2027-01-20' }), false)
  assert.equal(versionPatchAllowed(VER, { name: '' }), false)
  assert.equal(versionPatchAllowed(VER, { name: 'a\nb' }), false)
  assert.equal(versionPatchAllowed(VER, { name: 'a', archived: 'yes' }), false)
  assert.equal(versionPatchAllowed(VER, { name: 'a', releaseDueDate: '2027/01/20' }), false)
  assert.equal(versionPatchAllowed(VER, { name: 'a', projectId: '1' }), false)
  assert.equal(versionPatchAllowed('/api/v2/projects/12/versions', { name: 'a' }), false)
  assert.equal(versionPatchAllowed('/api/v2/issues/A-1', { name: 'a' }), false)
  assert.equal(versionPatchAllowed(VER, JSON.parse('{"name":"a","__proto__":{"x":"1"}}')), false)
})
test('マイルストーンの削除：1つのマイルストーンのパスで、送る項目がないときだけ通す', () => {
  assert.equal(versionDeleteAllowed(VER, undefined), true)
  assert.equal(versionDeleteAllowed(VER, {}), true)
  assert.equal(versionDeleteAllowed(VER, { name: 'a' }), false)
  assert.equal(versionDeleteAllowed('/api/v2/projects/12/versions', undefined), false)
  assert.equal(versionDeleteAllowed('/api/v2/issues/A-1', undefined), false)
  assert.equal(versionDeleteAllowed('/api/v2/projects/12/versions/34/x', undefined), false)
})
