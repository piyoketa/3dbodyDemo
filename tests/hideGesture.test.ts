import { describe, expect, it } from 'vitest'
import { HIDE_CLICK_DRAG_THRESHOLD_PX, isHideGesture, isWithinClickThreshold } from '../src/lib/hideGesture'

function event(patch: Partial<Parameters<typeof isHideGesture>[0]> = {}) {
  return {
    pointerType: 'mouse',
    button: 0,
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...patch,
  }
}

describe('Shift＋クリックの判定', () => {
  it('マウス左ボタン + Shift だけを許可する', () => {
    expect(isHideGesture(event())).toBe(true)
  })

  it('Shift なし・右中ボタンは対象外', () => {
    expect(isHideGesture(event({ shiftKey: false }))).toBe(false)
    expect(isHideGesture(event({ button: 1 }))).toBe(false)
    expect(isHideGesture(event({ button: 2 }))).toBe(false)
  })

  it('Ctrl / Meta / Alt との複合は対象外', () => {
    expect(isHideGesture(event({ ctrlKey: true }))).toBe(false)
    expect(isHideGesture(event({ metaKey: true }))).toBe(false)
    expect(isHideGesture(event({ altKey: true }))).toBe(false)
  })

  it('タッチとペンは対象外', () => {
    expect(isHideGesture(event({ pointerType: 'touch' }))).toBe(false)
    expect(isHideGesture(event({ pointerType: 'pen' }))).toBe(false)
  })
})

describe('クリック距離の判定', () => {
  it('5px 以内はクリック扱い', () => {
    expect(isWithinClickThreshold({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(true)
    expect(isWithinClickThreshold({ x: 10, y: 10 }, { x: 13, y: 14 })).toBe(true)
  })

  it('5px を超えた移動はクリック扱いにしない', () => {
    expect(isWithinClickThreshold({ x: 10, y: 10 }, { x: 16, y: 10 })).toBe(false)
    expect(HIDE_CLICK_DRAG_THRESHOLD_PX).toBe(5)
  })
})
