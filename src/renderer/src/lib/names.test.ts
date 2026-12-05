import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shortKey } from './names.ts'

test('課題キーの短い表示', () => {
  assert.equal(shortKey('KAN-12'), 'KAN-12')
  assert.equal(shortKey('SAL-1234'), 'SAL-1234')
  assert.equal(shortKey('YAMAGATA_UNIV-123'), '…-123')
})
