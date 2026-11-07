import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { AtlasCatalog } from '../src/lib/anatomyModels'
import { parseConnectionMemoJson } from '../src/lib/connectionMemos'
import { createConnectionViewRequest, resolveConnectionRenderPlan } from '../src/lib/connectionRenderPlan'
import { parsePreviewManifest } from '../src/lib/lightweightParts'
import { compareBounds, measureMeshBounds, parseObjMesh, transformSourceToScene } from '../src/lib/previewDetail'
import { connectionConceptName } from '../src/data/connectionMemoDefaults'
import { parseSupplementalCatalog, mergeSupplementalCatalog } from '../src/lib/supplementalAnatomy'

const root = process.cwd()
const baseCatalog = JSON.parse(readFileSync(path.join(root, 'public/atlas/catalog.json'), 'utf8')) as AtlasCatalog
const additional = parseSupplementalCatalog(JSON.parse(readFileSync(path.join(root, 'public/models/z-anatomy/catalog.json'), 'utf8')))
const catalog = mergeSupplementalCatalog(baseCatalog, additional)
const manifest = parsePreviewManifest(JSON.parse(readFileSync(path.join(root, 'public/models/preview-rsu/parts.json'), 'utf8')))
const load = (name: string) => parseConnectionMemoJson(readFileSync(path.join(root, 'public/memos', name), 'utf8')).memos[0]

describe('資料とユーザー確認に基づくメモの筋肉割当', () => {
  it('左前鋸筋を基準に上背部と腹部で交差し、足底では反対の脚へ渡らない', () => {
    const memo = load('symptom-1.json')
    const stage = (id: string) => memo.flow.find((entry) => entry.id === id)!
    expect(stage('splenius-capitis').conceptIds).toEqual(['FMA22728'])
    expect(stage('rhomboids').conceptIds).toEqual(['FMA13382', 'FMA13384'])
    expect(stage('serratus-anterior').conceptIds).toEqual(['FMA13399'])
    expect(stage('external-oblique').conceptIds).toEqual(['FMA13337'])
    expect(stage('internal-oblique').label).toContain('右内腹斜筋')
    expect(stage('internal-oblique').conceptIds).toEqual(['ZA_INTERNAL_OBLIQUE_R'])
    expect(stage('linea-alba').conceptIds).toEqual(['ZA_LINEA_ALBA'])
    for (const id of ['tensor-fasciae-latae', 'iliotibial-tract', 'tibialis-anterior', 'fibularis-longus']) {
      expect(stage(id).conceptIds.length).toBeGreaterThan(0)
      for (const fma of stage(id).conceptIds) expect(catalog.concepts[fma].side).toBe('right')
    }
    expect(memo.painPoints[0].anchor).toBeNull()
  })

  it('症状2はユーザー確認済みの右脚と左背部を結び、大腿二頭筋の両頭を別モデルへ解決する', () => {
    const memo = load('symptom-2.json')
    const biceps = memo.flow.find((stage) => stage.id === 'biceps-femoris')!
    expect(biceps.conceptIds).toEqual(['FMA45888', 'FMA45891'])
    expect(biceps.conceptIds.map((id) => catalog.concepts[id].elementIds)).toEqual([['FJ1395'], ['FJ1444']])
    expect(memo.tightConceptIds).toEqual(expect.arrayContaining(biceps.conceptIds))
    for (const stage of memo.flow.filter((entry) => ['tibialis-anterior', 'fibularis-longus', 'biceps-femoris'].includes(entry.id))) {
      for (const id of stage.conceptIds) expect(catalog.concepts[id].side).toBe('right')
    }
    const erectors = memo.flow.find((stage) => stage.id === 'erector-spinae')!
    expect(erectors.conceptIds).toHaveLength(7)
    for (const id of erectors.conceptIds) {
      expect(catalog.concepts[id].side).toBe('left')
      expect(catalog.concepts[id].englishName).not.toMatch(/semispinalis|rhomboid/)
    }
  })

  it('僧帽筋上下部は公式英語名と一致する別ELEMENTを持ち、日本語元データの誤記を表示名に使わない', () => {
    const cases = [
      ['FMA33586', 'descending part of right trapezius', 'FJ1521', '上部'],
      ['FMA33587', 'descending part of left trapezius', 'FJ1521M', '上部'],
      ['FMA33581', 'ascending part of right trapezius', 'FJ1520', '下部'],
      ['FMA33583', 'ascending part of left trapezius', 'FJ1520M', '下部'],
    ]
    for (const [id, englishName, elementId, japanesePart] of cases) {
      expect(catalog.concepts[id].englishName).toBe(englishName)
      expect(catalog.concepts[id].elementIds).toEqual([elementId])
      expect(connectionConceptName(id, catalog.concepts[id])).toContain(japanesePart)
    }
  })

  it('全割当が標準・追加カタログと実モデルへ解決され、空の段階が残らない', () => {
    for (const name of ['symptom-1.json', 'symptom-2.json', 'upper-crossed-syndrome.json']) {
      const memo = load(name)
      const plan = resolveConnectionRenderPlan(createConnectionViewRequest(memo), catalog, manifest)
      expect(plan.warnings, name).toEqual([])
      for (const id of memo.relatedConceptIds) {
        const concept = catalog.concepts[id]
        expect(concept, id).toBeDefined()
        for (const elementId of concept.elementIds) {
          expect(existsSync(path.join(root, 'public', catalog.elements[elementId].url))).toBe(true)
        }
      }
      const empty = [...memo.flow, ...(memo.relationship?.groups ?? [])].filter((entry) => entry.conceptIds.length === 0)
      expect(empty).toEqual([])
      expect(JSON.stringify(memo)).not.toContain('???')
    }
  })

  it('追加公開した左右の僧帽筋と腸脛靭帯はGLBと同じ位置・大きさへ変換できる', () => {
    for (const id of ['FMA33581', 'FMA33583', 'FMA33586', 'FMA33587', 'FMA58776', 'FMA58777']) {
      const concept = catalog.concepts[id]
      const part = manifest.layers.muscles.parts.find((entry) => entry.fma === id)!
      expect(part, id).toBeDefined()
      const geometry = parseObjMesh(readFileSync(path.join(root, 'public', catalog.elements[concept.elementIds[0]].url), 'utf8'))
      const bounds = measureMeshBounds(transformSourceToScene(geometry))!
      expect(compareBounds(bounds, part).maxBoundDiffMm, id).toBeLessThanOrEqual(5)
    }
  })
})
