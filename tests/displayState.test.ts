import { describe, expect, it } from 'vitest'
import type { AtlasCatalog, ConceptRecord, ElementRecord, SystemId } from '../src/lib/anatomyModels'
import {
  DIMMED_OPACITY,
  FOCUS_COLOR,
  SELECTED_COLOR,
  SURFACE_OPACITY,
  collectLoadPlan,
  createDefaultDisplayState,
  hiddenConceptIds,
  hideConcept,
  resolveElementStyle,
  restoreAllHiddenConcepts,
  restoreConceptHidden,
  type DisplayState,
} from '../src/lib/displayState'

function makeConcept(
  id: string,
  systemIds: SystemId[],
  depth: ConceptRecord['depth'] = 'unknown',
): ConceptRecord {
  return {
    id,
    englishName: id,
    aliases: [],
    side: 'left',
    regions: ['lower-limb'],
    systemIds,
    elementIds: [`el-${id}`],
    depth,
    classification: { system: '', region: '', depth: '', name: '' },
  }
}

function makeElement(id: string, systemIds: SystemId[], conceptIds: string[]): ElementRecord {
  return {
    id,
    url: `models/atlas/${id}.obj`,
    sourceFile: `${id}.obj`,
    conceptIds,
    systemIds,
    bytes: 1,
    vertexCount: 1,
    triangleCount: 1,
  }
}

const muscleSuperficial = makeConcept('FMA1', ['muscle'], 'superficial')
const muscleDeep = makeConcept('FMA2', ['muscle'], 'deep')
const muscleUnknown = makeConcept('FMA3', ['muscle'], 'unknown')
const bone = makeConcept('FMA4', ['skeleton'])
const nerve = makeConcept('FMA5', ['nerve'])

const concepts = {
  FMA1: muscleSuperficial,
  FMA2: muscleDeep,
  FMA3: muscleUnknown,
  FMA4: bone,
  FMA5: nerve,
}

const elementSuperficial = makeElement('el-1', ['muscle'], ['FMA1'])
const elementDeep = makeElement('el-2', ['muscle'], ['FMA2'])
const elementUnknown = makeElement('el-3', ['muscle'], ['FMA3'])
const elementBone = makeElement('el-4', ['skeleton'], ['FMA4'])
const elementNerve = makeElement('el-5', ['nerve'], ['FMA5'])
const elementShared = makeElement('el-6', ['muscle'], ['FMA1', 'FMA2'])

function state(patch: Partial<DisplayState> = {}): DisplayState {
  return { ...createDefaultDisplayState(), ...patch }
}

describe('resolveElementStyle', () => {
  it('既定では筋肉と骨格を表示し、神経は非表示', () => {
    const base = state()
    expect(resolveElementStyle(elementSuperficial, concepts, base).visible).toBe(true)
    expect(resolveElementStyle(elementSuperficial, concepts, base).opacity).toBe(1)
    expect(resolveElementStyle(elementBone, concepts, base).opacity).toBe(0.55)
    expect(resolveElementStyle(elementNerve, concepts, base).visible).toBe(false)
  })

  it('系統OFFは注目より優先され、OFFを黙って解除しない', () => {
    const base = state({ focusConceptIds: ['FMA1'] })
    base.systems.muscle.enabled = false
    const style = resolveElementStyle(elementSuperficial, concepts, base)
    expect(style.visible).toBe(false)
    expect(style.emphasis).toBe('hidden')
  })

  it('部位overrideの非表示は注目より優先される', () => {
    const base = state({ focusConceptIds: ['FMA1'], conceptOverrides: { FMA1: { hidden: true } } })
    expect(resolveElementStyle(elementSuperficial, concepts, base).visible).toBe(false)
  })

  it('共有ELEMENTのopacityは最小値を採用する', () => {
    const base = state({ conceptOverrides: { FMA1: { opacity: 0.6 }, FMA2: { opacity: 0.15 } } })
    const style = resolveElementStyle(elementShared, concepts, base)
    expect(style.opacity).toBeCloseTo(0.15)
    expect(style.transparent).toBe(true)
    expect(style.depthWrite).toBe(false)
  })

  it('注目ELEMENTは不透明かつ注目色になる', () => {
    const base = state({ focusConceptIds: ['FMA1'], dimOthers: true })
    const style = resolveElementStyle(elementSuperficial, concepts, base)
    expect(style.opacity).toBe(1)
    expect(style.color).toBe(FOCUS_COLOR)
    expect(style.emphasis).toBe('focus')
  })

  it('注目以外の筋肉は dimOthers で薄くなる', () => {
    const base = state({ focusConceptIds: ['FMA1'], dimOthers: true })
    const style = resolveElementStyle(elementDeep, concepts, base)
    expect(style.opacity).toBeCloseTo(DIMMED_OPACITY)
    expect(style.transparent).toBe(true)
  })

  it('focusOnly は注目以外を非表示にする', () => {
    const base = state({ focusConceptIds: ['FMA1'], focusOnly: true })
    expect(resolveElementStyle(elementDeep, concepts, base).visible).toBe(false)
    expect(resolveElementStyle(elementSuperficial, concepts, base).visible).toBe(true)
  })

  it('表層透過は確認済み表層だけを薄くし、未分類は薄くしない', () => {
    const base = state({ surfaceTransparency: true })
    expect(resolveElementStyle(elementSuperficial, concepts, base).opacity).toBeCloseTo(
      SURFACE_OPACITY,
    )
    expect(resolveElementStyle(elementDeep, concepts, base).opacity).toBe(1)
    expect(resolveElementStyle(elementUnknown, concepts, base).opacity).toBe(1)
    expect(resolveElementStyle(elementBone, concepts, base).opacity).toBe(0.55)
  })

  it('表層透過は骨格・神経に適用しない', () => {
    const base = state({ surfaceTransparency: true })
    base.systems.nerve.enabled = true
    expect(resolveElementStyle(elementBone, concepts, base).opacity).toBe(0.55)
    expect(resolveElementStyle(elementNerve, concepts, base).opacity).toBe(1)
  })

  it('選択は色だけを変え、opacity と非表示を変えない', () => {
    const base = state({ selectedElementId: 'el-1' })
    const style = resolveElementStyle(elementSuperficial, concepts, base)
    expect(style.color).toBe(SELECTED_COLOR)
    expect(style.opacity).toBe(1)
    expect(style.selected).toBe(true)
  })

  it('opacity=0 は非表示として扱う', () => {
    const base = state({ conceptOverrides: { FMA1: { opacity: 0 } } })
    expect(resolveElementStyle(elementSuperficial, concepts, base).visible).toBe(false)
  })

  it('opacity は 0〜1 に制限される', () => {
    const base = state({ conceptOverrides: { FMA1: { opacity: 5 } } })
    expect(resolveElementStyle(elementSuperficial, concepts, base).opacity).toBe(1)
  })
})

describe('明示的な非表示と復帰', () => {
  it('hide は冪等で、重複した履歴を作らない', () => {
    const first = hideConcept({}, 'FMA1')
    expect(first.FMA1.hidden).toBe(true)
    expect(hideConcept(first, 'FMA1')).toBe(first)
  })

  it('復帰は hidden だけを外し、opacity を保持する', () => {
    const withOpacity = { FMA1: { opacity: 0.3 } }
    const hidden = hideConcept(withOpacity, 'FMA1')
    expect(hidden.FMA1).toEqual({ opacity: 0.3, hidden: true })
    const restored = restoreConceptHidden(hidden, 'FMA1')
    expect(restored).toEqual({ FMA1: { opacity: 0.3 } })
  })

  it('空になった override だけを削除する', () => {
    const restored = restoreConceptHidden({ FMA1: { hidden: true } }, 'FMA1')
    expect(restored).toEqual({})
    expect('FMA1' in restored).toBe(false)
  })

  it('すべて再表示は hidden だけを解除し、他の指定を残す', () => {
    const overrides = {
      FMA1: { hidden: true },
      FMA2: { hidden: true, opacity: 0.5 },
      FMA3: { opacity: 0.15 },
    }
    expect(hiddenConceptIds(overrides)).toEqual(['FMA1', 'FMA2'])
    const restored = restoreAllHiddenConcepts(overrides)
    expect(restored).toEqual({ FMA2: { opacity: 0.5 }, FMA3: { opacity: 0.15 } })
  })

  it('非表示がなければ同じ参照を返す', () => {
    const overrides = { FMA3: { opacity: 0.15 } }
    expect(restoreAllHiddenConcepts(overrides)).toBe(overrides)
    expect(restoreConceptHidden(overrides, 'FMA3')).toBe(overrides)
  })
})

describe('collectLoadPlan', () => {
  const catalog = {
    elements: {
      'el-1': elementSuperficial,
      'el-2': elementDeep,
      'el-4': elementBone,
      'el-5': elementNerve,
    },
  } as unknown as AtlasCatalog

  it('注目対象を最優先し、無効な系統は読み込まない', () => {
    const plan = collectLoadPlan(catalog, state({ focusConceptIds: ['FMA2'] }))
    expect(plan[0]).toEqual({ elementId: 'el-2', priority: 0 })
    expect(plan.some((entry) => entry.elementId === 'el-5')).toBe(false)
    const muscleEntry = plan.find((entry) => entry.elementId === 'el-1')
    const skeletonEntry = plan.find((entry) => entry.elementId === 'el-4')
    expect(muscleEntry?.priority).toBe(1)
    expect(skeletonEntry?.priority).toBe(2)
  })

  it('系統OFFのELEMENTは計画から除く', () => {
    const base = state()
    base.systems.skeleton.enabled = false
    const plan = collectLoadPlan(catalog, base)
    expect(plan.some((entry) => entry.elementId === 'el-4')).toBe(false)
  })
})
