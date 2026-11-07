import { describe, expect, it } from 'vitest'
import {
  BOTH_TINT_COLOR,
  CONNECTIVE_BASE_COLOR,
  MUSCLE_BASE_COLOR,
  TIGHT_TINT_COLOR,
  WEAK_TINT_COLOR,
  cloneConnectionAppearance,
  linearToSrgbHex,
  resolveConnectionSurfaceColor,
  resolveConnectionTint,
  srgbHexToLinear,
} from '../src/lib/connectionAppearance'
import type { ConceptState } from '../src/lib/connectionMemoState'

const both = { showTightTint: true, showWeakTint: true }
const tightOnly = { showTightTint: true, showWeakTint: false }
const weakOnly = { showTightTint: false, showWeakTint: true }
const none = { showTightTint: false, showWeakTint: false }
const states: ConceptState[] = ['none', 'tight', 'weak', 'both']

describe('関係性メモの状態色', () => {
  it('初期値は硬い・弱いの両方が ON で、省略時も ON になる', () => {
    expect(cloneConnectionAppearance()).toEqual({ showTightTint: true, showWeakTint: true })
    expect(cloneConnectionAppearance(null)).toEqual({ showTightTint: true, showWeakTint: true })
    expect(cloneConnectionAppearance({ showWeakTint: false })).toEqual({
      showTightTint: true,
      showWeakTint: false,
    })
  })

  it('none とスイッチ OFF は元の色のままにする', () => {
    for (const appearance of [both, tightOnly, weakOnly, none]) {
      expect(
        linearToSrgbHex(resolveConnectionSurfaceColor('none', appearance, MUSCLE_BASE_COLOR)),
      ).toBe(MUSCLE_BASE_COLOR)
      expect(
        linearToSrgbHex(resolveConnectionSurfaceColor('none', appearance, CONNECTIVE_BASE_COLOR)),
      ).toBe(CONNECTIVE_BASE_COLOR)
    }
    expect(resolveConnectionSurfaceColor('tight', none, MUSCLE_BASE_COLOR)).toEqual(
      srgbHexToLinear(MUSCLE_BASE_COLOR),
    )
    expect(resolveConnectionSurfaceColor('weak', tightOnly, MUSCLE_BASE_COLOR)).toEqual(
      srgbHexToLinear(MUSCLE_BASE_COLOR),
    )
  })

  it('硬いは赤寄り、弱いは青紫寄り、both+両ON は淡い赤紫になる', () => {
    expect(resolveConnectionTint('tight', both)?.color).toBe(TIGHT_TINT_COLOR)
    expect(resolveConnectionTint('weak', both)?.color).toBe(WEAK_TINT_COLOR)
    expect(resolveConnectionTint('both', both)?.color).toBe(BOTH_TINT_COLOR)
    const tight = resolveConnectionSurfaceColor('tight', both, MUSCLE_BASE_COLOR)
    const weak = resolveConnectionSurfaceColor('weak', both, MUSCLE_BASE_COLOR)
    const mixed = resolveConnectionSurfaceColor('both', both, MUSCLE_BASE_COLOR)
    expect(tight.r).toBeGreaterThan(weak.r)
    expect(weak.b).toBeGreaterThan(tight.b)
    expect(mixed.r).toBeGreaterThan(mixed.b)
    expect(mixed.b).toBeGreaterThan(tight.b)
  })

  it('both はスイッチに応じて片方へ落とし、両OFF は元の色へ戻す', () => {
    expect(resolveConnectionTint('both', tightOnly)?.color).toBe(TIGHT_TINT_COLOR)
    expect(resolveConnectionTint('both', weakOnly)?.color).toBe(WEAK_TINT_COLOR)
    expect(resolveConnectionTint('both', none)).toBeNull()
  })

  it('ON/OFF を繰り返しても色が累積しない', () => {
    for (const state of states) {
      const base = resolveConnectionSurfaceColor(state, both, MUSCLE_BASE_COLOR)
      const once = linearToSrgbHex(base)
      let current = base
      for (let index = 0; index < 8; index += 1) {
        resolveConnectionSurfaceColor(state, none, MUSCLE_BASE_COLOR)
        current = resolveConnectionSurfaceColor(state, both, MUSCLE_BASE_COLOR)
      }
      expect(linearToSrgbHex(current)).toBe(once)
    }
  })

  it('結合組織の色は筋肉の色と混ざらず、淡いアイボリーを保つ', () => {
    const connective = resolveConnectionSurfaceColor('tight', both, CONNECTIVE_BASE_COLOR)
    const muscle = resolveConnectionSurfaceColor('tight', both, MUSCLE_BASE_COLOR)
    expect(connective.r).toBeGreaterThan(muscle.r)
    expect(connective.g).toBeGreaterThan(muscle.g)
    expect(linearToSrgbHex(connective)).not.toBe(TIGHT_TINT_COLOR)
  })
})
