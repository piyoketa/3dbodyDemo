import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import type { AtlasCatalog } from '../src/lib/anatomyModels'
import { parsePreviewManifest, type PreviewManifest } from '../src/lib/lightweightParts'
import { parseConnectionMemoJson, type ConnectionMemo } from '../src/lib/connectionMemos'
import { createConnectionViewRequest } from '../src/lib/connectionRenderPlan'
import { createConnectionLayer, type ConnectionGlbSource } from '../src/lib/createConnectionLayer'
import {
  MUSCLE_BASE_COLOR,
  linearToSrgbHex,
  resolveConnectionSurfaceColor,
  type ConnectionAppearance,
} from '../src/lib/connectionAppearance'

const root = process.cwd()
const json = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))
const catalog = json('public/atlas/catalog.json') as AtlasCatalog
const manifest = parsePreviewManifest(json('public/models/preview-rsu/parts.json')) as PreviewManifest
const memo: ConnectionMemo = parseConnectionMemoJson(
  readFileSync(path.join(root, 'public/memos/upper-crossed-syndrome.json'), 'utf8'),
).memos[0]
const both: ConnectionAppearance = { showTightTint: true, showWeakTint: true }

/** 3 label 分の小さな GLB 代替（各 1 三角形）。 */
function createGlb(labels: number[]): ConnectionGlbSource {
  const position = new THREE.BufferAttribute(new Float32Array(labels.length * 9), 3)
  const normal = new THREE.BufferAttribute(new Float32Array(labels.length * 9), 3)
  for (let index = 0; index < normal.array.length; index += 3) normal.array[index + 2] = 1
  const partIndexTable = new Map<number, Uint32Array>()
  labels.forEach((label, index) => {
    partIndexTable.set(label, new Uint32Array([index * 3, index * 3 + 1, index * 3 + 2]))
  })
  return { position, normal, partIndexTable }
}

function planFor() {
  return createConnectionViewRequest(memo)
}

describe('関係性メモ描画層の状態色', () => {
  it('GLB fallback を label 単位に分け、状態色を他部位へ漏らさない', async () => {
    const { resolveConnectionRenderPlan } = await import('../src/lib/connectionRenderPlan')
    const plan = resolveConnectionRenderPlan(planFor(), catalog, manifest)
    const withLabels = plan.concepts.filter((concept) => concept.glbLabels.length > 0)
    expect(withLabels.length).toBeGreaterThanOrEqual(3)
    const [tight, weak, plain] = withLabels
    // 3 つの label を tight / weak / none に固定し、色が漏れないことを確認する。
    tight.state = 'tight'
    weak.state = 'weak'
    plain.state = 'none'

    const layer = createConnectionLayer(new THREE.Group())
    const labels = [
      tight.glbLabels[0],
      weak.glbLabels[0],
      plain.glbLabels[0],
    ]
    layer.update({
      plan,
      loaded: new Map(),
      glb: createGlb(labels),
      appearance: both,
    })

    const targets = layer.getSurfaceTargets()
    expect(targets).toHaveLength(3)
    expect(new Set(targets.map((target) => target.label))).toEqual(new Set(labels))
    const colorOf = (label: number): number => {
      const target = targets.find((entry) => entry.label === label)!
      return (target.mesh.material as THREE.MeshStandardMaterial).color.getHex()
    }
    expect(colorOf(labels[0])).toBe(linearToSrgbHex(resolveConnectionSurfaceColor('tight', both, MUSCLE_BASE_COLOR)))
    expect(colorOf(labels[1])).toBe(linearToSrgbHex(resolveConnectionSurfaceColor('weak', both, MUSCLE_BASE_COLOR)))
    expect(colorOf(labels[2])).toBe(MUSCLE_BASE_COLOR)
    expect(new Set([colorOf(labels[0]), colorOf(labels[1]), colorOf(labels[2])]).size).toBe(3)

    // 反転ハル・輪郭 mesh を持たない。
    for (const target of targets) expect(target.mesh.children).toHaveLength(0)
    layer.dispose()
  })

  it('スイッチ OFF は該当分類だけ元の色へ戻し、部位を消さない', async () => {
    const { resolveConnectionRenderPlan } = await import('../src/lib/connectionRenderPlan')
    const plan = resolveConnectionRenderPlan(planFor(), catalog, manifest)
    const tight = plan.concepts.find((concept) => concept.state === 'tight' && concept.glbLabels.length > 0)!
    const weak = plan.concepts.find((concept) => concept.state === 'weak' && concept.glbLabels.length > 0)!
    const labels = [tight.glbLabels[0], weak.glbLabels[0]]

    const layer = createConnectionLayer(new THREE.Group())
    layer.update({ plan, loaded: new Map(), glb: createGlb(labels), appearance: both })
    layer.applyAppearance({ showTightTint: false, showWeakTint: true })

    const targets = layer.getSurfaceTargets()
    expect(targets).toHaveLength(2)
    const colorOf = (label: number): number =>
      (targets.find((entry) => entry.label === label)!.mesh.material as THREE.MeshStandardMaterial).color.getHex()
    expect(colorOf(labels[0])).toBe(MUSCLE_BASE_COLOR)
    expect(colorOf(labels[1])).toBe(
      linearToSrgbHex(resolveConnectionSurfaceColor('weak', { showTightTint: false, showWeakTint: true }, MUSCLE_BASE_COLOR)),
    )
    expect(targets.every((target) => target.mesh.visible)).toBe(true)
    layer.dispose()
  })

  it('背景 GLB の geometry・material を所有せず、dispose 後は root を外す', async () => {
    const { resolveConnectionRenderPlan } = await import('../src/lib/connectionRenderPlan')
    const plan = resolveConnectionRenderPlan(planFor(), catalog, manifest)
    const parent = new THREE.Group()
    const glb = createGlb([plan.concepts[0].glbLabels[0]])
    const layer = createConnectionLayer(parent)
    layer.update({ plan, loaded: new Map(), glb, appearance: both })
    expect(parent.children.length).toBeGreaterThan(0)
    const originalPosition = glb.position
    expect(layer.getSurfaceTargets().length).toBe(1)
    layer.dispose()
    expect(parent.children).toHaveLength(0)
    expect(glb.position).toBe(originalPosition)
  })
})
