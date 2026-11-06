import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { AtlasCatalog } from '../src/lib/anatomyModels'
import { parsePreviewManifest, type PreviewManifest } from '../src/lib/lightweightParts'
import { parseConnectionMemoJson, type ConnectionMemo } from '../src/lib/connectionMemos'
import {
  createConnectionViewRequest,
  resolveConnectionRenderPlan,
  type ConnectionViewRequest,
} from '../src/lib/connectionRenderPlan'

const root = process.cwd()
const catalog = JSON.parse(
  readFileSync(path.join(root, 'public', 'atlas', 'catalog.json'), 'utf8'),
) as AtlasCatalog
const manifest = parsePreviewManifest(
  JSON.parse(readFileSync(path.join(root, 'public', 'models', 'preview-rsu', 'parts.json'), 'utf8')),
) as PreviewManifest

function memo(name: string): ConnectionMemo {
  return parseConnectionMemoJson(
    readFileSync(path.join(root, 'public', 'memos', name), 'utf8'),
  ).memos[0]
}

function requestFor(memoValue: ConnectionMemo): ConnectionViewRequest {
  return createConnectionViewRequest(memoValue)
}

function labelsFor(fma: string): number[] {
  return manifest.layers.muscles.parts.filter((part) => part.fma === fma).map((part) => part.label)
}

describe('関係性メモの描画計画', () => {
  it('僧帽筋上下部を含む上位交差性37概念を解決し、未ロード時はGLBをfallbackに残す', () => {
    const plan = resolveConnectionRenderPlan(requestFor(memo('upper-crossed-syndrome.json')), catalog, manifest)
    expect(plan.concepts).toHaveLength(37)
    expect(plan.requiredElementIds.length).toBeGreaterThan(0)
    expect(new Set(plan.requiredElementIds).size).toBe(plan.requiredElementIds.length)
    expect(plan.fallbackLabels.length).toBeGreaterThan(0)
    expect(plan.backgroundLabels.length).toBe(plan.allLabels.length - plan.fallbackLabels.length)
    expect(plan.replacedLabels).toEqual([])
    expect(plan.pendingElementIds).toEqual(plan.requiredElementIds)
    expect(plan.elements.every((element) => element.url.startsWith('models/atlas/'))).toBe(true)
    // 元データから公開カタログへの漏れを補い、上部は左右の下行部へ割り当てる。
    const group = memo('upper-crossed-syndrome.json').relationship!.groups.find(
      (entry) => entry.id === 'tight-upper-trapezius',
    )!
    expect(group.conceptIds).toEqual(['FMA33586', 'FMA33587'])
    expect(plan.requiredElementIds).toEqual(expect.arrayContaining(['FJ1521', 'FJ1521M', 'FJ1520', 'FJ1520M']))
  })

  it('全ELEMENTが揃った概念だけGLBを除外し、未完了の概念はfallbackを維持する', () => {
    const source = memo('upper-crossed-syndrome.json')
    const plan = resolveConnectionRenderPlan(
      requestFor(source),
      catalog,
      manifest,
      new Set(source.relatedConceptIds.flatMap((id) => catalog.concepts[id]?.elementIds ?? [])),
    )
    expect(plan.pendingElementIds).toEqual([])
    expect(plan.fallbackLabels).toEqual([])
    expect(plan.replacedLabels.length).toBeGreaterThan(0)
    expect(plan.backgroundLabels.length).toBe(plan.allLabels.length - plan.replacedLabels.length)
  })

  it('複数ELEMENTの概念は1つだけロードしてもGLB fallbackを残す', () => {
    const concept = catalog.concepts.FMA9756
    expect(concept.elementIds.length).toBeGreaterThan(1)
    const source: ConnectionMemo = {
      ...memo('symptom-1.json'),
      relatedConceptIds: ['FMA9756'],
      tightConceptIds: ['FMA9756'],
      weakConceptIds: [],
      flow: [],
      relationship: { kind: 'free', groups: [], relations: [] },
      painPoints: [],
    }
    const partial = resolveConnectionRenderPlan(
      requestFor(source),
      catalog,
      manifest,
      new Set([concept.elementIds[0]]),
    )
    expect(partial.fallbackLabels).toEqual(expect.arrayContaining(labelsFor('FMA9756')))
    expect(partial.replacedLabels).not.toEqual(expect.arrayContaining(labelsFor('FMA9756')))
    expect(partial.backgroundLabels).not.toContain(labelsFor('FMA9756')[0])

    const full = resolveConnectionRenderPlan(
      requestFor(source),
      catalog,
      manifest,
      new Set(concept.elementIds),
    )
    expect(full.fallbackLabels).toEqual([])
    expect(full.replacedLabels).toEqual(expect.arrayContaining(labelsFor('FMA9756')))
  })

  it('共有ELEMENTの硬い/弱い状態を両方保持する', () => {
    const element = catalog.elements.FJ1544M
    expect(element.conceptIds.length).toBeGreaterThan(1)
    const [a, b] = element.conceptIds
    const source: ConnectionMemo = {
      ...memo('symptom-1.json'),
      relatedConceptIds: [a, b],
      tightConceptIds: [a],
      weakConceptIds: [b],
      flow: [],
      relationship: { kind: 'free', groups: [], relations: [] },
      painPoints: [],
    }
    const plan = resolveConnectionRenderPlan(requestFor(source), catalog, manifest)
    const resolved = plan.elements.find((entry) => entry.elementId === 'FJ1544M')
    expect(resolved?.state).toBe('both')
    expect(resolved?.conceptIds.sort()).toEqual([a, b].sort())
  })

  it('未収録概念・未知FMAは警告にとどめ、描写対象へ追加しない', () => {
    const source: ConnectionMemo = {
      ...memo('symptom-1.json'),
      relatedConceptIds: ['FMA13399', 'FMA999999'],
      tightConceptIds: [],
      weakConceptIds: [],
      flow: [],
      relationship: { kind: 'free', groups: [], relations: [] },
      painPoints: [],
    }
    const plan = resolveConnectionRenderPlan(requestFor(source), catalog, manifest)
    const unknown = plan.concepts.find((concept) => concept.conceptId === 'FMA999999')
    expect(unknown?.resolved).toBe(false)
    expect(unknown?.elementIds).toEqual([])
    expect(plan.warnings.some((warning) => warning.includes('FMA999999'))).toBe(true)
    expect(plan.requiredElementIds).toEqual(catalog.concepts.FMA13399.elementIds)
    expect(plan.requiredElementIds).not.toContain('FJ1456')
  })

  it('痛み anchor null は星の対象を作らず、未解決 anchor は警告する', () => {
    const source = memo('symptom-1.json')
    const plan = resolveConnectionRenderPlan(requestFor(source), catalog, manifest)
    expect(plan.painPoints[0].anchor).toBeNull()

    source.painPoints[0].anchor = {
      elementId: 'FJ000000',
      localPosition: [1, 2, 3],
      localNormal: [0, 1, 0],
    }
    const broken = resolveConnectionRenderPlan(requestFor(source), catalog, manifest)
    expect(broken.painPoints[0].anchorResolved).toBe(false)
    expect(broken.warnings.some((warning) => warning.includes('FJ000000'))).toBe(true)
  })
})
