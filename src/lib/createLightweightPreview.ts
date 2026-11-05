/**
 * 既存軽量GLB（筋肉1メッシュ + 皮膚1メッシュ）の試用ビューア。
 *
 * - 配布 GLB の node transform と `_PART` 頂点属性をそのまま使う。
 * - OBJ 用の MODEL_ROOT_ROTATION_X（Z 上 → Y 上）は適用しない。
 *   配布物は既に Y 上なので、前後左右だけ既存 UI の向きに合わせて Y 回転する。
 * - 筋肉と皮膚は同じ root 配下に置き、共通の剛体変換だけを与える。
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { computeFitTarget, unionBoxes, viewDirectionVector } from './cameraFit'
import type { ViewDirection } from './anatomicalDirections'
import {
  PREVIEW_LAYER_FILES,
  buildTriangleLabels,
  extractPartIndex,
  inspectLabels,
  partLabelAt,
  unionPartBounds,
  type PartLabelAttribute,
  type PreviewLayerId,
  type PreviewManifest,
  type PreviewPart,
} from './lightweightParts'

export type PreviewLayerState = 'idle' | 'loading' | 'ready' | 'error'

export interface PreviewLayerStatus {
  state: PreviewLayerState
  message?: string
  vertices: number
  triangles: number
}

export interface PreviewStatus {
  phase: 'loading' | 'ready' | 'partial' | 'error'
  layers: Record<PreviewLayerId, PreviewLayerStatus>
  drawCalls: number
  renderedTriangles: number
}

export interface PreviewSelection {
  part: PreviewPart
  triangleCount: number
  isolated: boolean
}

export interface LightweightPreviewOptions {
  container: HTMLElement
  manifest: PreviewManifest
  onStatusChange: (status: PreviewStatus) => void
  onSelectionChange: (selection: PreviewSelection | null) => void
  onNotice?: (message: string) => void
}

export interface LightweightPreviewHandle {
  setSkinVisible: (visible: boolean) => void
  setSkinOpacity: (opacity: number) => void
  selectPart: (label: number | null) => void
  setIsolated: (label: number | null) => void
  fitPart: (label: number) => void
  fitAll: (options?: { direction?: ViewDirection; animate?: boolean }) => void
  setViewDirection: (direction: ViewDirection) => void
  retryLayer: (layer: PreviewLayerId) => void
  getStats: () => { drawCalls: number; triangles: number }
  dispose: () => void
}

interface LayerRuntime {
  root: THREE.Object3D
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  material: THREE.Material
  originalIndex: THREE.BufferAttribute | null
  originalIndexValues: ArrayLike<number> | null
  partAttribute: PartLabelAttribute | null
  triangleLabels: Uint16Array | null
  partIndexCache: Map<number, THREE.BufferAttribute>
  partTriangleCounts: Map<number, number>
  vertices: number
  triangles: number
}

const BACKGROUND_COLOR = 0x11161d
const CAMERA_FOV = 40
const CAMERA_NEAR = 1
const CAMERA_FAR = 20000
const PIXEL_RATIO_LIMIT = 1.5
const DRAG_THRESHOLD_PX = 5
const INITIAL_FIT_PADDING = 1.25
const CAMERA_TWEEN_MS = 420
const DEFAULT_VIEW: ViewDirection = 'front'
const MUSCLE_COLOR = 0xa9504a
const HIGHLIGHT_COLOR = 0xffd166
const SKIN_COLOR = 0x9fb0c0

/** 配布物は x=右, y=上, z=後。既存 UI の「前 = +Z」に合わせて 180° 回す。 */
const PREVIEW_ROOT_ROTATION_Y = Math.PI

export function createLightweightPreview(
  options: LightweightPreviewOptions,
): LightweightPreviewHandle {
  const { container, manifest } = options
  let disposed = false

  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PIXEL_RATIO_LIMIT))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.domElement.classList.add('anatomy-canvas')
  container.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(BACKGROUND_COLOR)

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR)
  camera.position.set(0, 200, 2400)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.zoomSpeed = 0.9
  controls.panSpeed = 0.8

  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a3038, 1.4))
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.0)
  keyLight.position.set(1, 1.4, 1.1)
  scene.add(keyLight)
  const fillLight = new THREE.DirectionalLight(0x9fc2ff, 0.9)
  fillLight.position.set(-1.2, -0.4, -0.9)
  scene.add(fillLight)

  // 筋肉と皮膚で共通の剛体変換。個別の center/scale は行わない。
  const modelRoot = new THREE.Group()
  modelRoot.rotation.y = PREVIEW_ROOT_ROTATION_Y
  scene.add(modelRoot)
  modelRoot.updateMatrixWorld(true)

  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)

  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()

  const layerStatus: Record<PreviewLayerId, PreviewLayerStatus> = {
    muscles: { state: 'idle', vertices: 0, triangles: 0 },
    skin: { state: 'idle', vertices: 0, triangles: 0 },
  }
  const runtimes: Partial<Record<PreviewLayerId, LayerRuntime>> = {}
  const controllers: Partial<Record<PreviewLayerId, AbortController>> = {}
  const loadTokens: Record<PreviewLayerId, number> = { muscles: 0, skin: 0 }

  let skinVisible = true
  let skinOpacity = 0.08
  let selectedLabel: number | null = null
  let isolatedLabel: number | null = null
  let highlightMesh: THREE.Mesh | null = null
  let highlightGeometry: THREE.BufferGeometry | null = null

  let animationFrame = 0
  let statusDirty = true
  let statsDirty = false
  let lastStatsPublish = 0
  let initialFitPending = true
  let lastStats = { drawCalls: 0, triangles: 0 }
  let cameraTween: {
    from: THREE.Vector3
    to: THREE.Vector3
    fromTarget: THREE.Vector3
    toTarget: THREE.Vector3
    start: number
    duration: number
  } | null = null

  function emitStatus(): void {
    statusDirty = true
  }

  function currentPhase(): PreviewStatus['phase'] {
    const muscles = layerStatus.muscles.state
    const skin = layerStatus.skin.state
    if (muscles === 'error') return 'error'
    if (muscles === 'ready') return skin === 'error' || skin === 'loading' ? 'partial' : 'ready'
    return 'loading'
  }

  function snapshotStatus(): PreviewStatus {
    return {
      phase: currentPhase(),
      layers: {
        muscles: { ...layerStatus.muscles },
        skin: { ...layerStatus.skin },
      },
      drawCalls: lastStats.drawCalls,
      renderedTriangles: lastStats.triangles,
    }
  }

  function publishStatus(): void {
    options.onStatusChange(snapshotStatus())
  }

  function currentAspect(): number {
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return camera.aspect
    return rect.width / rect.height
  }

  function applySize(): boolean {
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const width = Math.max(1, Math.floor(rect.width))
    const height = Math.max(1, Math.floor(rect.height))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    return true
  }

  function prefersReducedMotion(): boolean {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  }

  // --- bounds ---------------------------------------------------------------

  function boxOfPart(part: PreviewPart): THREE.Box3 {
    const box = new THREE.Box3(
      new THREE.Vector3(part.min[0], part.min[1], part.min[2]),
      new THREE.Vector3(part.max[0], part.max[1], part.max[2]),
    )
    box.applyMatrix4(modelRoot.matrixWorld)
    return box
  }

  function fullBodyBox(): THREE.Box3 | null {
    const boxes: THREE.Box3[] = []
    for (const layer of Object.values(manifest.layers)) {
      const bounds = unionPartBounds(layer.parts)
      if (!bounds) continue
      boxes.push(
        new THREE.Box3(
          new THREE.Vector3(bounds.min[0], bounds.min[1], bounds.min[2]),
          new THREE.Vector3(bounds.max[0], bounds.max[1], bounds.max[2]),
        ).applyMatrix4(modelRoot.matrixWorld),
      )
    }
    return unionBoxes(boxes)
  }

  // --- camera ---------------------------------------------------------------

  function moveCamera(position: THREE.Vector3, target: THREE.Vector3, animate: boolean): void {
    if (!animate || prefersReducedMotion()) {
      cameraTween = null
      camera.position.copy(position)
      controls.target.copy(target)
      controls.update()
      return
    }
    cameraTween = {
      from: camera.position.clone(),
      to: position.clone(),
      fromTarget: controls.target.clone(),
      toTarget: target.clone(),
      start: performance.now(),
      duration: CAMERA_TWEEN_MS,
    }
  }

  function fitBox(box: THREE.Box3 | null, direction: ViewDirection, animate = true): void {
    if (!box) return
    const target = computeFitTarget(box, camera.fov, currentAspect(), INITIAL_FIT_PADDING)
    if (!target) return
    const current = camera.position.clone().sub(controls.target)
    const dir = viewDirectionVector(direction, current)
    const position = target.center.clone().addScaledVector(dir, target.distance)
    moveCamera(position, target.center, animate)
  }

  function fitAll(fitOptions?: { direction?: ViewDirection; animate?: boolean }): void {
    fitBox(fullBodyBox(), fitOptions?.direction ?? 'current', fitOptions?.animate ?? true)
  }

  function setViewDirection(direction: ViewDirection): void {
    if (direction === 'current') return
    const offset = camera.position.clone().sub(controls.target)
    const distance = offset.length()
    if (!Number.isFinite(distance) || distance <= 0) {
      fitAll({ direction, animate: false })
      return
    }
    const dir = viewDirectionVector(direction, offset)
    moveCamera(
      controls.target.clone().addScaledVector(dir, distance),
      controls.target.clone(),
      true,
    )
  }

  // --- selection / isolation ------------------------------------------------

  function partIndexAttribute(runtime: LayerRuntime, label: number): THREE.BufferAttribute | null {
    if (!runtime.triangleLabels || !runtime.originalIndexValues) return null
    const cached = runtime.partIndexCache.get(label)
    if (cached) return cached
    const partIndex = extractPartIndex(runtime.originalIndexValues, runtime.triangleLabels, label)
    if (partIndex.length === 0) return null
    const attribute = new THREE.BufferAttribute(partIndex, 1)
    runtime.partIndexCache.set(label, attribute)
    return attribute
  }

  function updateHighlight(): void {
    const runtime = runtimes.muscles
    if (!runtime) return
    if (selectedLabel === null) {
      if (highlightMesh) highlightMesh.visible = false
      return
    }
    const index = partIndexAttribute(runtime, selectedLabel)
    if (!index) {
      if (highlightMesh) highlightMesh.visible = false
      return
    }
    if (!highlightMesh || !highlightGeometry) {
      highlightGeometry = new THREE.BufferGeometry()
      highlightGeometry.setAttribute('position', runtime.geometry.getAttribute('position'))
      const normal = runtime.geometry.getAttribute('normal')
      if (normal) highlightGeometry.setAttribute('normal', normal)
      highlightGeometry.setIndex(index)
      const material = new THREE.MeshStandardMaterial({
        color: HIGHLIGHT_COLOR,
        emissive: 0x4a3000,
        roughness: 0.5,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
      highlightMesh = new THREE.Mesh(highlightGeometry, material)
      highlightMesh.renderOrder = 1
      highlightMesh.frustumCulled = false
      runtime.mesh.add(highlightMesh)
    } else if (highlightGeometry.getIndex() !== index) {
      highlightGeometry.setIndex(index)
    }
    highlightGeometry.boundingSphere = null
    highlightGeometry.boundingBox = null
    highlightMesh.visible = true
  }

  function applyIsolation(): void {
    const runtime = runtimes.muscles
    if (!runtime) return
    const index =
      isolatedLabel === null ? runtime.originalIndex : partIndexAttribute(runtime, isolatedLabel)
    runtime.geometry.setIndex(index ?? runtime.originalIndex)
    runtime.geometry.boundingSphere = null
    runtime.geometry.boundingBox = null
    emitStatus()
  }

  function emitSelection(): void {
    if (selectedLabel === null) {
      options.onSelectionChange(null)
      return
    }
    const part = manifest.layers.muscles.parts[selectedLabel]
    const runtime = runtimes.muscles
    if (!part || !runtime) {
      options.onSelectionChange(null)
      return
    }
    options.onSelectionChange({
      part,
      triangleCount: runtime.partTriangleCounts.get(selectedLabel) ?? 0,
      isolated: isolatedLabel === selectedLabel,
    })
  }

  function selectPart(label: number | null): void {
    if (label !== null && !manifest.layers.muscles.parts[label]) label = null
    selectedLabel = label
    if (label === null) {
      if (isolatedLabel !== null) {
        isolatedLabel = null
        applyIsolation()
      }
    } else if (isolatedLabel !== null && isolatedLabel !== label) {
      // 単独表示中に別の部位を選んだら、単独表示の対象も切り替える。
      isolatedLabel = label
      applyIsolation()
    }
    updateHighlight()
    emitSelection()
  }

  function setIsolated(label: number | null): void {
    if (label !== null && !manifest.layers.muscles.parts[label]) label = null
    if (isolatedLabel === label) return
    isolatedLabel = label
    applyIsolation()
    emitSelection()
  }

  function fitPart(label: number): void {
    const part = manifest.layers.muscles.parts[label]
    if (!part) return
    fitBox(boxOfPart(part), 'current', true)
  }

  // --- pointer --------------------------------------------------------------

  let press: { pointerId: number; x: number; y: number; moved: boolean } | null = null
  const activePointers = new Set<number>()

  function onPointerDown(event: PointerEvent): void {
    activePointers.add(event.pointerId)
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (activePointers.size > 1) {
      press = null
      return
    }
    press = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
  }

  function onPointerMove(event: PointerEvent): void {
    if (!press || press.pointerId !== event.pointerId) return
    const dx = event.clientX - press.x
    const dy = event.clientY - press.y
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) press.moved = true
  }

  function onPointerUp(event: PointerEvent): void {
    activePointers.delete(event.pointerId)
    const current = press
    press = null
    if (!current || current.pointerId !== event.pointerId || current.moved) return
    if (activePointers.size > 0) return
    pick(event)
  }

  function onPointerCancel(event: PointerEvent): void {
    activePointers.delete(event.pointerId)
    press = null
  }

  function pick(event: PointerEvent): void {
    const runtime = runtimes.muscles
    if (!runtime || !runtime.partAttribute) return
    const rect = renderer.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointerNdc, camera)
    // 皮膚は透明ガイドなので選択対象にしない。
    const hits = raycaster.intersectObject(runtime.mesh, false)
    const hit = hits.find((entry) => entry.face)
    if (!hit || !hit.face) {
      selectPart(null)
      return
    }
    const label = partLabelAt(runtime.partAttribute, hit.face.a)
    if (label < 0 || !manifest.layers.muscles.parts[label]) {
      options.onNotice?.('クリック位置の部位ラベルを解決できませんでした。')
      return
    }
    selectPart(label)
  }

  renderer.domElement.addEventListener('pointerdown', onPointerDown)
  renderer.domElement.addEventListener('pointermove', onPointerMove)
  renderer.domElement.addEventListener('pointerup', onPointerUp)
  renderer.domElement.addEventListener('pointercancel', onPointerCancel)

  controls.addEventListener('start', () => {
    cameraTween = null
  })

  // --- loading --------------------------------------------------------------

  function disposeObject(root: THREE.Object3D): void {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (mesh.geometry) mesh.geometry.dispose()
      const material = mesh.material
      if (!material) return
      const materials = Array.isArray(material) ? material : [material]
      for (const entry of materials) {
        for (const value of Object.values(entry)) {
          if (value && (value as THREE.Texture).isTexture) (value as THREE.Texture).dispose()
        }
        entry.dispose()
      }
    })
  }

  function disposeRuntime(runtime: LayerRuntime): void {
    if (highlightMesh && runtime.mesh === runtimes.muscles?.mesh) {
      if (highlightMesh.parent) highlightMesh.parent.remove(highlightMesh)
      highlightGeometry?.dispose()
      if (highlightMesh.material instanceof THREE.Material) highlightMesh.material.dispose()
      highlightMesh = null
      highlightGeometry = null
    }
    runtime.root.parent?.remove(runtime.root)
    disposeObject(runtime.root)
  }

  function setLayerState(layer: PreviewLayerId, status: PreviewLayerStatus): void {
    layerStatus[layer] = status
    emitStatus()
    publishStatus()
  }

  async function fetchBuffer(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength === 0) throw new Error('空のファイルです')
    return buffer
  }

  function installMuscles(runtime: LayerRuntime): void {
    const labels = runtime.partAttribute
    if (!labels) throw new Error('筋肉メッシュに部位ラベル属性（_part）がありません')
    if (!runtime.originalIndexValues) throw new Error('筋肉メッシュに index がありません')

    const { triangleLabels, mismatchedTriangles } = buildTriangleLabels(
      runtime.originalIndexValues,
      labels,
    )
    const range = inspectLabels(triangleLabels)
    if (range.max >= manifest.layers.muscles.parts.length || range.min < 0) {
      throw new Error(
        `部位ラベル（${range.min}〜${range.max}）が parts.json の件数 ${manifest.layers.muscles.parts.length} と一致しません`,
      )
    }
    runtime.triangleLabels = triangleLabels
    const counts = new Map<number, number>()
    for (let triangle = 0; triangle < triangleLabels.length; triangle += 1) {
      const label = triangleLabels[triangle]
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    runtime.partTriangleCounts = counts
    if (mismatchedTriangles > 0) {
      options.onNotice?.(
        `三角形内で部位ラベルが一致しない箇所が ${mismatchedTriangles} 件あります。先頭頂点のラベルを使います。`,
      )
    }
    warnIfBoundsDiffer(runtime)
  }

  /** parts.json の min/max が GLB の実頂点と同じ frame にあるかを確認する。 */
  function warnIfBoundsDiffer(runtime: LayerRuntime): void {
    const parts = manifest.layers.muscles.parts
    const declared = unionPartBounds(parts)
    if (!declared) return
    const positions = runtime.geometry.getAttribute('position')
    const index = runtime.originalIndexValues
    if (!positions || !index) return
    const toManifestFrame = new THREE.Matrix4()
      .copy(modelRoot.matrixWorld)
      .invert()
      .multiply(runtime.mesh.matrixWorld)
    const actual = new THREE.Box3()
    const point = new THREE.Vector3()
    const step = Math.max(1, Math.floor(index.length / 20000))
    for (let i = 0; i < index.length; i += step) {
      point.fromBufferAttribute(positions as THREE.BufferAttribute, index[i]).applyMatrix4(toManifestFrame)
      actual.expandByPoint(point)
    }
    // 間引いた頂点なので、宣言 bounds より外へ出た量だけを見る。
    const deviation = Math.max(
      declared.min[0] - actual.min.x,
      declared.min[1] - actual.min.y,
      declared.min[2] - actual.min.z,
      actual.max.x - declared.max[0],
      actual.max.y - declared.max[1],
      actual.max.z - declared.max[2],
    )
    if (deviation > 8) {
      options.onNotice?.(
        `parts.json の bounds と実頂点の差が ${deviation.toFixed(1)} mm あります。部位 fit がずれる可能性があります。`,
      )
    }
  }

  async function loadLayer(layer: PreviewLayerId): Promise<void> {
    const token = (loadTokens[layer] += 1)
    controllers[layer]?.abort()
    const controller = new AbortController()
    controllers[layer] = controller

    const previous = runtimes[layer]
    if (previous) {
      disposeRuntime(previous)
      delete runtimes[layer]
    }

    setLayerState(layer, { ...layerStatus[layer], state: 'loading', message: undefined, triangles: 0, vertices: 0 })

    try {
      const url = `${import.meta.env.BASE_URL}${PREVIEW_LAYER_FILES[layer]}`
      const buffer = await fetchBuffer(url, controller.signal)
      const gltf: GLTF = await loader.parseAsync(buffer, '')
      if (disposed || token !== loadTokens[layer]) {
        disposeObject(gltf.scene)
        return
      }
      const runtime = createRuntime(layer, gltf)
      modelRoot.add(runtime.root)
      modelRoot.updateMatrixWorld(true)
      try {
        if (layer === 'muscles') installMuscles(runtime)
      } catch (error) {
        disposeRuntime(runtime)
        throw error
      }
      runtimes[layer] = runtime
      applyLayerSettings(layer, runtime)
      setLayerState(layer, {
        state: 'ready',
        vertices: runtime.vertices,
        triangles: runtime.triangles,
      })
      if (layer === 'muscles' && initialFitPending) {
        initialFitPending = false
        fitAll({ direction: DEFAULT_VIEW, animate: false })
      }
      if (layer === 'muscles') {
        updateHighlight()
        applyIsolation()
      }
    } catch (error) {
      if (disposed || controller.signal.aborted || token !== loadTokens[layer]) return
      const message = error instanceof Error ? error.message : String(error)
      setLayerState(layer, { state: 'error', message, vertices: 0, triangles: 0 })
    }
  }

  function createRuntime(layer: PreviewLayerId, gltf: GLTF): LayerRuntime {
    let mesh: THREE.Mesh | null = null
    gltf.scene.traverse((object) => {
      if (!mesh && (object as THREE.Mesh).isMesh) mesh = object as THREE.Mesh
    })
    if (!mesh) throw new Error('GLB にメッシュがありません')
    const target = mesh as THREE.Mesh
    const geometry = target.geometry
    const index = geometry.getIndex()
    // GLTFLoader は未知の属性名を小文字化するため `_PART` は `_part` になる。
    const partAttribute = (geometry.getAttribute('_part') ??
      geometry.getAttribute('_PART')) as PartLabelAttribute | undefined

    const material =
      layer === 'muscles'
        ? new THREE.MeshStandardMaterial({ color: MUSCLE_COLOR, roughness: 0.72, metalness: 0.05 })
        : new THREE.MeshStandardMaterial({
            color: SKIN_COLOR,
            transparent: true,
            opacity: skinOpacity,
            depthWrite: false,
            roughness: 0.9,
            metalness: 0,
          })
    target.material = material
    target.renderOrder = layer === 'skin' ? 2 : 0

    return {
      root: gltf.scene,
      mesh: target,
      geometry,
      material,
      originalIndex: index,
      originalIndexValues: index ? index.array : null,
      partAttribute: partAttribute ?? null,
      triangleLabels: null,
      partIndexCache: new Map(),
      partTriangleCounts: new Map(),
      vertices: partAttribute?.count ?? geometry.getAttribute('position')?.count ?? 0,
      triangles: index ? Math.floor(index.count / 3) : 0,
    }
  }

  function applyLayerSettings(layer: PreviewLayerId, runtime: LayerRuntime): void {
    if (layer !== 'skin') return
    runtime.mesh.visible = skinVisible
    const material = runtime.material as THREE.MeshStandardMaterial
    material.opacity = skinOpacity
    material.transparent = skinOpacity < 1
    material.depthWrite = skinOpacity >= 1
    material.needsUpdate = true
  }

  // --- public setters -------------------------------------------------------

  function setSkinVisible(visible: boolean): void {
    skinVisible = visible
    const runtime = runtimes.skin
    if (runtime) runtime.mesh.visible = visible
  }

  function setSkinOpacity(opacity: number): void {
    skinOpacity = Math.min(1, Math.max(0, opacity))
    const runtime = runtimes.skin
    if (runtime) applyLayerSettings('skin', runtime)
  }

  function retryLayer(layer: PreviewLayerId): void {
    if (disposed) return
    void loadLayer(layer)
  }

  function getStats(): { drawCalls: number; triangles: number } {
    return { ...lastStats }
  }

  // --- render loop ----------------------------------------------------------

  function renderFrame(now: number): void {
    if (disposed) return
    animationFrame = requestAnimationFrame(renderFrame)

    if (cameraTween) {
      const progress = Math.min(1, (now - cameraTween.start) / cameraTween.duration)
      const eased = progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2
      camera.position.lerpVectors(cameraTween.from, cameraTween.to, eased)
      controls.target.lerpVectors(cameraTween.fromTarget, cameraTween.toTarget, eased)
      if (progress >= 1) cameraTween = null
    }

    controls.update()
    renderer.render(scene, camera)

    const info = renderer.info.render
    if (info.calls !== lastStats.drawCalls || info.triangles !== lastStats.triangles) {
      lastStats = { drawCalls: info.calls, triangles: info.triangles }
      statsDirty = true
    }
    if (statusDirty || (statsDirty && now - lastStatsPublish >= 500)) {
      statusDirty = false
      statsDirty = false
      lastStatsPublish = now
      publishStatus()
    }
  }

  // --- resize ---------------------------------------------------------------

  let resizeObserver: ResizeObserver | null = null
  const onWindowResize = (): void => {
    applySize()
  }

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      applySize()
    })
    resizeObserver.observe(container)
  }
  window.addEventListener('resize', onWindowResize)

  applySize()
  animationFrame = requestAnimationFrame(renderFrame)
  publishStatus()

  void loadLayer('muscles')
  void loadLayer('skin')

  function dispose(): void {
    if (disposed) return
    disposed = true
    for (const controller of Object.values(controllers)) controller?.abort()
    cancelAnimationFrame(animationFrame)
    resizeObserver?.disconnect()
    window.removeEventListener('resize', onWindowResize)
    renderer.domElement.removeEventListener('pointerdown', onPointerDown)
    renderer.domElement.removeEventListener('pointermove', onPointerMove)
    renderer.domElement.removeEventListener('pointerup', onPointerUp)
    renderer.domElement.removeEventListener('pointercancel', onPointerCancel)
    controls.dispose()
    for (const runtime of Object.values(runtimes)) {
      if (runtime) disposeRuntime(runtime)
    }
    renderer.dispose()
    renderer.domElement.remove()
    scene.clear()
  }

  return {
    setSkinVisible,
    setSkinOpacity,
    selectPart,
    setIsolated,
    fitPart,
    fitAll,
    setViewDirection,
    retryLayer,
    getStats,
    dispose,
  }
}
