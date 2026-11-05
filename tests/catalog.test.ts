import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import type { AtlasCatalog } from '../src/lib/anatomyModels'
import { EXPLANATION_PRESET } from '../src/data/explanationPresets'

const root = process.cwd()
const catalogPath = path.join(root, 'public', 'atlas', 'catalog.json')
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as AtlasCatalog

describe('生成済みカタログ', () => {
  it('概念・ELEMENT・索引が一致する', () => {
    const conceptIds = Object.keys(catalog.concepts)
    const elementIds = Object.keys(catalog.elements)
    expect(conceptIds.length).toBe(catalog.meta.counts.concepts)
    expect(elementIds.length).toBe(catalog.meta.counts.elements)
    expect(new Set(conceptIds).size).toBe(conceptIds.length)
    expect(new Set(elementIds).size).toBe(elementIds.length)
    expect([...catalog.conceptIndex].sort()).toEqual([...conceptIds].sort())
    expect([...catalog.elementIndex].sort()).toEqual([...elementIds].sort())
  })

  it('参照は双方向に整合し、公開モデルが実在する', () => {
    for (const concept of Object.values(catalog.concepts)) {
      expect(concept.elementIds.length, concept.id).toBeGreaterThan(0)
      for (const elementId of concept.elementIds) {
        const element = catalog.elements[elementId]
        expect(element, `${concept.id} → ${elementId}`).toBeDefined()
        expect(element.conceptIds, `${elementId} → ${concept.id}`).toContain(concept.id)
      }
    }
    for (const element of Object.values(catalog.elements)) {
      expect(element.conceptIds.length, element.id).toBeGreaterThan(0)
      expect(element.vertexCount).toBeGreaterThan(0)
      expect(element.triangleCount).toBeGreaterThan(0)
      expect(element.url).toBe(`models/atlas/${element.id}.obj`)
      const modelPath = path.join(root, 'public', ...element.url.split('/'))
      expect(existsSync(modelPath), modelPath).toBe(true)
      expect(statSync(modelPath).size, modelPath).toBe(element.bytes)
      const systemFromConcepts = new Set(
        element.conceptIds.flatMap((conceptId) => catalog.concepts[conceptId].systemIds),
      )
      expect([...element.systemIds].sort()).toEqual([...systemFromConcepts].sort())
    }
  })

  it('系統・領域・深さの分類が埋まっている', () => {
    const systems = new Set(['muscle', 'skeleton', 'nerve'])
    for (const concept of Object.values(catalog.concepts)) {
      expect(concept.systemIds.length, concept.id).toBeGreaterThan(0)
      for (const system of concept.systemIds) expect(systems.has(system)).toBe(true)
      expect(concept.regions.length, concept.id).toBeGreaterThan(0)
      if (concept.systemIds.includes('muscle')) {
        expect(['superficial', 'deep', 'mixed', 'unknown']).toContain(concept.depth)
      }
    }
  })

  it('全身の収録範囲が局所サンプルに留まっていない', () => {
    const counts = Object.fromEntries(catalog.meta.counts.systems.map((s) => [s.id, s]))
    expect(counts.muscle.elements).toBeGreaterThanOrEqual(300)
    expect(counts.skeleton.elements).toBeGreaterThanOrEqual(150)
    expect(counts.nerve.elements).toBeGreaterThan(0)
    const regions = new Set(Object.values(catalog.concepts).flatMap((concept) => concept.regions))
    expect(regions.size).toBeGreaterThanOrEqual(7)
  })

  it('説明プリセットのIDと名称がカタログと一致する', () => {
    for (const stage of EXPLANATION_PRESET.stages) {
      expect(stage.conceptIds.length).toBeGreaterThan(0)
      for (const ref of stage.conceptIds) {
        const concept = catalog.concepts[ref.id]
        expect(concept, ref.id).toBeDefined()
        expect(concept.englishName).toBe(ref.expectedEnglishName)
        expect(concept.elementIds.length).toBeGreaterThan(0)
      }
    }
  })

  it('親子概念が同じ ELEMENT を共有しても公開は1回だけ', () => {
    const seen = new Map<string, string[]>()
    for (const concept of Object.values(catalog.concepts)) {
      for (const elementId of concept.elementIds) {
        if (!seen.has(elementId)) seen.set(elementId, [])
        seen.get(elementId)?.push(concept.id)
      }
    }
    expect(seen.size).toBe(Object.keys(catalog.elements).length)
    const shared = [...seen.values()].filter((ids) => ids.length > 1)
    expect(shared.length).toBeGreaterThan(0)
    for (const ids of shared) {
      const elementId = Object.keys(catalog.elements).find((id) =>
        ids.every((conceptId) => catalog.concepts[conceptId].elementIds.includes(id)),
      )
      expect(elementId).toBeDefined()
    }
  })
})

describe('キュレーション入力', () => {
  it('表層／深層の未分類が残っていない', () => {
    const unknown = Object.values(catalog.concepts).filter(
      (concept) => concept.systemIds.includes('muscle') && concept.depth === 'unknown',
    )
    expect(unknown.map((concept) => concept.englishName)).toEqual([])
  })

  it('既知の収録欠落が文書化されている', () => {
    const gaps = JSON.parse(readFileSync(path.join(root, 'data', 'curation', 'known-gaps.json'), 'utf8'))
    expect(gaps.absentConcepts).toContain('latissimus dorsi')
    expect(gaps.notes.join(' ')).toContain('脊髄神経')
  })
})
