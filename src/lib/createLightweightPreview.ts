/**
 * 既存軽量GLB（筋肉1メッシュ + 皮膚1メッシュ）の試用ビューア。
 *
 * - 配布 GLB の node transform と `_PART` 頂点属性をそのまま使う。
 * - OBJ 用の MODEL_ROOT_ROTATION_X（Z 上 → Y 上）は適用しない。
 *   配布物は既に Y 上なので、前後左右だけ既存 UI の向きに合わせて Y 回転する。
 * - 筋肉と皮膚は同じ root 配下に置き、共通の剛体変換だけを与える。
 * - 可視部位は index を組み立てて 1 primitive のまま描画し、選択/注目は
 *   共有 position/normal を使う overlay 2 枚で色分けする。
 * - 描画は状態変更時にだけ予約する（静止中は RAF を回さない）。
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { computeFitTarget, unionBoxes, viewDirectionVector } from './cameraFit'
import type { ViewDirection } from './anatomicalDirections'
import { isHideGesture, isWithinClickThreshold } from './hideGesture'
import {
  PREVIEW_LAYER_FILES,
  buildPartIndexTable,
  buildTriangleLabels,
  inspectLabels,
  partLabelAt,
  unionPartBounds,
  type PartLabelAttribute,
  type PreviewLayerId,
  type PreviewManifest,
  type PreviewPart,
} from './lightweightParts'
import {
  buildPreviewRenderPlan,
  clonePreviewDisplayState,
  createDefaultPreviewDisplayState,
  previewPlanSignature,
  resolvePreviewColorRole,
  selectOverlayLabels,
  type PreviewDisplayState,
  type PreviewRenderPlan,
} from './previewDisplayState'
import {
  PREVIEW_DETAIL_TARGET,
  compareBounds,
  findDetailTargetPart,
  loadDetailMesh,
} from './previewDetail'
import { createRenderScheduler } from './renderScheduler'

export type PreviewLayerState = 'idle' | 'loading' | 'ready' | 'error'

export interface PreviewLayerStatus {
  state: PreviewLayerState
  message?: string
  vertices: number
  triangles: number
}

export type PreviewDetailState = 'idle' | 'loading' | 'ready' | 'error' | 'deferred'

export interface PreviewDetailStatus {
  /** 詳細表示の対象ラベル。parts.json に対象が無い場合は null。 */
  label: number | null
  state: PreviewDetailState
  message?: string
  triangles: number
  /** 低詳細 bounds との差（mm）。表示成功時のみ。 */
  boundsDiffMm: number | null
}

export interface PreviewStatus {
  phase: 'loading' | 'ready' | 'partial' | 'error'
  layers: Record<PreviewLayerId, PreviewLayerStatus>
  drawCalls: number
  renderedTriangles: number
  detail: PreviewDetailStatus
}

export interface PreviewSelection {
  part: PreviewPart
  triangleCount: number
}

/** Shift＋クリックで受け取る非表示要求。viewer は状態を書き換えず App に判断を委ねる。 */
export interface PreviewHideRequest {
  label: number
}

export interface PreviewRenderStats {
  requests: number
  frames: number
}

export interface LightweightPreviewOptions {
  container: HTMLElement
  manifest: PreviewManifest
  /** マウント時の表示状態。作成直後から皮膚設定と初期表示を一致させる。 */
  display?: PreviewDisplayState
  onStatusChange: (status: PreviewStatus) => void
  onSelectionChange: (selection: PreviewSelection | null) => void
  /** 可視の筋肉を隠す要求。皮膚・overlay は対象にしない。 */
  onHideRequest?: (request: PreviewHideRequest) => void
  onNotice?: (message: string) => void
}

export interface LightweightPreviewHandle {
  applyDisplayState: (state: PreviewDisplayState) => void
  fitFocus: () => void
  fitPart: (label: number) => void
  fitAll: (options?: { direction?: ViewDirection; animate?: boolean }) => void
  setViewDirection: (direction: ViewDirection) => void
  retryLayer: (layer: PreviewLayerId) => void
  retryDetail: () => void
  getStats: () => { drawCalls: number; triangles: number }
  getRenderStats: () => PreviewRenderStats
  /** 解放漏れの傾向を測るためのリソース数（検証用）。 */
  getResourceInfo: () => { geometries: number; textures: number; meshes: number }
  dispose: () => void
}

interface DynamicIndex {
  attribute: THREE.BufferAttribute
  data: Uint32Array
}

interface LayerRuntime {
  root: THREE.Object3D
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  material: THREE.Material
  originalIndex: THREE.BufferAttribute | null
  partAttribute: PartLabelAttribute | null
  /** ラベルごとの頂点 index。可視集合の index を組み立てる材料。 */
  partIndexTable: Map<number, Uint32Array>
  partTriangleCounts: Map<number, number>
  /** 可視集合を書き込む固定容量バッファ。描画数は drawRange で絞る。 */
  displayIndex: DynamicIndex | null
  vertices: number
  triangles: number
}

interface OverlayRuntime {
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
  index: DynamicIndex | null
}

interface DetailRuntime {
  label: number
  mesh: THREE.Mesh
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
}

const BACKGROUND_COLOR = 0x11161d
const CAMERA_FOV = 40
const CAMERA_NEAR = 1
const CAMERA_FAR = 20000
const PIXEL_RATIO_LIMIT = 1.5
const DRAG_THRESHOLD_PX = 5
const INITIAL_FIT_PADDING = 1.25
const CAMERA_TWEEN_MS = 420
const STATUS_PUBLISH_INTERVAL_MS = 500
const DEFAULT_VIEW: ViewDirection = 'front'
const MUSCLE_COLOR = 0xa9504a
const SELECTED_COLOR = 0xffd166
const FOCUS_COLOR = 0x59b0ff
const SKIN_COLOR = 0x9fb0c0
/** 詳細OBJと低詳細GLBの bounds 差がこれを超えたら通知する（簡略化の想定誤差）。 */
const BOUNDS_DIFF_NOTICE_MM = 5

/** 配布物は x=右, y=上, z=後。既存 UI の「前 = +Z」に合わせて 180° 回す。 */
const PREVIEW_ROOT_ROTATION_Y = Math.PI

function createDynamicIndex(capacity: number): DynamicIndex {
  const data = new Uint32Array(Math.max(3, capacity))
  const attribute = new THREE.BufferAttribute(data, 1)
  attribute.setUsage(THREE.DynamicDrawUsage)
  return { attribute, data }
}

function ensureDynamicIndex(current: DynamicIndex | null, required: number): DynamicIndex {
  if (current && current.data.length >= required) return current
  return createDynamicIndex(Math.max(required, current ? current.data.length * 2 : 0))
}

/** 書き込んだ範囲だけを GPU へ送る。 */
function flushDynamicIndex(target: DynamicIndex, cursor: number): void {
  const { attribute } = target
  attribute.clearUpdateRanges()
  if (cursor > 0) attribute.addUpdateRange(0, cursor)
  attribute.needsUpdate = true
}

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

  const muscleParts = manifest.layers.muscles.parts
  const allLabels = muscleParts.map((part) => part.label)
  const detailTargetLabel = findDetailTargetPart(muscleParts)?.label ?? null

  const layerStatus: Record<PreviewLayerId, PreviewLayerStatus> = {
    muscles: { state: 'idle', vertices: 0, triangles: 0 },
    skin: { state: 'idle', vertices: 0, triangles: 0 },
  }
  const runtimes: Partial<Record<PreviewLayerId, LayerRuntime>> = {}
  const controllers: Partial<Record<PreviewLayerId, AbortController>> = {}
  const loadTokens: Record<PreviewLayerId, number> = { muscles: 0, skin: 0 }

  let display: PreviewDisplayState = clonePreviewDisplayState(
    options.display ?? createDefaultPreviewDisplayState(),
  )
  let currentPlan: PreviewRenderPlan = buildPreviewRenderPlan(allLabels, display)
  let currentPlanSignature = ''

  let focusOverlay: OverlayRuntime | null = null
  let selectionOverlay: OverlayRuntime | null = null

  let detailRuntime: DetailRuntime | null = null
  let detailStatus: PreviewDetailStatus = {
    label: detailTargetLabel,
    state: detailTargetLabel === null ? 'error' : 'idle',
    message:
      detailTargetLabel === null
        ? '左小胸筋（FMA13376）が parts.json に見つからないため詳細表示を無効にしました。'
        : undefined,
    triangles: 0,
    boundsDiffMm: null,
  }
  let detailGeneration = 0
  let detailController: AbortController | null = null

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

  // --- status ---------------------------------------------------------------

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
      detail: { ...detailStatus },
    }
  }

  function publishStatus(): void {
    options.onStatusChange(snapshotStatus())
  }

  function setDetailStatus(next: Partial<PreviewDetailStatus>): void {
    detailStatus = { ...detailStatus, ...next }
    emitStatus()
    publishStatus()
    requestRender()
  }

  // --- render scheduling ----------------------------------------------------

  function requestRender(): void {
    scheduler.request()
  }

  const scheduler = createRenderScheduler({
    raf: (callback) => requestAnimationFrame(callback),
    cancelRaf: (handle) => cancelAnimationFrame(handle),
    canRender: () => !disposed && document.visibilityState !== 'hidden',
    onFrame: (now) => renderFrame(now),
  })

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

  /** 1 フレーム描画する。true を返すと継続予約（補間・damping 中）。 */
  function renderFrame(now: number): boolean {
    let keepRendering = false

    if (cameraTween) {
      const progress = Math.min(1, (now - cameraTween.start) / cameraTween.duration)
      const eased = progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2
      camera.position.lerpVectors(cameraTween.from, cameraTween.to, eased)
      controls.target.lerpVectors(cameraTween.fromTarget, cameraTween.toTarget, eased)
      if (progress >= 1) cameraTween = null
      else keepRendering = true
    }

    // 戻り値は「camera が変化したか」。damping が収束したら false になり予約を止める。
    if (controls.update()) keepRendering = true

    renderer.render(scene, camera)

    const info = renderer.info.render
    if (info.calls !== lastStats.drawCalls || info.triangles !== lastStats.triangles) {
      lastStats = { drawCalls: info.calls, triangles: info.triangles }
      statsDirty = true
    }
    if (statusDirty || (statsDirty && now - lastStatsPublish >= STATUS_PUBLISH_INTERVAL_MS)) {
      statusDirty = false
      statsDirty = false
      lastStatsPublish = now
      publishStatus()
    }
    return keepRendering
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
      requestRender()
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
    requestRender()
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

  // --- visibility / color ---------------------------------------------------

  function composeIndex(
    table: Map<number, Uint32Array>,
    labels: readonly number[],
    target: DynamicIndex,
  ): number {
    let cursor = 0
    for (const label of labels) {
      const source = table.get(label)
      if (!source || source.length === 0) continue
      target.data.set(source, cursor)
      cursor += source.length
    }
    return cursor
  }

  function applyMuscleIndex(plan: PreviewRenderPlan): void {
    const runtime = runtimes.muscles
    if (!runtime?.displayIndex) return
    const cursor = composeIndex(runtime.partIndexTable, plan.visibleLabels, runtime.displayIndex)
    flushDynamicIndex(runtime.displayIndex, cursor)
    runtime.geometry.setDrawRange(0, cursor)
    runtime.geometry.boundingSphere = null
    runtime.geometry.boundingBox = null
  }

  function createOverlay(geometry: THREE.BufferGeometry, color: number): OverlayRuntime {
    const material = new THREE.MeshStandardMaterial({
      color,
      emissive: color === SELECTED_COLOR ? 0x4a3000 : 0x0d2a40,
      roughness: 0.5,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = 1
    mesh.frustumCulled = false
    mesh.visible = false
    return { mesh, geometry, material, index: null }
  }

  function ensureOverlays(runtime: LayerRuntime): void {
    if (focusOverlay && selectionOverlay) return
    const createShared = (color: number): OverlayRuntime => {
      const geometry = new THREE.BufferGeometry()
      const position = runtime.geometry.getAttribute('position')
      if (position) geometry.setAttribute('position', position)
      const normal = runtime.geometry.getAttribute('normal')
      if (normal) geometry.setAttribute('normal', normal)
      const overlay = createOverlay(geometry, color)
      runtime.mesh.add(overlay.mesh)
      return overlay
    }
    focusOverlay = createShared(FOCUS_COLOR)
    selectionOverlay = createShared(SELECTED_COLOR)
  }

  function disposeOverlays(): void {
    for (const overlay of [focusOverlay, selectionOverlay]) {
      if (!overlay) continue
      overlay.mesh.parent?.remove(overlay.mesh)
      overlay.geometry.dispose()
      overlay.material.dispose()
    }
    focusOverlay = null
    selectionOverlay = null
  }

  function applyOverlay(
    overlay: OverlayRuntime | null,
    runtime: LayerRuntime,
    labels: readonly number[],
  ): void {
    if (!overlay) return
    let required = 0
    for (const label of labels) required += runtime.partIndexTable.get(label)?.length ?? 0
    const index = ensureDynamicIndex(overlay.index, required)
    if (overlay.index !== index) {
      overlay.index = index
      overlay.geometry.setIndex(index.attribute)
    }
    const cursor = composeIndex(runtime.partIndexTable, labels, index)
    flushDynamicIndex(index, cursor)
    overlay.geometry.setDrawRange(0, cursor)
    overlay.geometry.boundingSphere = null
    overlay.geometry.boundingBox = null
    overlay.mesh.visible = cursor > 0
  }

  function applyDetailStyle(plan: PreviewRenderPlan): void {
    if (!detailRuntime) return
    const visible = plan.detailLabel === detailRuntime.label
    detailRuntime.mesh.visible = visible
    if (!visible) return
    const role = resolvePreviewColorRole(detailRuntime.label, plan)
    const color = role === 'selected' ? SELECTED_COLOR : role === 'focus' ? FOCUS_COLOR : MUSCLE_COLOR
    detailRuntime.material.color.setHex(color)
    detailRuntime.material.emissive.setHex(
      role === 'selected' ? 0x3a2600 : role === 'focus' ? 0x0d2a40 : 0x000000,
    )
  }

  /** 表示状態から可視 index・overlay・詳細実体を同期する。計画が同じなら書き換えない。 */
  function applyRenderPlan(): void {
    const plan = buildPreviewRenderPlan(allLabels, display, detailRuntime?.label ?? null)
    const detailRole =
      plan.detailLabel !== null ? resolvePreviewColorRole(plan.detailLabel, plan) : null
    const signature = previewPlanSignature(plan, detailRole)
    if (signature === currentPlanSignature) {
      applyDetailStyle(plan)
      return
    }
    currentPlanSignature = signature
    currentPlan = plan

    const runtime = runtimes.muscles
    if (runtime) {
      ensureOverlays(runtime)
      applyMuscleIndex(plan)
      const overlayLabels = selectOverlayLabels(plan)
      applyOverlay(focusOverlay, runtime, overlayLabels.focus)
      applyOverlay(selectionOverlay, runtime, overlayLabels.selected)
    }
    applyDetailStyle(plan)
    emitStatus()
    requestRender()
  }

  function emitSelection(): void {
    const label = currentPlan.selectedLabel
    if (label === null) {
      options.onSelectionChange(null)
      return
    }
    const part = muscleParts[label]
    const runtime = runtimes.muscles
    if (!part) {
      options.onSelectionChange(null)
      return
    }
    options.onSelectionChange({
      part,
      triangleCount: runtime?.partTriangleCounts.get(label) ?? 0,
    })
  }

  // --- picking --------------------------------------------------------------

  function pickableMeshes(): THREE.Mesh[] {
    const targets: THREE.Mesh[] = []
    const runtime = runtimes.muscles
    if (runtime && runtime.geometry.drawRange.count > 0) targets.push(runtime.mesh)
    if (detailRuntime?.mesh.visible) targets.push(detailRuntime.mesh)
    return targets
  }

  /**
   * クリック位置の最前面の筋肉ラベルを解決する。
   * `hit` は「メッシュには当たったがラベルを解決できない」場合の通知に使う。
   * 皮膚は透明ガイド、overlay は色付け専用なので選択・非表示の対象にしない。
   */
  function resolveLabelAt(event: PointerEvent): {
    label: number | null
    hit: boolean
  } {
    const runtime = runtimes.muscles
    if (!runtime || !runtime.partAttribute) return { label: null, hit: false }
    const rect = renderer.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return { label: null, hit: false }
    pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointerNdc, camera)
    const hits = raycaster.intersectObjects(pickableMeshes(), false)
    const hit = hits.find((entry) => entry.face)
    if (!hit || !hit.face) return { label: null, hit: false }
    const label =
      detailRuntime && hit.object === detailRuntime.mesh
        ? detailRuntime.label
        : partLabelAt(runtime.partAttribute, hit.face.a)
    if (!muscleParts[label]) return { label: null, hit: true }
    return { label, hit: true }
  }

  function pick(event: PointerEvent): void {
    const runtime = runtimes.muscles
    if (!runtime || !runtime.partAttribute) return
    const { label, hit } = resolveLabelAt(event)
    if (label === null) {
      options.onSelectionChange(null)
      if (hit) options.onNotice?.('クリック位置の部位ラベルを解決できませんでした。')
      return
    }
    options.onSelectionChange({
      part: muscleParts[label],
      triangleCount: runtime.partTriangleCounts.get(label) ?? 0,
    })
  }

  /** 空白への Shift＋クリックは何もしない。選択も履歴も変えない。 */
  function requestHide(event: PointerEvent): void {
    const { label } = resolveLabelAt(event)
    if (label === null) return
    options.onHideRequest?.({ label })
  }

  let press: {
    pointerId: number
    x: number
    y: number
    moved: boolean
    hideGesture: boolean
  } | null = null
  const activePointers = new Set<number>()

  function onPointerDown(event: PointerEvent): void {
    activePointers.add(event.pointerId)
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (activePointers.size > 1) {
      press = null
      return
    }
    press = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      hideGesture: isHideGesture(event),
    }
  }

  function onPointerMove(event: PointerEvent): void {
    if (activePointers.size > 0) requestRender()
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
    if (!isWithinClickThreshold({ x: current.x, y: current.y }, { x: event.clientX, y: event.clientY }))
      return
    // 離した時点でも Shift を確認する。途中で離された場合は通常選択にする。
    if (current.hideGesture && isHideGesture(event)) {
      requestHide(event)
      return
    }
    pick(event)
  }

  function onPointerCancel(event: PointerEvent): void {
    activePointers.delete(event.pointerId)
    press = null
  }

  renderer.domElement.addEventListener('pointerdown', onPointerDown)
  renderer.domElement.addEventListener('pointermove', onPointerMove)
  renderer.domElement.addEventListener('pointerup', onPointerUp)
  renderer.domElement.addEventListener('pointercancel', onPointerCancel)

  const onControlsStart = (): void => {
    cameraTween = null
    requestRender()
  }
  const onControlsEnd = (): void => requestRender()
  controls.addEventListener('start', onControlsStart)
  controls.addEventListener('end', onControlsEnd)

  // --- detail ---------------------------------------------------------------

  function disposeDetailRuntime(): void {
    if (!detailRuntime) return
    detailRuntime.mesh.parent?.remove(detailRuntime.mesh)
    detailRuntime.geometry.dispose()
    detailRuntime.material.dispose()
    detailRuntime = null
    currentPlanSignature = ''
  }

  function cancelDetailLoad(): void {
    detailGeneration += 1
    detailController?.abort()
    detailController = null
  }

  function syncDetail(): void {
    const label = detailTargetLabel
    if (label === null) return
    if (!display.detailRequested) {
      cancelDetailLoad()
      disposeDetailRuntime()
      if (detailStatus.state !== 'idle') {
        setDetailStatus({ state: 'idle', message: undefined, triangles: 0, boundsDiffMm: null })
      }
      return
    }
    if (display.hiddenLabels.includes(label)) {
      // 読み込み中なら中断する。読み込み済みなら保持したまま非表示にする（復帰時に再取得しない）。
      cancelDetailLoad()
      if (detailRuntime) {
        if (detailStatus.state !== 'ready') setDetailStatus({ state: 'ready', message: undefined })
        applyRenderPlan()
        return
      }
      disposeDetailRuntime()
      if (detailStatus.state !== 'deferred') {
        setDetailStatus({
          state: 'deferred',
          message: '左小胸筋は非表示です。一覧で復帰させると詳細を読み込みます。',
          triangles: 0,
          boundsDiffMm: null,
        })
      }
      return
    }
    if (detailRuntime) {
      if (detailStatus.state !== 'ready') setDetailStatus({ state: 'ready', message: undefined })
      return
    }
    if (detailStatus.state === 'loading' || detailStatus.state === 'error') return
    void startDetailLoad(label)
  }

  async function startDetailLoad(label: number): Promise<void> {
    const generation = detailGeneration + 1
    detailGeneration = generation
    const controller = new AbortController()
    detailController = controller
    setDetailStatus({
      label,
      state: 'loading',
      message: undefined,
      triangles: 0,
      boundsDiffMm: null,
    })

    try {
      const url = `${import.meta.env.BASE_URL}${PREVIEW_DETAIL_TARGET.url}`
      const { mesh, bounds } = await loadDetailMesh(url, controller.signal)
      if (disposed || generation !== detailGeneration) return

      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3))
      if (mesh.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3))
      else geometry.computeVertexNormals()
      geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1))
      geometry.computeBoundingSphere()
      const material = new THREE.MeshStandardMaterial({
        color: MUSCLE_COLOR,
        roughness: 0.72,
        metalness: 0.05,
      })
      const detailMesh = new THREE.Mesh(geometry, material)
      detailMesh.name = 'preview-detail'
      modelRoot.add(detailMesh)
      detailRuntime = { label, mesh: detailMesh, geometry, material }

      const part = muscleParts[label]
      const comparison = part ? compareBounds(bounds, { min: part.min, max: part.max }) : null
      setDetailStatus({
        state: 'ready',
        triangles: mesh.triangleCount,
        boundsDiffMm: comparison?.maxBoundDiffMm ?? null,
      })
      if (comparison && comparison.maxBoundDiffMm > BOUNDS_DIFF_NOTICE_MM) {
        options.onNotice?.(
          `詳細モデルと低詳細の外形差が ${comparison.maxBoundDiffMm.toFixed(1)} mm あります。簡略化による差か確認してください。`,
        )
      }
      applyRenderPlan()
    } catch (error) {
      if (disposed || controller.signal.aborted || generation !== detailGeneration) return
      const message = error instanceof Error ? error.message : String(error)
      setDetailStatus({ state: 'error', message })
      applyRenderPlan()
    } finally {
      if (detailController === controller) detailController = null
    }
  }

  function retryDetail(): void {
    if (disposed || detailStatus.state !== 'error') return
    detailGeneration += 1
    setDetailStatus({ state: 'idle', message: undefined })
    syncDetail()
  }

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
    runtime.root.parent?.remove(runtime.root)
    disposeObject(runtime.root)
  }

  function setLayerState(layer: PreviewLayerId, status: PreviewLayerStatus): void {
    layerStatus[layer] = status
    emitStatus()
    publishStatus()
    requestRender()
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
    if (!runtime.originalIndex) throw new Error('筋肉メッシュに index がありません')

    const original = runtime.originalIndex.array
    const { triangleLabels, mismatchedTriangles } = buildTriangleLabels(original, labels)
    const range = inspectLabels(triangleLabels)
    if (range.max >= muscleParts.length || range.min < 0) {
      throw new Error(
        `部位ラベル（${range.min}〜${range.max}）が parts.json の件数 ${muscleParts.length} と一致しません`,
      )
    }
    runtime.partIndexTable = buildPartIndexTable(original, triangleLabels)
    const counts = new Map<number, number>()
    for (const [label, indices] of runtime.partIndexTable) counts.set(label, indices.length / 3)
    runtime.partTriangleCounts = counts
    runtime.displayIndex = createDynamicIndex(original.length)
    runtime.geometry.setIndex(runtime.displayIndex.attribute)
    if (mismatchedTriangles > 0) {
      options.onNotice?.(
        `三角形内で部位ラベルが一致しない箇所が ${mismatchedTriangles} 件あります。先頭頂点のラベルを使います。`,
      )
    }
    warnIfBoundsDiffer(runtime)
  }

  /** parts.json の min/max が GLB の実頂点と同じ frame にあるかを確認する。 */
  function warnIfBoundsDiffer(runtime: LayerRuntime): void {
    const declared = unionPartBounds(muscleParts)
    if (!declared) return
    const positions = runtime.geometry.getAttribute('position')
    const index = runtime.originalIndex
    if (!positions || !index) return
    const toManifestFrame = new THREE.Matrix4()
      .copy(modelRoot.matrixWorld)
      .invert()
      .multiply(runtime.mesh.matrixWorld)
    const actual = new THREE.Box3()
    const point = new THREE.Vector3()
    const step = Math.max(1, Math.floor(index.count / 20000))
    for (let i = 0; i < index.count; i += step) {
      point
        .fromBufferAttribute(positions as THREE.BufferAttribute, index.getX(i))
        .applyMatrix4(toManifestFrame)
      actual.expandByPoint(point)
    }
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
    if (layer === 'muscles') {
      // overlay は筋肉メッシュの子なので、先に所有権を放棄してから破棄する。
      disposeOverlays()
      currentPlanSignature = ''
    }

    setLayerState(layer, {
      ...layerStatus[layer],
      state: 'loading',
      message: undefined,
      triangles: 0,
      vertices: 0,
    })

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
      if (layer === 'muscles') {
        if (initialFitPending) {
          initialFitPending = false
          fitAll({ direction: DEFAULT_VIEW, animate: false })
        }
        applyRenderPlan()
        emitSelection()
        if (detailStatus.state === 'deferred') syncDetail()
      }
    } catch (error) {
      if (disposed || controller.signal.aborted || token !== loadTokens[layer]) return
      const message = error instanceof Error ? error.message : String(error)
      setLayerState(layer, {
        state: 'error',
        message,
        triangles: 0,
        vertices: 0,
      })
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
            opacity: display.skinOpacity,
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
      partAttribute: partAttribute ?? null,
      partIndexTable: new Map(),
      partTriangleCounts: new Map(),
      displayIndex: null,
      vertices: partAttribute?.count ?? geometry.getAttribute('position')?.count ?? 0,
      triangles: index ? Math.floor(index.count / 3) : 0,
    }
  }

  function applyLayerSettings(layer: PreviewLayerId, runtime: LayerRuntime): void {
    if (layer !== 'skin') return
    runtime.mesh.visible = display.skinVisible
    const material = runtime.material as THREE.MeshStandardMaterial
    material.opacity = display.skinOpacity
    material.transparent = display.skinOpacity < 1
    material.depthWrite = display.skinOpacity >= 1
    material.needsUpdate = true
  }

  // --- public setters -------------------------------------------------------

  function applyDisplayState(next: PreviewDisplayState): void {
    if (disposed) return
    const previous = display
    display = clonePreviewDisplayState(next)

    if (previous.skinVisible !== display.skinVisible || previous.skinOpacity !== display.skinOpacity) {
      const runtime = runtimes.skin
      if (runtime) applyLayerSettings('skin', runtime)
    }
    applyRenderPlan()
    if (previous.selectedLabel !== display.selectedLabel) emitSelection()
    syncDetail()
    requestRender()
  }

  function fitFocus(): void {
    const boxes: THREE.Box3[] = []
    for (const label of currentPlan.focusLabels) {
      const part = muscleParts[label]
      if (part) boxes.push(boxOfPart(part))
    }
    const box = unionBoxes(boxes)
    if (!box) {
      options.onNotice?.('注目部位が可視にありません。非表示を戻すか注目へ追加してください。')
      return
    }
    fitBox(box, 'current', true)
  }

  function fitPart(label: number): void {
    const part = muscleParts[label]
    if (!part) return
    if (!currentPlan.visibleLabels.includes(label) && currentPlan.detailLabel !== label) {
      options.onNotice?.('この部位は非表示のため、視点を移動できません。')
      return
    }
    fitBox(boxOfPart(part), 'current', true)
  }

  function retryLayer(layer: PreviewLayerId): void {
    if (disposed) return
    void loadLayer(layer)
  }

  function getStats(): { drawCalls: number; triangles: number } {
    return { ...lastStats }
  }

  function getRenderStats(): PreviewRenderStats {
    return scheduler.stats()
  }

  function getResourceInfo(): { geometries: number; textures: number; meshes: number } {
    let meshes = 0
    modelRoot.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) meshes += 1
    })
    return {
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      meshes,
    }
  }

  // --- resize / visibility --------------------------------------------------

  let resizeObserver: ResizeObserver | null = null
  const onWindowResize = (): void => {
    applySize()
    requestRender()
  }
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      scheduler.cancel()
      return
    }
    // 長時間離脱していた補間は、経過時間に引きずられないよう打ち切る。
    if (cameraTween && performance.now() - cameraTween.start >= cameraTween.duration) {
      camera.position.copy(cameraTween.to)
      controls.target.copy(cameraTween.toTarget)
      cameraTween = null
    }
    requestRender()
  }

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      applySize()
      requestRender()
    })
    resizeObserver.observe(container)
  }
  window.addEventListener('resize', onWindowResize)
  document.addEventListener('visibilitychange', onVisibilityChange)

  applySize()
  applyRenderPlan()
  publishStatus()
  requestRender()

  void loadLayer('muscles')
  void loadLayer('skin')
  syncDetail()

  function dispose(): void {
    if (disposed) return
    disposed = true
    for (const controller of Object.values(controllers)) controller?.abort()
    cancelDetailLoad()
    disposeDetailRuntime()
    disposeOverlays()
    scheduler.dispose()
    resizeObserver?.disconnect()
    window.removeEventListener('resize', onWindowResize)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    renderer.domElement.removeEventListener('pointerdown', onPointerDown)
    renderer.domElement.removeEventListener('pointermove', onPointerMove)
    renderer.domElement.removeEventListener('pointerup', onPointerUp)
    renderer.domElement.removeEventListener('pointercancel', onPointerCancel)
    controls.removeEventListener('start', onControlsStart)
    controls.removeEventListener('end', onControlsEnd)
    controls.dispose()
    for (const runtime of Object.values(runtimes)) {
      if (runtime) disposeRuntime(runtime)
    }
    renderer.dispose()
    renderer.domElement.remove()
    scene.clear()
  }

  return {
    applyDisplayState,
    fitFocus,
    fitPart,
    fitAll,
    setViewDirection,
    retryLayer,
    retryDetail,
    getStats,
    getRenderStats,
    getResourceInfo,
    dispose,
  }
}
