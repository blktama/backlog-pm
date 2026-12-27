// Backlog API の値の変換のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autoMap, mergeIssues, parseKeys, resolveMap, sinceDate, toIssue, toMilestones, ymd, type BCustomField, type BIssue } from './backlog.ts'

const FIELDS: BCustomField[] = [
  { id: 11, typeId: 4, name: '実績開始日' },
  { id: 12, typeId: 4, name: ' 実績終了日 ' },
  { id: 13, typeId: 1, name: '先行課題' },
  { id: 14, typeId: 1, name: '実績開始日' } // 同じ名前でも型が違うものは選ばない
]

const RAW: BIssue = {
  id: 102,
  issueKey: 'KAN-12',
  summary: '詳細画面設計',
  issueType: { name: 'タスク' },
  priority: { id: 2, name: '高' },
  status: { id: 2, name: '対応中', color: '#4488c5' },
  assignee: { id: 5, name: '田中 翔' },
  category: [{ name: '画面' }],
  milestone: [{ id: 3 }, { id: 4 }],
  startDate: '2026-12-02T00:00:00Z',
  dueDate: '2026-12-08T00:00:00Z',
  estimatedHours: 16,
  actualHours: 6.5,
  parentIssueId: 100,
  customFields: [{ id: 11, value: '2026-12-03' }, { id: 12, value: null }, { id: 13, value: 'kan-10、KAN-11, KAN-12 xx' }]
}

test('カスタム属性の対応付け', () => {
  assert.deepEqual(autoMap(FIELDS), { actualStart: 11, actualEnd: 12, predecessors: 13 })
  assert.deepEqual(autoMap([]), { actualStart: null, actualEnd: null, predecessors: null })
  // 保存なし→自動。「なし」を選んだ→なし。消えた属性→自動に戻す
  assert.deepEqual(resolveMap(undefined, FIELDS), { actualStart: 11, actualEnd: 12, predecessors: 13 })
  assert.deepEqual(resolveMap({ predecessors: null }, FIELDS), { actualStart: 11, actualEnd: 12, predecessors: null })
  assert.deepEqual(resolveMap({ actualStart: 99, actualEnd: 13 }, FIELDS), { actualStart: 11, actualEnd: 12, predecessors: 13 })
})

test('日付・課題キーの読み取り', () => {
  assert.equal(ymd('2026-12-01T00:00:00Z'), '2026-12-01')
  assert.equal(ymd('2026-12-01'), '2026-12-01')
  assert.equal(ymd(''), null)
  assert.equal(ymd(null), null)
  assert.deepEqual(parseKeys('KAN-10, KAN-10 / sal-3'), ['KAN-10', 'SAL-3'])
  assert.deepEqual(parseKeys(42), [])
})

test('課題の変換', () => {
  const is = toIssue(RAW, 'KAN', new Map([[100, 'KAN-10']]), autoMap(FIELDS))
  assert.equal(is.status, '処理中') // 標準の状態は名前を変えていても画面の名前
  assert.equal(is.statusColor, undefined)
  assert.equal(is.parentKey, 'KAN-10')
  assert.equal(is.milestoneId, 3) // 複数あれば先頭
  assert.deepEqual([is.start, is.due, is.actualStart, is.actualEnd], ['2026-12-02', '2026-12-08', '2026-12-03', null])
  assert.deepEqual(is.predecessors, ['KAN-10', 'KAN-11']) // 自分自身は除く
  assert.equal(is.priority, '高')
  assert.deepEqual(is.categories, ['画面'])
  // 追加した状態はその名前と色。親が見つからなければ親なし
  const custom = toIssue({ ...RAW, status: { id: 9, name: 'レビュー待ち', color: '#a1af2f' } }, 'KAN', new Map(), autoMap([]))
  assert.equal(custom.status, 'レビュー待ち')
  assert.equal(custom.statusColor, '#a1af2f')
  assert.equal(custom.parentKey, null)
  assert.deepEqual([custom.actualStart, custom.predecessors], [null, []])
})

test('マイルストーン・更新・差分', () => {
  const ms = toMilestones([
    { id: 1, projectId: 1, name: 'A', startDate: null, releaseDueDate: '2026-12-11T00:00:00Z', archived: false },
    { id: 2, projectId: 1, name: 'B', startDate: null, releaseDueDate: null, archived: false },
    { id: 3, projectId: 1, name: 'C', startDate: null, releaseDueDate: null, archived: true }
  ], 'KAN')
  assert.deepEqual(ms.map(m => [m.name, m.due]), [['A', '2026-12-11'], ['B', null]])
  const a = toIssue(RAW, 'KAN', new Map(), autoMap([]))
  const merged = mergeIssues([a, { ...a, key: 'KAN-1' }], [{ ...a, summary: '新' }, { ...a, key: 'KAN-99' }])
  assert.deepEqual(merged.map(i => `${i.key}:${i.summary}`), ['KAN-12:新', 'KAN-1:詳細画面設計', 'KAN-99:詳細画面設計'])
  assert.equal(sinceDate(Date.UTC(2026, 11, 5, 3)), '2026-12-04')
})

test('詳細（description）は持ち、空なら持たない', () => {
  const of = (description?: string | null) => toIssue({ ...RAW, description }, 'KAN', new Map(), autoMap([])).description
  assert.equal(of('## 目的\r\n- https://example.com/'), '## 目的\r\n- https://example.com/')
  assert.equal(of(''), undefined)
  assert.equal(of(null), undefined)
  assert.equal(of(undefined), undefined)
})
