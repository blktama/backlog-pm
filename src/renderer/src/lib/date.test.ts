// 日付・営業日計算のテスト（npm test）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toDay, toIso, isOff, bizDiff, addBiz, mondayOf, isoWeek, nextBizOrSame, fmtMD, addMonths, isValidDay } from './date.ts'

test('日付の相互変換', () => {
  assert.equal(toIso(toDay('2026-12-05')), '2026-12-05')
  assert.equal(fmtMD(toDay('2027-01-04')), '1/04')
})

test('不正な日付はNaN・範囲外は無効', () => {
  assert.ok(Number.isNaN(toDay('2026-1-5')))
  assert.ok(Number.isNaN(toDay('12345-01-01')))
  assert.equal(toIso(toDay('0002-12-05')), '0002-12-05') // 1900年代に化けない
  assert.equal(isValidDay(toDay('0002-12-05')), false)
  assert.equal(isValidDay(toDay('2026-12-05')), true)
  assert.ok(Number.isNaN(bizDiff(NaN, 1)))
})

test('土日と祝日は休み', () => {
  assert.equal(isOff(toDay('2026-12-05')), true) // 土
  assert.equal(isOff(toDay('2026-12-07')), false) // 月
  assert.equal(isOff(toDay('2027-01-11')), true) // 成人の日
  assert.equal(isOff(toDay('2026-11-23')), true) // 勤労感謝の日
})

test('営業日差', () => {
  // 金→月は1営業日
  assert.equal(bizDiff(toDay('2026-12-04'), toDay('2026-12-07')), 1)
  // 12/15(火)→12/17(木)は2営業日
  assert.equal(bizDiff(toDay('2026-12-15'), toDay('2026-12-17')), 2)
  assert.equal(bizDiff(toDay('2026-12-17'), toDay('2026-12-15')), -2)
  // 祝日（1/11）をまたぐ：1/8(金)→1/12(火)は1営業日
  assert.equal(bizDiff(toDay('2027-01-08'), toDay('2027-01-12')), 1)
  // 端が休日：金→土は0（期限が金曜、実績終了が土曜なら遅れなし）、土→月は1
  assert.equal(bizDiff(toDay('2026-12-04'), toDay('2026-12-05')), 0)
  assert.equal(bizDiff(toDay('2026-12-05'), toDay('2026-12-07')), 1)
})

test('営業日を足す', () => {
  assert.equal(toIso(addBiz(toDay('2026-12-04'), 1)), '2026-12-07')
  assert.equal(toIso(addBiz(toDay('2026-12-14'), 3)), '2026-12-17')
  assert.equal(toIso(addBiz(toDay('2027-01-08'), 1)), '2027-01-12')
  assert.equal(toIso(addBiz(toDay('2026-12-07'), -1)), '2026-12-04')
  assert.equal(toIso(nextBizOrSame(toDay('2026-12-05'))), '2026-12-07')
})

test('週は月曜始まり・ISO週番号', () => {
  assert.equal(toIso(mondayOf(toDay('2026-12-05'))), '2026-11-30')
  assert.equal(toIso(mondayOf(toDay('2026-12-06'))), '2026-11-30') // 日曜は前の月曜の週
  assert.equal(isoWeek(toDay('2026-12-07')), 50)
  assert.equal(isoWeek(toDay('2027-01-04')), 1)
  assert.equal(isoWeek(toDay('2026-12-28')), 53)
})

test('月の加算', () => {
  assert.equal(toIso(addMonths(toDay('2026-12-15'), 1)), '2027-01-01')
  assert.equal(toIso(addMonths(toDay('2026-12-15'), -2)), '2026-10-01')
})
