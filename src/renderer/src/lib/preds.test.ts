import { test } from 'node:test'
import assert from 'node:assert/strict'
import { predCandidates, successorsOf } from './preds.ts'

// A → B → C（B は A の後続、C は B の後続）、D は無関係
const I = [
  { key: 'P-1', predecessors: [] },
  { key: 'P-2', predecessors: ['P-1'] },
  { key: 'P-3', predecessors: ['P-2'] },
  { key: 'P-4', predecessors: [] }
]

test('後続はたどった先まで', () => {
  assert.deepEqual([...successorsOf('P-1', I)].sort(), ['P-2', 'P-3'])
  assert.deepEqual([...successorsOf('P-3', I)], [])
})

test('候補から自分と後続（循環になるもの）を除く', () => {
  assert.deepEqual(predCandidates('P-1', I).map(i => i.key), ['P-4'])
  assert.deepEqual(predCandidates('P-3', I).map(i => i.key), ['P-1', 'P-2', 'P-4'])
})
