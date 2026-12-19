import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stepZoom } from './uiZoom.ts'

test('画面の倍率：段を1つずつ動き、端で止まる。段の間の値は近い段から動く', () => {
  assert.equal(stepZoom(1, 1), 1.1)
  assert.equal(stepZoom(1, -1), 0.9)
  assert.equal(stepZoom(1.5, 1), 1.5)
  // 保存値が壊れていても段に寄せる
  assert.equal(stepZoom(NaN, 0), 1)
  assert.equal(stepZoom(3, 0), 1.5)
  assert.equal(stepZoom(0.67, -1), 0.67)
  assert.equal(stepZoom(1.12, 1), 1.25)
})
