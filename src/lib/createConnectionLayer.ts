/**
 * 関係性メモ用の描画層。
 *
 * - 背景 GLB とは別に、関連筋の GLB fallback と高精細 OBJ を所有する。
 * - 状態は surface の表面色（硬い=赤寄り / 弱い=青紫寄り）だけで示す。
 *   反転ハル・ワイヤーフレーム・通常輪郭は生成しない。
 * - 選択中の白線は選択 geometry の投影から別 pass で作る（この層は色と対象の提供のみ）。
 * - GLB fallback は label 単位の surface に分け、状態色が別部位へ漏れないようにする。
 * - 同じ geometry を共有する mesh の破棄順序を意識し、複数回 dispose しても安全にする。
 */
import * as THREE from 'three'
import type { ObjMeshData } from './previewDetail'
import type { ConnectionRenderPlan } from './connectionRenderPlan'
import type { ConceptState } from './connectionMemoState'
import {
  CONNECTIVE_BASE_COLOR,
  MUSCLE_BASE_COLOR,
  cloneConnectionAppearance,
  resolveConnectionSurfaceColor,
  type ConnectionAppearance,
} from './connectionAppearance'

export interface ConnectionGlbSource {
  position: THREE.BufferAttribute
  normal: THREE.BufferAttribute | null
  partIndexTable: ReadonlyMap<number, Uint32Array>
  /** fallback mesh を同じ node transform の子として追加するための背景メッシュ。 */
  mesh?: THREE.Object3D
}

export interface ConnectionLayerUpdate {
  plan: ConnectionRenderPlan
  loaded: ReadonlyMap<string, ObjMeshData>
  glb: ConnectionGlbSource | null
  appearance?: ConnectionAppearance
}

/** 描画中の部位 surface。選択 mask と pick はこの一覧だけを対象にする。 */
export interface ConnectionSurfaceTarget {
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  conceptIds: string[]
  state: ConceptState
  elementId?: string
  label?: number
}

export interface ConnectionLayer {
  update: (update: ConnectionLayerUpdate) => void
  applyAppearance: (appearance: ConnectionAppearance) => void
  getSurfaceTargets: () => ConnectionSurfaceTarget[]
  getDetailElementIds: () => string[]
  dispose: () => void
}

interface SurfaceEntry {
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
  /** 元の色。状態色は必ずここから計算し直す。 */
  baseColor: number
  conceptIds: string[]
  state: ConceptState
}

interface DetailEntry {
  source: ObjMeshData
  surface: SurfaceEntry
  elementId: string
}

interface FallbackEntry {
  label: number
  surface: SurfaceEntry
}

function createSurface(geometry: THREE.BufferGeometry, baseColor: number): SurfaceEntry {
  const material = new THREE.MeshStandardMaterial({
    color: baseColor,
    roughness: 0.72,
    metalness: 0.05,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.renderOrder = 1
  mesh.frustumCulled = false
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
  return {
    mesh,
    geometry,
    material,
    baseColor,
    conceptIds: [],
    state: 'none',
  }
}

function disposeSurface(surface: SurfaceEntry): void {
  surface.mesh.parent?.remove(surface.mesh)
  surface.geometry.dispose()
  surface.material.dispose()
}

function applySurfaceAppearance(
  surface: SurfaceEntry,
  appearance: ConnectionAppearance,
): void {
  const color = resolveConnectionSurfaceColor(surface.state, appearance, surface.baseColor)
  surface.material.color.setRGB(color.r, color.g, color.b, THREE.LinearSRGBColorSpace)
}

/** index が指す頂点だけの外接球。共有 position 属性でも label の範囲に絞る。 */
function labelBoundingSphere(positions: ArrayLike<number>, index: ArrayLike<number>): THREE.Sphere {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (let cursor = 0; cursor < index.length; cursor += 1) {
    const offset = index[cursor] * 3
    const x = positions[offset]
    const y = positions[offset + 1]
    const z = positions[offset + 2]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  if (maxX < minX) return new THREE.Sphere(new THREE.Vector3(), 0)
  const center = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2)
  const radius =
    Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2
  return new THREE.Sphere(center, radius)
}

function mergeConceptState(conceptIds: readonly string[], plan: ConnectionRenderPlan): ConceptState {  let state: ConceptState = 'none'
  for (const conceptId of conceptIds) {
    const conceptState = plan.concepts.find((concept) => concept.conceptId === conceptId)?.state
    if (!conceptState || conceptState === 'none') continue
    if (state === 'none') state = conceptState
    else if (state !== conceptState) state = 'both'
  }
  return state
}

export function createConnectionLayer(parent: THREE.Object3D): ConnectionLayer {
  const root = new THREE.Group()
  root.name = 'connection-layer'
  parent.add(root)
  const details = new Map<string, DetailEntry>()
  const fallbacks: FallbackEntry[] = []
  let fallbackSignature = ''
  let appearance = cloneConnectionAppearance()
  let disposed = false

  function createDetail(source: ObjMeshData, elementId: string): DetailEntry {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(source.positions, 3))
    if (source.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(source.normals, 3))
    geometry.setIndex(new THREE.BufferAttribute(source.index, 1))
    if (!source.normals) geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const surface = createSurface(geometry, MUSCLE_BASE_COLOR)
    surface.mesh.name = 'connection-detail'
    root.add(surface.mesh)
    return { source, surface, elementId }
  }

  function disposeFallback(): void {
    for (const entry of fallbacks) disposeSurface(entry.surface)
    fallbacks.length = 0
    fallbackSignature = ''
  }

  function buildFallback(
    update: ConnectionLayerUpdate,
    signature: string,
    glb: ConnectionGlbSource,
  ): void {
    disposeFallback()
    const labels = update.plan.fallbackLabels
    fallbackSignature = signature
    if (labels.length === 0) return

    const available = labels.filter((label) => (glb.partIndexTable.get(label)?.length ?? 0) > 0)
    if (available.length === 0) return

    // 頂点は 1 回だけ複製し、label ごとの geometry は index だけを持つ。
    const position = new THREE.BufferAttribute(glb.position.array.slice(), 3)
    const normal = glb.normal ? new THREE.BufferAttribute(glb.normal.array.slice(), 3) : null

    const target =
      glb.mesh ?? (parent.getObjectByName('connection-fallback-anchor') as THREE.Object3D | null) ?? root

    for (const label of available) {
      const index = glb.partIndexTable.get(label)!
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', position)
      if (normal) geometry.setAttribute('normal', normal)
      geometry.setIndex(new THREE.BufferAttribute(index.slice(), 1))
      if (!normal) geometry.computeVertexNormals()
      // position 属性は全身分を共有するため、この label の範囲だけで球を作る。
      geometry.boundingSphere = labelBoundingSphere(position.array, index)
      geometry.computeBoundingBox()
      const surface = createSurface(geometry, MUSCLE_BASE_COLOR)
      surface.mesh.name = 'connection-fallback'
      const conceptIds = update.plan.concepts
        .filter((concept) => concept.glbLabels.includes(label))
        .map((concept) => concept.conceptId)
      surface.conceptIds = conceptIds
      surface.state = mergeConceptState(conceptIds, update.plan)
      applySurfaceAppearance(surface, appearance)
      target.add(surface.mesh)
      fallbacks.push({ label, surface })
    }
  }

  function update(updateData: ConnectionLayerUpdate): void {
    if (disposed) return
    const { plan, loaded } = updateData
    if (updateData.appearance) appearance = cloneConnectionAppearance(updateData.appearance)

    const required = new Set(plan.requiredElementIds)
    for (const [elementId, entry] of [...details.entries()]) {
      if (required.has(elementId) && loaded.get(elementId) === entry.source) continue
      disposeSurface(entry.surface)
      details.delete(elementId)
    }
    for (const elementId of plan.requiredElementIds) {
      const source = loaded.get(elementId)
      if (!source) continue
      if (!details.has(elementId)) details.set(elementId, createDetail(source, elementId))
    }

    const glb = updateData.glb
    const signature = `${plan.fallbackLabels.join(',')}|${glb ? 'glb' : 'none'}`
    if (signature !== fallbackSignature) {
      if (glb) buildFallback(updateData, signature, glb)
      else disposeFallback()
    } else if (!glb) {
      disposeFallback()
    }

    for (const element of plan.elements) {
      const entry = details.get(element.elementId)
      if (!entry) continue
      entry.surface.mesh.visible = true
      entry.surface.conceptIds = [...element.conceptIds]
      entry.surface.state = element.state
      // 結合組織は淡いアイボリーのまま。薄い筋膜面は両面で表示する。
      const connective = element.tissue && element.tissue !== 'muscle'
      entry.surface.baseColor = connective ? CONNECTIVE_BASE_COLOR : MUSCLE_BASE_COLOR
      const side = element.doubleSided ? THREE.DoubleSide : THREE.FrontSide
      if (entry.surface.material.side !== side) {
        entry.surface.material.side = side
        entry.surface.material.needsUpdate = true
      }
      applySurfaceAppearance(entry.surface, appearance)
    }

    for (const entry of fallbacks) {
      entry.surface.mesh.visible = true
      const conceptIds = plan.concepts
        .filter((concept) => concept.glbLabels.includes(entry.label))
        .map((concept) => concept.conceptId)
      entry.surface.conceptIds = conceptIds
      entry.surface.state = mergeConceptState(conceptIds, plan)
      entry.surface.baseColor = MUSCLE_BASE_COLOR
      applySurfaceAppearance(entry.surface, appearance)
    }
  }

  return {
    update,
    applyAppearance(next) {
      if (disposed) return
      appearance = cloneConnectionAppearance(next)
      for (const entry of details.values()) applySurfaceAppearance(entry.surface, appearance)
      for (const entry of fallbacks) applySurfaceAppearance(entry.surface, appearance)
    },
    getSurfaceTargets() {
      const targets: ConnectionSurfaceTarget[] = []
      for (const [elementId, entry] of details) {
        if (!entry.surface.mesh.visible) continue
        targets.push({
          mesh: entry.surface.mesh,
          geometry: entry.surface.geometry,
          conceptIds: entry.surface.conceptIds,
          state: entry.surface.state,
          elementId,
        })
      }
      for (const entry of fallbacks) {
        if (!entry.surface.mesh.visible) continue
        targets.push({
          mesh: entry.surface.mesh,
          geometry: entry.surface.geometry,
          conceptIds: entry.surface.conceptIds,
          state: entry.surface.state,
          label: entry.label,
        })
      }
      return targets
    },
    getDetailElementIds: () => [...details.keys()],
    dispose() {
      if (disposed) return
      disposed = true
      for (const entry of details.values()) disposeSurface(entry.surface)
      details.clear()
      disposeFallback()
      root.parent?.remove(root)
    },
  }
}