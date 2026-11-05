import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import type { AtlasCatalog, ConceptRecord, ElementRecord, SystemId } from './anatomyModels'
import { resolveModelUrl } from './anatomyModels'
import type { LoadQueue } from './atlasLoader'
import { createLoadQueue } from './atlasLoader'
import type { DisplayState, ElementStyle } from './displayState'
import { cloneDisplayState, collectLoadPlan, resolveElementStyle } from './displayState'
import { computeFitTarget, unionBoxes, viewDirectionVector } from './cameraFit'
import { MODEL_ROOT_ROTATION_X, type ViewDirection } from './anatomicalDirections'
import { isHideGesture, isWithinClickThreshold } from './hideGesture'

export type ViewerPhase = 'loading' | 'partial' | 'ready' | 'error'

export interface SystemProgress {
  total: number
  loaded: number
  failed: number
  queued: number
}

export interface ViewerStatus {
  phase: ViewerPhase
  counts: Record<SystemId, SystemProgress>
}

export interface ViewerSelection {
  elementId: string
  concepts: ConceptRecord[]
  systemIds: SystemId[]
  vertexCount: number
  triangleCount: number
}

/** Shift＋クリックで受け取る非表示要求。概念の解決は App が行う。 */
export interface ViewerHideRequest {
  elementId: string
}

export interface AnatomyViewerOptions {
  container: HTMLElement
  catalog: AtlasCatalog
  displayState: DisplayState
  onStatusChange: (status: ViewerStatus) => void
  onSelectionChange: (selection: ViewerSelection | null) => void
  /** 可視 ELEMENT のうち最前面のものを隠す要求。 */
  onHideRequest?: (request: ViewerHideRequest) => void
  onNotice?: (message: string) => void
}

export interface FitOptions {
  direction?: ViewDirection
  animate?: boolean
}

export interface AnatomyViewerHandle {
  setDisplayState: (state: DisplayState) => void
  fitToConcepts: (conceptIds: string[], options?: FitOptions) => void
  fitAllVisible: (options?: FitOptions) => void
  resetView: () => void
  setViewDirection: (direction: ViewDirection) => void
  retryFailed: () => void
  dispose: () => void
}

interface ElementRuntime {
  record: ElementRecord
  object: THREE.Group
  meshes: THREE.Mesh[]
  material: THREE.MeshStandardMaterial
  bounds: THREE.Box3
  style: ElementStyle
}

const BACKGROUND_COLOR = 0x11161d
const DRAG_THRESHOLD_PX = 5
const PIXEL_RATIO_LIMIT = 2
const CAMERA_FOV = 40
const CAMERA_ANIMATION_MS = 500
const INITIAL_FIT_DELAY_MS = 400
const STATUS_DEBOUNCE_MS = 80
const DEFAULT_VIEW = new THREE.Vector3(0.45, 0.24, 1).normalize()

const HIDDEN_STYLE: ElementStyle = {
  visible: false,
  opacity: 0,
  color: 0x000000,
  transparent: false,
  depthWrite: false,
  emphasis: 'hidden',
  selected: false,
}

export function createAnatomyViewer(options: AnatomyViewerOptions): AnatomyViewerHandle {
  const { container, catalog } = options
  let disposed = false
  let displayState = cloneDisplayState(options.displayState)

  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PIXEL_RATIO_LIMIT))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.domElement.classList.add('anatomy-canvas')
  container.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(BACKGROUND_COLOR)

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 1, 20000)
  camera.position.set(700, 400, 1800)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.zoomSpeed = 0.9
  controls.panSpeed = 0.8

  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a3038, 1.35))
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.1)
  keyLight.position.set(1, 1.4, 1.1)
  scene.add(keyLight)
  const fillLight = new THREE.DirectionalLight(0x9fc2ff, 0.85)
  fillLight.position.set(-1.2, -0.4, -0.9)
  scene.add(fillLight)

  // BodyParts3D の OBJ は Z 軸が上方向のため、Y 軸上方向の Three.js に合わせて共通で回す。
  // 頂点座標は書き換えないので、全 ELEMENT の相対位置はそのまま保たれる。
  const modelRoot = new THREE.Group()
  modelRoot.rotation.x = MODEL_ROOT_ROTATION_X
  scene.add(modelRoot)

  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()
  const runtimes = new Map<string, ElementRuntime>()
  const objLoader = new OBJLoader()

  const elementsBySystem = new Map<SystemId, string[]>()
  for (const system of ['muscle', 'skeleton', 'nerve'] as SystemId[]) {
    elementsBySystem.set(
      system,
      catalog.elementIndex.filter((id) => catalog.elements[id].systemIds.includes(system)),
    )
  }

  let fitGeneration = 0
  let initialFitDone = false
  let userAdjustedCamera = false
  let userAdjustedSinceFit = false
  let lastFit: { box: THREE.Box3; direction: ViewDirection } | null = null
  let initialFitTimer = 0
  let statusTimer = 0
  let animationFrame = 0
  let cameraAnimationFrame = 0
  let previouslyWanted = new Set<string>()

  const nextFrame = () =>
    new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 40)
      requestAnimationFrame(() => {
        window.clearTimeout(timer)
        resolve()
      })
    })

  const queue: LoadQueue = createLoadQueue<THREE.Group>({
    concurrency: 4,
    load: async (elementId, signal) => {
      const record = catalog.elements[elementId]
      const response = await fetch(resolveModelUrl(record), { signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const text = await response.text()
      if (!text.trim()) throw new Error('空の OBJ ファイルです')
      return objLoader.parse(text)
    },
    onLoaded: (elementId, object) => {
      registerElement(elementId, object)
    },
    onProgress: () => {
      scheduleStatus()
      scheduleInitialFit()
    },
    yieldBetweenLoads: nextFrame,
  })

  const activePointers = new Set<number>()
  let press: {
    pointerId: number
    x: number
    y: number
    moved: boolean
    hideGesture: boolean
  } | null = null

  function prefersReducedMotion(): boolean {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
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

  function registerElement(elementId: string, object: THREE.Group): void {
    if (disposed) return
    const record = catalog.elements[elementId]
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.05,
      side: THREE.FrontSide,
    })
    const meshes: THREE.Mesh[] = []
    object.traverse((child) => {
      const mesh = child as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.material = material
      mesh.userData.elementId = elementId
      meshes.push(mesh)
    })
    modelRoot.add(object)
    modelRoot.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(object)
    const runtime: ElementRuntime = {
      record,
      object,
      meshes,
      material,
      bounds,
      style: HIDDEN_STYLE,
    }
    runtimes.set(elementId, runtime)
    applyRuntimeStyle(runtime)
  }

  function applyRuntimeStyle(runtime: ElementRuntime): void {
    const style = resolveElementStyle(runtime.record, catalog.concepts, displayState)
    runtime.style = style
    runtime.object.visible = style.visible
    for (const mesh of runtime.meshes) mesh.visible = style.visible

    const material = runtime.material
    if (material.color.getHex() !== style.color) material.color.setHex(style.color)
    if (material.opacity !== style.opacity) material.opacity = style.opacity
    if (material.transparent !== style.transparent) {
      material.transparent = style.transparent
      material.needsUpdate = true
    }
    if (material.depthWrite !== style.depthWrite) material.depthWrite = style.depthWrite
  }

  function applyAllStyles(): void {
    for (const runtime of runtimes.values()) applyRuntimeStyle(runtime)
  }

  function visibleElementIds(): string[] {
    return collectLoadPlan(catalog, displayState).map((entry) => entry.elementId)
  }

  function syncQueue(): void {
    const plan = collectLoadPlan(catalog, displayState)
    const wanted = new Set(plan.map((entry) => entry.elementId))
    const stale = [...previouslyWanted].filter((id) => !wanted.has(id))
    if (stale.length > 0) queue.cancel(stale)
    previouslyWanted = wanted

    const byPriority = new Map<number, string[]>()
    for (const entry of plan) {
      if (!byPriority.has(entry.priority)) byPriority.set(entry.priority, [])
      byPriority.get(entry.priority)?.push(entry.elementId)
    }
    for (const [priority, ids] of [...byPriority.entries()].sort((a, b) => a[0] - b[0])) {
      queue.request(ids, priority)
    }
  }

  function scheduleStatus(): void {
    if (disposed) return
    window.clearTimeout(statusTimer)
    statusTimer = window.setTimeout(() => {
      if (!disposed) emitStatus()
    }, STATUS_DEBOUNCE_MS)
  }

  function emitStatus(): void {
    const systems: SystemId[] = ['muscle', 'skeleton', 'nerve']
    const counts = {} as Record<SystemId, SystemProgress>
    let requiredTotal = 0
    let requiredLoaded = 0
    let requiredFailed = 0
    for (const system of systems) {
      const elementIds = elementsBySystem.get(system) ?? []
      let loaded = 0
      let failed = 0
      for (const id of elementIds) {
        if (runtimes.has(id)) loaded += 1
        else if (queue.isFailed(id)) failed += 1
      }
      counts[system] = {
        total: elementIds.length,
        loaded,
        failed,
        queued: Math.max(0, elementIds.length - loaded - failed),
      }
      if (displayState.systems[system].enabled) {
        requiredTotal += elementIds.length
        requiredLoaded += loaded
        requiredFailed += failed
      }
    }

    let phase: ViewerPhase
    if (requiredFailed > 0) phase = requiredLoaded > 0 ? 'partial' : 'error'
    else if (requiredTotal === 0 || requiredLoaded >= requiredTotal) phase = 'ready'
    else phase = 'loading'

    options.onStatusChange({ phase, counts })
  }

  function scheduleInitialFit(): void {
    if (initialFitDone || userAdjustedCamera || disposed) return
    window.clearTimeout(initialFitTimer)
    initialFitTimer = window.setTimeout(() => {
      if (initialFitDone || userAdjustedCamera || disposed) return
      const ids = [...runtimes.keys()].filter((id) => runtimes.get(id)?.style.visible)
      if (ids.length === 0) return
      initialFitDone = true
      fitToElements(ids, 'current', false, DEFAULT_VIEW)
    }, INITIAL_FIT_DELAY_MS)
  }

  /** カタログの元座標 bounds（Z 上）を modelRoot 回転後の world 座標へ変換する。 */
  function boxFromCatalogBounds(elementId: string): THREE.Box3 | null {
    const values = catalog.bounds[elementId]
    if (!values || values.length !== 6) return null
    const [minX, minY, minZ, maxX, maxY, maxZ] = values
    if (![minX, minY, minZ, maxX, maxY, maxZ].every(Number.isFinite)) return null
    return new THREE.Box3(
      new THREE.Vector3(minX, minZ, -maxY),
      new THREE.Vector3(maxX, maxZ, -minY),
    )
  }

  /**
   * 読み込み完了を待たずに、カタログの bounds から全身の初期構図を決める。
   * 各ファイル完了でカメラを動かさないための初期化。
   */
  function fitInitialFromCatalog(): void {
    const boxes = visibleElementIds()
      .map((id) => boxFromCatalogBounds(id))
      .filter((box): box is THREE.Box3 => box !== null)
    const box = unionBoxes(boxes)
    if (!box) return
    initialFitDone = true
    applyFit(box, 'current', false, DEFAULT_VIEW)
  }

  function applyFit(box: THREE.Box3, direction: ViewDirection, animate: boolean, customVector?: THREE.Vector3): void {
    const target = computeFitTarget(box, camera.fov, currentAspect())
    if (!target) return
    const offset = camera.position.clone().sub(controls.target)
    const directionVector =
      direction === 'current' && customVector
        ? customVector.clone().normalize()
        : viewDirectionVector(direction, offset)
    const position = target.center.clone().addScaledVector(directionVector, target.distance)

    camera.near = Math.max(target.radius * 0.02, 0.05)
    camera.far = Math.max(target.distance + target.radius * 8, camera.near * 200)
    camera.updateProjectionMatrix()
    controls.minDistance = Math.max(target.radius * 0.05, camera.near * 2)
    controls.maxDistance = Math.max(target.distance * 4, target.radius * 14)

    lastFit = { box: box.clone(), direction }
    userAdjustedSinceFit = false

    if (animate && !prefersReducedMotion()) animateCamera(position, target.center)
    else {
      camera.position.copy(position)
      controls.target.copy(target.center)
      controls.update()
    }
  }

  function animateCamera(position: THREE.Vector3, target: THREE.Vector3): void {
    cancelCameraAnimation()
    const startPosition = camera.position.clone()
    const startTarget = controls.target.clone()
    const startedAt = performance.now()
    const step = (now: number) => {
      if (disposed) return
      const t = Math.min(1, (now - startedAt) / CAMERA_ANIMATION_MS)
      const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
      camera.position.lerpVectors(startPosition, position, eased)
      controls.target.lerpVectors(startTarget, target, eased)
      controls.update()
      if (t < 1) cameraAnimationFrame = requestAnimationFrame(step)
    }
    cameraAnimationFrame = requestAnimationFrame(step)
  }

  function cancelCameraAnimation(): void {
    if (cameraAnimationFrame) cancelAnimationFrame(cameraAnimationFrame)
    cameraAnimationFrame = 0
  }

  async function waitForElements(ids: string[]): Promise<void> {
    while (!disposed && ids.some((id) => !runtimes.has(id) && !queue.isFailed(id))) {
      await nextFrame()
    }
  }

  async function fitToElements(
    elementIds: string[],
    direction: ViewDirection,
    animate: boolean,
    customVector?: THREE.Vector3,
  ): Promise<void> {
    const generation = (fitGeneration += 1)
    const missing = elementIds.filter(
      (id) => catalog.elements[id] && !runtimes.has(id) && !queue.isFailed(id),
    )
    if (missing.length > 0) {
      queue.request(missing, 0)
      await waitForElements(missing)
    }
    if (disposed || generation !== fitGeneration) return

    const failed = elementIds.filter((id) => !runtimes.has(id))
    if (failed.length > 0) {
      options.onNotice?.(
        `対象のうち ${failed.length} 件を読み込めないため、読み込めた範囲に合わせます。`,
      )
    }
    const boxes = elementIds
      .map((id) => runtimes.get(id)?.bounds)
      .filter((box): box is THREE.Box3 => Boolean(box))
    const box = unionBoxes(boxes)
    if (!box) {
      options.onNotice?.('対象が未読み込みのためカメラを移動できません。')
      return
    }
    applyFit(box, direction, animate, customVector)
  }

  /**
   * クリック位置で当たった ELEMENT を返す。
   * `preferOpaque` は通常選択用（薄い筋肉より不透明な筋肉を優先する既存規則）。
   * 非表示要求では最前面の可視 hit をそのまま使う。
   */
  function elementIdAt(event: PointerEvent, preferOpaque: boolean): string | null {
    const rect = renderer.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointerNdc, camera)

    const candidates: THREE.Mesh[] = []
    for (const runtime of runtimes.values()) {
      if (!runtime.style.visible) continue
      for (const mesh of runtime.meshes) candidates.push(mesh)
    }
    if (candidates.length === 0) return null
    const hits = raycaster.intersectObjects(candidates, false)
    const target = preferOpaque
      ? (hits.find((hit) => {
          const id = (hit.object as THREE.Mesh).userData.elementId as string | undefined
          return id ? runtimes.get(id)?.style.emphasis !== 'dimmed' : false
        }) ?? hits[0])
      : hits[0]
    if (!target) return null
    return ((target.object as THREE.Mesh).userData.elementId as string | undefined) ?? null
  }

  function pick(event: PointerEvent): void {
    if (runtimes.size === 0) return
    registerSelection(elementIdAt(event, true))
  }

  /** 空白への Shift＋クリックは何もしない。奥の筋肉を推測で隠さない。 */
  function requestHide(event: PointerEvent): void {
    if (runtimes.size === 0) return
    const elementId = elementIdAt(event, false)
    if (!elementId) return
    options.onHideRequest?.({ elementId })
  }

  function registerSelection(elementId: string | null): void {
    const nextId = elementId && runtimes.has(elementId) ? elementId : null
    displayState.selectedElementId = nextId
    applyAllStyles()
    if (!nextId) {
      options.onSelectionChange(null)
      return
    }
    const runtime = runtimes.get(nextId)
    if (!runtime) {
      options.onSelectionChange(null)
      return
    }
    options.onSelectionChange({
      elementId: nextId,
      concepts: runtime.record.conceptIds
        .map((conceptId) => catalog.concepts[conceptId])
        .filter((concept): concept is ConceptRecord => Boolean(concept)),
      systemIds: runtime.record.systemIds,
      vertexCount: runtime.record.vertexCount,
      triangleCount: runtime.record.triangleCount,
    })
  }

  function handlePointerDown(event: PointerEvent): void {
    activePointers.add(event.pointerId)
    if (activePointers.size > 1 || event.button !== 0) {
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

  function handlePointerMove(event: PointerEvent): void {
    if (!press || press.pointerId !== event.pointerId) return
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_THRESHOLD_PX) {
      press.moved = true
    }
  }

  function endPointer(event: PointerEvent, allowPick: boolean): void {
    activePointers.delete(event.pointerId)
    const current = press
    press = null
    if (!current || current.pointerId !== event.pointerId) return
    if (!allowPick || current.moved || event.button !== 0) return
    if (
      !isWithinClickThreshold({ x: current.x, y: current.y }, { x: event.clientX, y: event.clientY })
    ) {
      return
    }
    // 離した時点でも Shift を確認する。途中で離された場合は通常選択にする。
    if (current.hideGesture && isHideGesture(event)) {
      requestHide(event)
      return
    }
    pick(event)
  }

  function handlePointerUp(event: PointerEvent): void {
    endPointer(event, true)
  }

  function handlePointerCancel(event: PointerEvent): void {
    endPointer(event, false)
  }

  const onControlStart = (): void => {
    cancelCameraAnimation()
    userAdjustedCamera = true
    userAdjustedSinceFit = true
  }
  controls.addEventListener('start', onControlStart)

  renderer.domElement.addEventListener('pointerdown', handlePointerDown)
  renderer.domElement.addEventListener('pointermove', handlePointerMove)
  renderer.domElement.addEventListener('pointerup', handlePointerUp)
  renderer.domElement.addEventListener('pointercancel', handlePointerCancel)

  const resizeObserver = new ResizeObserver(() => {
    if (disposed) return
    const resized = applySize()
    if (!resized) return
    if (lastFit && !userAdjustedSinceFit) {
      const target = computeFitTarget(lastFit.box, camera.fov, camera.aspect)
      if (target) {
        const offset = camera.position.clone().sub(controls.target)
        const directionVector = viewDirectionVector(lastFit.direction, offset)
        camera.position.copy(target.center).addScaledVector(directionVector, target.distance)
        controls.target.copy(target.center)
        controls.update()
      }
    }
  })
  resizeObserver.observe(container)

  function renderLoop(): void {
    if (disposed) return
    animationFrame = requestAnimationFrame(renderLoop)
    controls.update()
    renderer.render(scene, camera)
  }

  applySize()
  fitInitialFromCatalog()
  renderLoop()
  syncQueue()
  scheduleStatus()

  return {
    setDisplayState(next) {
      if (disposed) return
      displayState = cloneDisplayState(next)
      applyAllStyles()
      syncQueue()
      scheduleStatus()
    },
    fitToConcepts(conceptIds, fitOptions) {
      const elementIds = new Set<string>()
      for (const conceptId of conceptIds) {
        const concept = catalog.concepts[conceptId]
        if (!concept) continue
        for (const elementId of concept.elementIds) elementIds.add(elementId)
      }
      if (elementIds.size === 0) {
        options.onNotice?.('対象の部位が選択されていません。')
        return
      }
      void fitToElements(
        [...elementIds].sort(),
        fitOptions?.direction ?? 'current',
        fitOptions?.animate ?? true,
      )
    },
    fitAllVisible(fitOptions) {
      void fitToElements(
        visibleElementIds(),
        fitOptions?.direction ?? 'current',
        fitOptions?.animate ?? true,
      )
    },
    resetView() {
      userAdjustedSinceFit = false
      void fitToElements(visibleElementIds(), 'current', true, DEFAULT_VIEW)
    },
    setViewDirection(direction) {
      cancelCameraAnimation()
      const offset = camera.position.clone().sub(controls.target)
      const distance = Math.max(offset.length(), 1)
      const position = controls.target
        .clone()
        .addScaledVector(viewDirectionVector(direction, offset), distance)
      userAdjustedSinceFit = false
      if (prefersReducedMotion()) {
        camera.position.copy(position)
        controls.update()
      } else {
        animateCamera(position, controls.target.clone())
      }
      if (lastFit) lastFit = { box: lastFit.box, direction }
    },
    retryFailed() {
      if (disposed) return
      queue.retry()
      syncQueue()
      scheduleStatus()
    },
    dispose() {
      if (disposed) return
      disposed = true
      window.clearTimeout(initialFitTimer)
      window.clearTimeout(statusTimer)
      cancelCameraAnimation()
      cancelAnimationFrame(animationFrame)
      resizeObserver.disconnect()
      controls.removeEventListener('start', onControlStart)
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown)
      renderer.domElement.removeEventListener('pointermove', handlePointerMove)
      renderer.domElement.removeEventListener('pointerup', handlePointerUp)
      renderer.domElement.removeEventListener('pointercancel', handlePointerCancel)
      queue.dispose()
      for (const runtime of runtimes.values()) {
        runtime.object.traverse((child) => {
          const mesh = child as THREE.Mesh
          if (mesh.isMesh) mesh.geometry.dispose()
        })
        runtime.material.dispose()
        modelRoot.remove(runtime.object)
      }
      runtimes.clear()
      controls.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
