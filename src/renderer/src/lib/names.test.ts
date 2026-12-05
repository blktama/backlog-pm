import { test } from 'node:test'
import assert from 'node:assert/strict'
import { likeMatch, shortKey } from './names.ts'

test('課題キーの短い表示', () => {
  assert.equal(shortKey('KAN-12'), 'KAN-12')
  assert.equal(shortKey('SAL-1234'), 'SAL-1234')
  assert.equal(shortKey('YAMAGATA_UNIV-123'), '…-123')
})

test('検索（% は何文字でも、ほかは途中に含む）', () => {
  assert.equal(likeMatch('山形大学病院 YAMAGATA_UNIV', '病院'), true)
  assert.equal(likeMatch('山形大学病院 YAMAGATA_UNIV', '%大学%'), true)
  assert.equal(likeMatch('山形大学病院 YAMAGATA_UNIV', '山形%病院'), true)
  assert.equal(likeMatch('山形大学病院 YAMAGATA_UNIV', '病院%山形'), false)
  assert.equal(likeMatch('山形大学病院 YAMAGATA_UNIV', 'ｙａｍａｇａｔａ'), true)
  assert.equal(likeMatch('千葉救急医療センター', '徳島'), false)
  assert.equal(likeMatch('何でも', '%'), true)
  assert.equal(likeMatch('a.b', 'a.b'), true)
  assert.equal(likeMatch('axb', 'a.b'), false)
})
