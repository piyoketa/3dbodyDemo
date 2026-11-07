import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import * as THREE from 'three'
import type { AtlasCatalog } from '../src/lib/anatomyModels'
import { parseSupplementalCatalog, mergeSupplementalCatalog } from '../src/lib/supplementalAnatomy'
import { createConnectionViewRequest, resolveConnectionRenderPlan } from '../src/lib/connectionRenderPlan'
import { parseConnectionMemoJson, cloneMemo } from '../src/lib/connectionMemos'
import { parsePreviewManifest } from '../src/lib/lightweightParts'
import { parseObjMesh, transformSourceToScene } from '../src/lib/previewDetail'
import { createConnectionLayer } from '../src/lib/createConnectionLayer'
import { memoContentFingerprint, upgradeUneditedBundledMemos } from '../src/lib/connectionMemoStorage'

const root = process.cwd()
const json = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))
const base = json('public/atlas/catalog.json') as AtlasCatalog
const raw = json('public/models/z-anatomy/catalog.json')
const extra = parseSupplementalCatalog(raw)
const catalog = mergeSupplementalCatalog(base, extra)
const manifest = parsePreviewManifest(json('public/models/preview-rsu/parts.json'))
const memo = (file: string) => parseConnectionMemoJson(readFileSync(path.join(root, 'public/memos', file), 'utf8')).memos[0]

describe('Z-Anatomyの実モデルと座標・材質', () => {
  it('必要5パーツは出典・ライセンス・ハッシュを持つ実OBJで、左右と座標を維持する', () => {
    expect(Object.keys(extra.concepts)).toHaveLength(5)
    expect(raw.source.commit).toBe('6c7f9016bd5899ac8edafd31b9900c151df42ed6')
    expect(raw.source.license).toBe('CC BY-SA 4.0')
    for (const part of raw.source.parts) {
      const file = readFileSync(path.join(root, 'public/models/z-anatomy', part.filename))
      expect(createHash('sha256').update(file).digest('hex')).toBe(part.sha256)
      const mesh = parseObjMesh(file.toString('utf8'))
      expect(mesh.vertexCount).toBeGreaterThan(100)
      expect(mesh.triangleCount).toBeGreaterThan(300)
      const box = extra.bounds[part.elementId]
      expect(box[2]).toBeGreaterThan(650)
      expect(box[5]).toBeLessThan(1300)
      const concept = extra.concepts[part.conceptId]
      if (concept.side === 'right') expect((box[0] + box[3]) / 2).toBeLessThan(0)
      if (concept.side === 'left') expect((box[0] + box[3]) / 2).toBeGreaterThan(0)
    }
    expect(raw.source.alignment.references).toHaveLength(10)
    for (const reference of raw.source.alignment.references) expect(reference.medianSurfaceDistanceMm).toBeLessThan(5)
  })

  it('追加カタログの統合は元カタログを変更せず、索引・件数と双方向参照が一致する', () => {
    expect(base.concepts.ZA_INTERNAL_OBLIQUE_R).toBeUndefined()
    expect(catalog.meta.counts.concepts).toBe(Object.keys(catalog.concepts).length)
    expect(catalog.meta.counts.elements).toBe(Object.keys(catalog.elements).length)
    expect(catalog.elementIndex).toHaveLength(base.elementIndex.length + 5)
    for (const c of Object.values(extra.concepts)) {
      for (const eid of c.elementIds) expect(catalog.elements[eid].conceptIds).toContain(c.id)
    }
    expect(() => mergeSupplementalCatalog(catalog, extra)).toThrow(/衝突/)
  })

  it('不正なURL・逆転bounds・偽のFMA名前空間は受け付けない', () => {
    const first = Object.keys(extra.elements)[0]
    const url = structuredClone(raw)
    url.elements[first].url = '../../outside.obj'
    expect(() => parseSupplementalCatalog(url)).toThrow()
    const bounds = structuredClone(raw)
    bounds.bounds[first][0] = bounds.bounds[first][3] + 1
    expect(() => parseSupplementalCatalog(bounds)).toThrow()
    const ids = structuredClone(raw)
    ids.concepts.FMA_FAKE = ids.concepts.ZA_INTERNAL_OBLIQUE_R
    expect(() => parseSupplementalCatalog(ids)).toThrow()
  })

  it('症状1の内腹斜筋と白線、症状2の靭帯・左筋膜がロード対象になり右筋膜は除外される', () => {
    const one = resolveConnectionRenderPlan(createConnectionViewRequest(memo('symptom-1.json')), catalog, manifest)
    expect(one.requiredElementIds).toEqual(expect.arrayContaining(['ZA_MESH_INTERNAL_OBLIQUE_R', 'ZA_MESH_LINEA_ALBA']))
    const two = resolveConnectionRenderPlan(createConnectionViewRequest(memo('symptom-2.json')), catalog, manifest)
    expect(two.requiredElementIds).toEqual(expect.arrayContaining([
      'ZA_MESH_SACROTUBEROUS_LIGAMENT_R', 'ZA_MESH_THORACOLUMBAR_FASCIA_POSTERIOR_L',
    ]))
    expect(two.requiredElementIds).not.toContain('ZA_MESH_THORACOLUMBAR_FASCIA_POSTERIOR_R')
    expect(one.warnings).toEqual([])
    expect(two.warnings).toEqual([])
  })

  it('薄い筋膜面は両面・淡色で表示し、筋は元の色を保ち、破棄できる', () => {
    const parent = new THREE.Group()
    const layer = createConnectionLayer(parent)
    const loaded = new Map(Object.values(extra.elements).map((element) => [element.id,
      transformSourceToScene(parseObjMesh(readFileSync(path.join(root, 'public', element.url), 'utf8'))),
    ]))
    const request = createConnectionViewRequest(memo('symptom-2.json'))
    const plan = resolveConnectionRenderPlan(request, catalog, manifest, new Set(loaded.keys()))
    layer.update({ plan, loaded, glb: null })
    const target = layer.getSurfaceTargets().find((entry) => entry.elementId === 'ZA_MESH_THORACOLUMBAR_FASCIA_POSTERIOR_L')!
    expect(target).toBeDefined()
    const material = target.mesh.material as THREE.MeshStandardMaterial
    expect(material.side).toBe(THREE.DoubleSide)
    expect(material.color.getHex()).toBe(0xd3c5ab)
    const normals = target.mesh.geometry.getAttribute('normal')
    expect(Array.from(normals.array).every(Number.isFinite)).toBe(true)
    expect(Array.from(normals.array).some((n) => Math.abs(n) > .5)).toBe(true)
    layer.dispose()
    expect(parent.children).toHaveLength(0)
  })
})

describe('未編集初期メモの安全な更新', () => {
  it('完全一致した旧初期メモだけを追加モデル入りへ更新し、配列順・IDを保つ', async () => {
    const legacy = memo('symptom-1.json')
    const incoming = { ...cloneMemo(legacy), overallNote: '追加モデル入りの更新' }
    const hash = await memoContentFingerprint(legacy)
    const result = await upgradeUneditedBundledMemos([legacy], [incoming], { [legacy.id]: ['older-seed', hash] })
    expect(result.updatedIds).toEqual([legacy.id])
    expect(result.memos[0].overallNote).toBe(incoming.overallNote)
    expect(legacy.overallNote).not.toBe(incoming.overallNote)
  })

  it('IDと日時が同じでも、本文や拡張フィールドを編集したメモは上書きしない', async () => {
    const legacy = memo('symptom-1.json')
    const hash = await memoContentFingerprint(legacy)
    const personal = { ...cloneMemo(legacy), personalNote: '自分で追記した内容' }
    const incoming = { ...cloneMemo(legacy), overallNote: '追加モデル入りの更新' }
    const result = await upgradeUneditedBundledMemos([personal], [incoming], { [legacy.id]: hash })
    expect(result.updatedIds).toEqual([])
    expect(result.memos[0]).toEqual(personal)
  })

  it('キー順序では内容判定が変わらず、空キャッシュへ初期メモを復活させない', async () => {
    const original = memo('symptom-1.json')
    const reordered = Object.fromEntries(Object.entries(original).reverse()) as typeof original
    expect(await memoContentFingerprint(reordered)).toBe(await memoContentFingerprint(original))
    expect((await upgradeUneditedBundledMemos([], [original])).memos).toEqual([])
  })
})
