/**
 * 関係性メモ用の描画層。
 *
 * - 背景 GLB とは別に、関連筋の GLB fallback と高精細 OBJ を所有する。
 * - 筋肉色は維持し、状態はパーツ単位の反転ハル輪郭（暖白 / 赤 / 青 / 二重）で示す。
 * - 輪郭は面を塗り替えない。深度テストを有効にし、内側を塗りつぶさない。
 * - 同じ geometry を共有する mesh の破棄順序を意識し、複数回 dispose しても安全にする。
 */
import * as THREE from 'three'
import type { ObjMeshData } from './previewDetail'
import type { ConnectionRenderPlan } from './connectionRenderPlan'
import type { ConceptState } from './connectionMemoState'

const MUSCLE_COLOR = 0xa9504a
const OUTLINE_WARM = 0xffe8d6
const OUTLINE_TIGHT = 0xff5c5c
const OUTLINE_WEAK = 0x4f9dff
const OUTLINE_SELECTED = 0xfff3c4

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
  selectedConceptIds?: ReadonlySet<string>
}

export interface ConnectionPickTarget {
  mesh: THREE.Mesh
  elementId: string
}

interface OutlineLayer {
  role: 'warm' | 'tight' | 'weak' | 'bothTight' | 'bothWeak' | 'selected'
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
}

interface SurfaceEntry {
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
  outlineGeometry: THREE.BufferGeometry | null
  outlines: OutlineLayer[]
  width: number
}

interface DetailEntry {
  source: ObjMeshData
  surface: SurfaceEntry
}

export interface ConnectionLayer {
  update: (update: ConnectionLayerUpdate) => void
  setViewportHeight: (height: number) => void
  getDetailTargets: () => ConnectionPickTarget[]
  getFallbackTarget: () => { mesh: THREE.Mesh; labelAtFace: (faceIndex: number) => number | null } | null
  getRelatedLabels: () => number[]
  getDetailElementIds: () => string[]
  getMeshes: () => THREE.Mesh[]
  dispose: () => void
}

const OUTLINE_VERTEX = `
uniform float uWidth;
uniform float uViewportHeight;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vec3 viewNormal = normalize(normalMatrix * normal);
  mvPosition.xyz += viewNormal * (uWidth * 2.0 * (-mvPosition.z) / (uViewportHeight * projectionMatrix[1][1]));
  gl_Position = projectionMatrix * mvPosition;
}
`

const OUTLINE_FRAGMENT = `
uniform vec3 uColor;
void main() {
  gl_FragColor = vec4(uColor, 1.0);
}
`

function createOutlineLayer(
  geometry: THREE.BufferGeometry,
  role: OutlineLayer['role'],
  color: number,
  width: number,
  uniforms: { uViewportHeight: { value: number } },
): OutlineLayer {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uWidth: { value: width },
      uViewportHeight: uniforms.uViewportHeight,
    },
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
    side: THREE.BackSide,
    depthTest: true,
    depthWrite: true,
    transparent: false,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.renderOrder = 0
  mesh.frustumCulled = false
  mesh.visible = false
  return { role, mesh, material }
}

function createSurface(
  geometry: THREE.BufferGeometry,
  width: number,
  uniforms: { uViewportHeight: { value: number } },
): SurfaceEntry {
  const material = new THREE.MeshStandardMaterial({
    color: MUSCLE_COLOR,
    roughness: 0.72,
    metalness: 0.05,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.renderOrder = 1
  mesh.frustumCulled = false
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
  const outlineGeometry = geometry.clone()
  const specs: { role: OutlineLayer['role']; color: number; width: number }[] = [
    { role: 'warm', color: OUTLINE_WARM, width: 1.2 },
    { role: 'tight', color: OUTLINE_TIGHT, width: 1.5 },
    { role: 'weak', color: OUTLINE_WEAK, width: 1.5 },
    { role: 'bothTight', color: OUTLINE_TIGHT, width: 1.1 },
    { role: 'bothWeak', color: OUTLINE_WEAK, width: 2.2 },
    { role: 'selected', color: OUTLINE_SELECTED, width: 2.8 },
  ]
  const outlines = specs.map((spec) => {
    const layer = createOutlineLayer(outlineGeometry, spec.role, spec.color, spec.width, uniforms)
    mesh.add(layer.mesh)
    return layer
  })
  return { mesh, geometry, material, outlineGeometry, outlines, width }
}

function applyState(surface: SurfaceEntry, state: ConceptState, selected: boolean): void {
  for (const outline of surface.outlines) {
    outline.mesh.visible = false
  }
  const find = (role: OutlineLayer['role']): OutlineLayer | undefined =>
    surface.outlines.find((entry) => entry.role === role)
  if (state === 'none') find('warm')!.mesh.visible = true
  if (state === 'tight') find('tight')!.mesh.visible = true
  if (state === 'weak') find('weak')!.mesh.visible = true
  if (state === 'both') {
    find('bothTight')!.mesh.visible = true
    find('bothWeak')!.mesh.visible = true
  }
  if (selected) find('selected')!.mesh.visible = true
}

function disposeSurface(surface: SurfaceEntry): void {
  surface.mesh.parent?.remove(surface.mesh)
  for (const outline of surface.outlines) outline.material.dispose()
  surface.outlineGeometry?.dispose()
  surface.geometry.dispose()
  surface.material.dispose()
}

function mergeConceptState(conceptIds: readonly string[], plan: ConnectionRenderPlan): ConceptState {
  let state: ConceptState = 'none'
  for (const conceptId of conceptIds) {
    const conceptState = plan.concepts.find((concept) => concept.conceptId === conceptId)?.state
    if (!conceptState || conceptState === 'none') continue
    if (state === 'none') state = conceptState
    else if (state !== conceptState) state = 'both'
  }
  return state
}

function isSelected(conceptIds: readonly string[], selected: ReadonlySet<string>): boolean {
  return conceptIds.some((conceptId) => selected.has(conceptId))
}

export function createConnectionLayer(parent: THREE.Object3D): ConnectionLayer {
  const root = new THREE.Group()
  root.name = 'connection-layer'
  parent.add(root)
  const uniforms = { uViewportHeight: { value: 800 } }
  const details = new Map<string, DetailEntry>()
  let fallback: SurfaceEntry | null = null
  let fallbackSignature = ''
  let fallbackParent: THREE.Object3D | null = null
  let fallbackRanges: { label: number; start: number; count: number }[] = []
  let relatedLabels: number[] = []
  let disposed = false

  function createDetail(source: ObjMeshData): DetailEntry {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(source.positions, 3))
    if (source.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(source.normals, 3))
    geometry.setIndex(new THREE.BufferAttribute(source.index, 1))
    if (!source.normals) geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const surface = createSurface(geometry, 0, uniforms)
    surface.mesh.name = 'connection-detail'
    root.add(surface.mesh)
    return { source, surface }
  }

  function disposeFallback(): void {
    if (!fallback) return
    disposeSurface(fallback)
    fallback = null
    fallbackSignature = ''
    fallbackRanges = []
    relatedLabels = []
  }

  function buildFallback(
    update: ConnectionLayerUpdate,
    signature: string,
    glb: ConnectionGlbSource,
  ): void {
    disposeFallback()
    const labels = update.plan.fallbackLabels
    fallbackSignature = signature
    fallbackParent = null
    relatedLabels = []
    if (labels.length === 0) return

    let capacity = 0
    for (const label of labels) capacity += glb.partIndexTable.get(label)?.length ?? 0
    if (capacity === 0) return

    const position = new THREE.BufferAttribute(glb.position.array.slice(), 3)
    const normal = glb.normal ? new THREE.BufferAttribute(glb.normal.array.slice(), 3) : null
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', position)
    if (normal) geometry.setAttribute('normal', normal)
    const index = new Uint32Array(capacity)
    let cursor = 0
    fallbackRanges = []
    for (const label of labels) {
      const source = glb.partIndexTable.get(label)
      if (!source || source.length === 0) continue
      index.set(source, cursor)
      fallbackRanges.push({ label, start: cursor / 3, count: source.length / 3 })
      cursor += source.length
    }
    geometry.setIndex(new THREE.BufferAttribute(index, 1))
    geometry.setDrawRange(0, cursor)
    if (!normal) geometry.computeVertexNormals()

    const surface = createSurface(geometry, 0, uniforms)
    surface.mesh.name = 'connection-fallback'
    // 背景 GLB メッシュの子にすると、同じ node transform を継承できる。
    const target =
      (glb as { mesh?: THREE.Object3D }).mesh ??
      (parent.getObjectByName('connection-fallback-anchor') as THREE.Object3D | null) ??
      root
    target.add(surface.mesh)
    fallbackParent = target
    fallback = surface
    relatedLabels = [...labels]
  }

  function update(updateData: ConnectionLayerUpdate): void {
    if (disposed) return
    const { plan, loaded } = updateData
    const selected = updateData.selectedConceptIds ?? new Set<string>()

    const required = new Set(plan.requiredElementIds)
    for (const [elementId, entry] of [...details.entries()]) {
      if (required.has(elementId) && loaded.get(elementId) === entry.source) continue
      disposeSurface(entry.surface)
      details.delete(elementId)
    }
    for (const elementId of plan.requiredElementIds) {
      const source = loaded.get(elementId)
      if (!source) continue
      if (!details.has(elementId)) details.set(elementId, createDetail(source))
    }

    const glb = updateData.glb
    const signature = `${plan.fallbackLabels.join(',')}|${glb ? 'glb' : 'none'}`
    if (signature !== fallbackSignature) {
      if (glb) buildFallback(updateData, signature, glb)
      else disposeFallback()
    } else if (!glb) {
      disposeFallback()
    }
    if (fallback && signature === fallbackSignature) {
      relatedLabels = [...plan.fallbackLabels]
    }

    for (const element of plan.elements) {
      const entry = details.get(element.elementId)
      if (!entry) continue
      entry.surface.mesh.visible = true
      // Connective tissue retains its pale anatomical appearance. Thin sheets
      // must be visible from both sides; muscle state remains an outline only.
      const connective = element.tissue && element.tissue !== 'muscle'
      entry.surface.material.color.setHex(connective ? 0xd3c5ab : MUSCLE_COLOR)
      const side = element.doubleSided ? THREE.DoubleSide : THREE.FrontSide
      if (entry.surface.material.side !== side) {
        entry.surface.material.side = side
        entry.surface.material.needsUpdate = true
      }
      applyState(entry.surface, element.state, isSelected(element.conceptIds, selected))
    }
    if (fallback) {
      const fallbackConcepts = plan.concepts
        .filter((concept) =>
          concept.glbLabels.some((label) => plan.fallbackLabels.includes(label)),
        )
        .map((concept) => concept.conceptId)
      applyState(
        fallback,
        mergeConceptState(fallbackConcepts, plan),
        isSelected(fallbackConcepts, selected),
      )
      fallback.mesh.visible = true
    }
  }

  return {
    update,
    setViewportHeight(height) {
      uniforms.uViewportHeight.value = Math.max(1, height)
    },
    getDetailTargets() {
      return [...details.entries()]
        .filter(([, entry]) => entry.surface.mesh.visible)
        .map(([elementId, entry]) => ({ mesh: entry.surface.mesh, elementId }))
    },
    getFallbackTarget() {
      if (!fallback || !fallback.mesh.visible) return null
      const mesh = fallback.mesh
      return {
        mesh,
        labelAtFace(faceIndex: number) {
          for (const range of fallbackRanges) {
            if (faceIndex >= range.start && faceIndex < range.start + range.count) return range.label
          }
          return null
        },
      }
    },
    getRelatedLabels: () => [...relatedLabels],
    getDetailElementIds: () => [...details.keys()],
    getMeshes() {
      const meshes: THREE.Mesh[] = []
      root.traverse((object) => {
        if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh)
      })
      if (fallbackParent) {
        fallbackParent.traverse((object) => {
          if ((object as THREE.Mesh).isMesh && object.name === 'connection-fallback') {
            meshes.push(object as THREE.Mesh)
          }
        })
      }
      return meshes
    },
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
