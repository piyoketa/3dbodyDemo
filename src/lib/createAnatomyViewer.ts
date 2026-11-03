import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import type { AnatomyModelDefinition } from './anatomyModels'

export type ViewerStatus = 'loading' | 'ready' | 'error'

export interface ViewerSelection {
  label: string
  meshName: string
  conceptId: string
  representationId: string
  elementFileId: string
}

export interface AnatomyViewerOptions {
  container: HTMLElement
  model: AnatomyModelDefinition
  onStatusChange: (status: ViewerStatus, message?: string) => void
  onSelectionChange: (selection: ViewerSelection | null) => void
}

export interface AnatomyViewerHandle {
  /** 現在の表示領域に合わせてモデルを再フィットし、選択を解除する */
  reset: () => void
  dispose: () => void
}

const BASE_COLOR = 0xd9c3ac
const HIGHLIGHT_COLOR = 0x4ea1ff
const DRAG_THRESHOLD_PX = 5
const PIXEL_RATIO_LIMIT = 2
const BACKGROUND_COLOR = 0x11161d

class ModelLoadError extends Error {}

export function createAnatomyViewer(options: AnatomyViewerOptions): AnatomyViewerHandle {
  const { container, model } = options
  let disposed = false
  let animationFrame = 0
  let prepared = false
  let fitSkippedForSize = false

  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PIXEL_RATIO_LIMIT))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.domElement.classList.add('anatomy-canvas')
  container.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(BACKGROUND_COLOR)

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000)
  camera.position.set(0, 0, 5)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.zoomSpeed = 0.9
  controls.panSpeed = 0.8

  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a3038, 1.4))
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.2)
  keyLight.position.set(1, 1.4, 1.1)
  scene.add(keyLight)
  const fillLight = new THREE.DirectionalLight(0x9fc2ff, 0.9)
  fillLight.position.set(-1.2, -0.4, -0.9)
  scene.add(fillLight)

  // BodyParts3D の OBJ は Z 軸が上方向のため、Y 軸上方向の Three.js に合わせて共通で回す。
  // 頂点座標自体は書き換えないので、複数モデルを追加しても相対位置は保たれる。
  const modelRoot = new THREE.Group()
  modelRoot.rotation.x = -Math.PI / 2
  scene.add(modelRoot)

  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()
  const meshes: THREE.Mesh[] = []
  const materialBaseColors = new WeakMap<THREE.Material, THREE.Color>()
  const boundingSphere = new THREE.Sphere()

  let selectedMesh: THREE.Mesh | null = null

  const activePointers = new Set<number>()
  let press: { pointerId: number; x: number; y: number; moved: boolean } | null = null

  const abortController = new AbortController()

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

  /** 現在の aspect でモデル全体が収まる位置へカメラを合わせる */
  function fitCamera(): void {
    const radius = Math.max(boundingSphere.radius, 1e-3)
    if (!Number.isFinite(radius)) return

    const center = boundingSphere.center.clone()
    const vFov = THREE.MathUtils.degToRad(camera.fov)
    const aspect = Math.max(currentAspect(), 0.01)
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect)
    const limitingFov = Math.min(vFov, hFov)
    const distance = (1.2 * radius) / Math.sin(limitingFov / 2)
    if (!Number.isFinite(distance) || distance <= 0) return

    const direction = new THREE.Vector3(0.45, 0.28, 1).normalize()
    camera.position.copy(center).addScaledVector(direction, distance)
    camera.near = Math.max(radius * 0.01, 0.01)
    camera.far = (distance + radius * 4) * 4
    camera.updateProjectionMatrix()

    controls.target.copy(center)
    controls.minDistance = Math.max(radius * 0.15, camera.near * 2)
    controls.maxDistance = distance * 3
    controls.update()
  }

  function forEachMaterial(mesh: THREE.Mesh, callback: (material: THREE.Material) => void): void {
    const material = mesh.material
    if (Array.isArray(material)) material.forEach(callback)
    else if (material) callback(material)
  }

  function registerSelection(mesh: THREE.Mesh | null): void {
    if (selectedMesh === mesh) return
    if (selectedMesh) {
      forEachMaterial(selectedMesh, (material) => {
        const base = materialBaseColors.get(material)
        const target = material as THREE.MeshStandardMaterial
        if (base && target.color) target.color.copy(base)
      })
    }
    selectedMesh = mesh
    if (mesh) {
      forEachMaterial(mesh, (material) => {
        const target = material as THREE.MeshStandardMaterial
        if (target.color) target.color.setHex(HIGHLIGHT_COLOR)
      })
    }

    if (!mesh) {
      options.onSelectionChange(null)
      return
    }
    options.onSelectionChange({
      label: model.label,
      meshName: mesh.name || '(名称なし)',
      conceptId: model.conceptId,
      representationId: model.representationId,
      elementFileId: model.elementFileId,
    })
  }

  function pick(event: PointerEvent): void {
    if (meshes.length === 0) return
    const rect = renderer.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointerNdc, camera)
    const hits = raycaster.intersectObjects(meshes, false)
    if (hits.length === 0) {
      registerSelection(null)
      return
    }
    const hit = hits.find((intersection) => (intersection.object as THREE.Mesh).isMesh)
    registerSelection(hit ? (hit.object as THREE.Mesh) : null)
  }

  function handlePointerDown(event: PointerEvent): void {
    activePointers.add(event.pointerId)
    if (activePointers.size > 1 || event.button !== 0) {
      press = null
      return
    }
    press = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
  }

  function handlePointerMove(event: PointerEvent): void {
    if (!press || press.pointerId !== event.pointerId) return
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_THRESHOLD_PX) {
      press.moved = true
    }
  }

  function endPointer(event: PointerEvent, allowPick: boolean): void {
    activePointers.delete(event.pointerId)
    const finishedPress = press && press.pointerId === event.pointerId ? press : null
    if (finishedPress) press = null
    if (!allowPick || !finishedPress || finishedPress.moved || event.button !== 0) return
    pick(event)
  }

  function handlePointerUp(event: PointerEvent): void {
    endPointer(event, true)
  }

  function handlePointerCancel(event: PointerEvent): void {
    endPointer(event, false)
  }

  function handleContextMenu(event: MouseEvent): void {
    event.preventDefault()
  }

  const canvas = renderer.domElement
  canvas.addEventListener('pointerdown', handlePointerDown)
  canvas.addEventListener('pointermove', handlePointerMove)
  canvas.addEventListener('pointerup', handlePointerUp)
  canvas.addEventListener('pointercancel', handlePointerCancel)
  canvas.addEventListener('contextmenu', handleContextMenu)

  const resizeObserver = new ResizeObserver(() => {
    if (disposed) return
    const sized = applySize()
    if (!sized) {
      fitSkippedForSize = true
      return
    }
    if (fitSkippedForSize && prepared) {
      fitSkippedForSize = false
      fitCamera()
    }
  })
  resizeObserver.observe(container)

  applySize()

  function startAnimation(): void {
    const tick = (): void => {
      animationFrame = requestAnimationFrame(tick)
      controls.update()
      renderer.render(scene, camera)
    }
    animationFrame = requestAnimationFrame(tick)
  }

  function prepareMeshes(object: THREE.Object3D): THREE.Mesh[] {
    const preparedMeshes: THREE.Mesh[] = []
    object.traverse((child) => {
      const mesh = child as THREE.Mesh
      if (!mesh.isMesh || !mesh.geometry) return
      const position = mesh.geometry.getAttribute('position')
      if (!position || position.count < 3) return
      const indices = mesh.geometry.getIndex()
      if (indices && indices.count < 3) return
      if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals()

      // 選択時に他のメッシュまで変色しないよう、メッシュごとに独立した material を持たせる
      mesh.material = new THREE.MeshStandardMaterial({
        color: BASE_COLOR,
        roughness: 0.72,
        metalness: 0.05,
        side: THREE.DoubleSide,
      })
      forEachMaterial(mesh, (material) => {
        const color = (material as THREE.MeshStandardMaterial).color
        materialBaseColors.set(material, color ? color.clone() : new THREE.Color(BASE_COLOR))
      })
      preparedMeshes.push(mesh)
    })
    return preparedMeshes
  }

  async function load(): Promise<void> {
    options.onStatusChange('loading')
    try {
      const response = await fetch(model.url, {
        signal: abortController.signal,
        cache: 'no-cache',
      })
      if (disposed) return
      if (!response.ok) {
        throw new ModelLoadError(
          `モデルを取得できませんでした（HTTP ${response.status} ${response.statusText}）。URL と配置を確認してください。`,
        )
      }
      const contentType = response.headers.get('content-type') ?? ''
      if (contentType.includes('text/html')) {
        throw new ModelLoadError(
          `モデルの取得結果が HTML でした（HTTP ${response.status}）。ファイルが存在しない場合、配信サーバーが index.html を返すことがあります。public/models/sample.obj の配置を確認してください。`,
        )
      }
      const text = await response.text()
      if (disposed) return
      if (text.trim().length === 0) {
        throw new ModelLoadError('OBJ ファイルが空です。データを確認してください。')
      }

      let object: THREE.Group
      try {
        object = new OBJLoader().parse(text)
      } catch {
        throw new ModelLoadError('OBJ の解析に失敗しました。ファイル形式を確認してください。')
      }

      const preparedMeshes = prepareMeshes(object)
      if (preparedMeshes.length === 0) {
        throw new ModelLoadError('OBJ に有効なメッシュが含まれていません。')
      }

      modelRoot.add(object)
      meshes.push(...preparedMeshes)
      scene.updateMatrixWorld(true)

      const box = new THREE.Box3().setFromObject(object)
      if (box.isEmpty()) {
        throw new ModelLoadError('モデルの境界情報が空です。ジオメトリを確認してください。')
      }
      box.getBoundingSphere(boundingSphere)
      if (
        !Number.isFinite(boundingSphere.radius) ||
        boundingSphere.radius <= 0 ||
        !Number.isFinite(boundingSphere.center.x) ||
        !Number.isFinite(boundingSphere.center.y) ||
        !Number.isFinite(boundingSphere.center.z)
      ) {
        throw new ModelLoadError('モデルの境界情報が不正です（非有限値）。')
      }

      prepared = true
      const sized = applySize()
      fitSkippedForSize = !sized
      if (sized) fitCamera()

      startAnimation()
      options.onStatusChange('ready')
    } catch (error) {
      if (disposed) return
      if (error instanceof DOMException && error.name === 'AbortError') return
      const message =
        error instanceof ModelLoadError
          ? error.message
          : `モデルの読み込み中に予期しないエラーが発生しました: ${
              error instanceof Error ? error.message : String(error)
            }`
      options.onStatusChange('error', message)
    }
  }

  void load()

  return {
    reset(): void {
      if (disposed) return
      registerSelection(null)
      if (!prepared) return
      if (!applySize()) {
        fitSkippedForSize = true
        return
      }
      fitCamera()
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      abortController.abort()
      cancelAnimationFrame(animationFrame)
      resizeObserver.disconnect()
      canvas.removeEventListener('pointerdown', handlePointerDown)
      canvas.removeEventListener('pointermove', handlePointerMove)
      canvas.removeEventListener('pointerup', handlePointerUp)
      canvas.removeEventListener('pointercancel', handlePointerCancel)
      canvas.removeEventListener('contextmenu', handleContextMenu)
      controls.dispose()
      selectedMesh = null
      meshes.length = 0

      const geometries = new Set<THREE.BufferGeometry>()
      const materials = new Set<THREE.Material>()
      const textures = new Set<THREE.Texture>()
      scene.traverse((child) => {
        const mesh = child as THREE.Mesh
        if (!mesh.isMesh) return
        if (mesh.geometry) geometries.add(mesh.geometry)
        const material = mesh.material
        const list = Array.isArray(material) ? material : material ? [material] : []
        list.forEach((entry) => {
          materials.add(entry)
          const texture = (entry as THREE.MeshStandardMaterial).map
          if (texture) textures.add(texture)
        })
      })
      textures.forEach((texture) => texture.dispose())
      geometries.forEach((geometry) => geometry.dispose())
      materials.forEach((material) => material.dispose())
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
