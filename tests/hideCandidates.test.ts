import { describe, expect, it } from 'vitest'
import type { AtlasCatalog, ConceptRecord, ConceptSide, ElementRecord } from '../src/lib/anatomyModels'
import {
  isSideAmbiguous,
  requiresConceptChoice,
  resolveConceptImpact,
  resolveElementShare,
  resolveMuscleConceptCandidates,
} from '../src/lib/hideCandidates'

function concept(id: string, side: ConceptSide, elementIds: string[]): ConceptRecord {
  return {
    id,
    englishName: `name-${id}`,
    japaneseName: `名前-${id}`,
    aliases: [],
    side,
    regions: ['thorax'],
    systemIds: ['muscle'],
    elementIds,
    depth: 'superficial',
    classification: { system: '', region: '', depth: '', name: '' },
  }
}

function bone(id: string, elementIds: string[]): ConceptRecord {
  return { ...concept(id, 'left', elementIds), systemIds: ['skeleton'], depth: 'unknown' }
}

function element(id: string, conceptIds: string[], systemIds: ElementRecord['systemIds']) {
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

function catalogOf(concepts: ConceptRecord[], elements: ElementRecord[]): AtlasCatalog {
  return {
    meta: {} as AtlasCatalog['meta'],
    regions: [],
    concepts: Object.fromEntries(concepts.map((entry) => [entry.id, entry])),
    elements: Object.fromEntries(elements.map((entry) => [entry.id, entry])),
    conceptIndex: concepts.map((entry) => entry.id),
    elementIndex: elements.map((entry) => entry.id),
    bounds: {},
  }
}

const left = concept('FMA1', 'left', ['FJ1'])
const right = concept('FMA2', 'right', ['FJ2'])
const bilateral = concept('FMA3', 'bilateral', ['FJ3'])
const unknown = concept('FMA4', 'unknown', ['FJ4'])
const rib = bone('FMA9', ['FJ1', 'FJ2'])

const catalog = catalogOf(
  [left, right, bilateral, unknown, rib],
  [
    element('FJ1', ['FMA1', 'FMA9'], ['muscle', 'skeleton']),
    element('FJ2', ['FMA2', 'FMA9'], ['muscle', 'skeleton']),
    element('FJ3', ['FMA3'], ['muscle']),
    element('FJ4', ['FMA4'], ['muscle']),
    element('FJ5', ['FMA9'], ['skeleton']),
  ],
)

describe('候補の解決', () => {
  it('筋肉概念だけをカタログ順で返す（先頭を主概念にしない）', () => {
    expect(resolveMuscleConceptCandidates(catalog, 'FJ1').map((entry) => entry.id)).toEqual([
      'FMA1',
    ])
    expect(resolveMuscleConceptCandidates(catalog, 'FJ5')).toEqual([])
    expect(resolveMuscleConceptCandidates(catalog, 'FJ999')).toEqual([])
  })

  it('左右不明・左右対の概念は分割も推測もしない', () => {
    expect(isSideAmbiguous(bilateral)).toBe(true)
    expect(isSideAmbiguous(unknown)).toBe(true)
    expect(isSideAmbiguous(left)).toBe(false)
  })

  it('左右別の1件だけ自動で隠してよい', () => {
    expect(requiresConceptChoice(resolveMuscleConceptCandidates(catalog, 'FJ1'))).toBe(false)
    expect(requiresConceptChoice(resolveMuscleConceptCandidates(catalog, 'FJ2'))).toBe(false)
  })

  it('bilateral / unknown は1件でも候補欄を経由させる', () => {
    expect(requiresConceptChoice(resolveMuscleConceptCandidates(catalog, 'FJ3'))).toBe(true)
    expect(requiresConceptChoice(resolveMuscleConceptCandidates(catalog, 'FJ4'))).toBe(true)
  })

  it('候補0件は候補欄を出さない', () => {
    expect(requiresConceptChoice([])).toBe(false)
  })
})

describe('共有形状の影響', () => {
  it('ELEMENT を共有する他概念を返す（骨も含む）', () => {
    expect(resolveElementShare(catalog, 'FJ1', ['FMA1'])).toEqual(['FMA9'])
    expect(resolveElementShare(catalog, 'FJ1')).toEqual(['FMA1', 'FMA9'])
    expect(resolveElementShare(catalog, 'FJ999')).toEqual([])
  })

  it('概念の全 ELEMENT と共有先を求める。反対側は追加しない', () => {
    const impact = resolveConceptImpact(catalog, 'FMA1')
    expect(impact.elementIds).toEqual(['FJ1'])
    expect(impact.sharedConceptIds).toEqual(['FMA9'])
    expect(impact.sharedConceptIds).not.toContain('FMA2')
  })

  it('実在しない概念は空の影響を返す', () => {
    expect(resolveConceptImpact(catalog, 'FMA404')).toEqual({
      elementIds: [],
      sharedConceptIds: [],
    })
  })
})
