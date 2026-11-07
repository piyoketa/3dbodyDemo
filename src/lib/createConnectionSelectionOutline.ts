/**
 * 選択中の部位だけに付ける「現在の視点での最外周」白線。
 *
 * - 選択部位だけを二値マスクとして offscreen target へ描く（R チャンネル）。
 * - 背後にある不透明な別部位を G チャンネルへ加算し、遮蔽された候補を後段で落とす。
 * - 背景の半透明 GLB は遮蔽物にしない（従来どおり関連部位が透けて見える方針を維持）。
 * - マスク処理は selectionSilhouette.ts の純粋関数へ任せ、ここは WebGL と合成を扱う。
 * - 反転ハル・EdgesGeometry・ワイヤーフレームは使わない。
 */
import * as THREE from 'three'
import {
  OUTLINE_STROKE,
  buildSelectionOutlineMask,
  maskBounds,
} from './selectionSilhouette'

/** CSS px 換算の線幅。上限は 2 CSS px。 */
const STROKE_CSS_PX = 1.5
const MAX_STROKE_CSS_PX = 2
/** crop の余白（CSS px）。外側背景と必ず接するようにする。 */
const CROP_PADDING_CSS_PX = 4
/** 1 回の readback の上限。これを超える crop は縮小して読む。 */
const MAX_MASK_SIZE = 1024
/** カメラ操作中の更新頻度の上限。 */
const MIN_INTERVAL_MS = 1000 / 30

export interface SelectionOutlineState {
  /** 白線の対象（選択中の concept に属する surface）。 */
  selected: readonly THREE.Object3D[]
  /** 選択部位より手前にあると白線を隠す不透明 surface。 */
  occluders: readonly THREE.Object3D[]
}

export interface SelectionOutlineResult {
  status: 'idle' | 'updated' | 'deferred'
  /** 実際に描いた線の幅（CSS px）。検証用。 */
  strokeCssPx: number
}

export interface ConnectionSelectionOutline {
  setSize: (cssWidth: number, cssHeight: number, pixelRatio: number) => void
  setState: (state: SelectionOutlineState) => void
  /** `throttle` が true の間は更新頻度を抑える。false は最終カメラとして必ず更新する。 */
  renderIfNeeded: (
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera,
    now: number,
    throttle: boolean,
  ) => SelectionOutlineResult
  /** 未選択時の後始末（overlay を消して pass を止める）。 */
  clear: () => void
  /** カメラ・resize・選択・計画の変化で再計算を要求する。 */
  markDirty: () => void
  isDirty: () => boolean
  dispose: () => void
}

const MASK_VERTEX = `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const MASK_FRAGMENT = `
void main() {
  gl_FragColor = vec4(1.0, 0.0, 0.0, 0.0);
}
`

const OCCLUDER_FRAGMENT = `
void main() {
  gl_FragColor = vec4(0.0, 1.0, 0.0, 0.0);
}
`

function createAdditiveMaterial(fragmentShader: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: MASK_VERTEX,
    fragmentShader,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
    // 加算合成は transparent に依存しない。順序は renderOrder で固定する。
    transparent: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  })
}

function createOverlay(container: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.className = 'selection-outline-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.position = 'absolute'
  canvas.style.inset = '0'
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  canvas.style.pointerEvents = 'none'
  container.appendChild(canvas)
  return canvas
}

export function createConnectionSelectionOutline(
  container: HTMLElement,
): ConnectionSelectionOutline {
  const overlay = createOverlay(container)
  const overlayContext = overlay.getContext('2d')
  const maskMaterial = createAdditiveMaterial(MASK_FRAGMENT)
  const occluderMaterial = createAdditiveMaterial(OCCLUDER_FRAGMENT)
  occluderMaterial.depthWrite = false
  occluderMaterial.depthFunc = THREE.LessDepth

  const target = new THREE.WebGLRenderTarget(1, 1, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
  })
  target.texture.colorSpace = THREE.NoColorSpace

  const proxyGroup = new THREE.Group()
  proxyGroup.name = 'connection-selection-mask'

  let state: SelectionOutlineState = { selected: [], occluders: [] }
  let cssWidth = 1
  let cssHeight = 1
  let pixelRatio = 1
  let dirty = false
  let lastRenderAt = Number.NEGATIVE_INFINITY
  /** 実際に描いた線幅（CSS px）。検証用。 */
  let strokeCssPx = STROKE_CSS_PX
  /** overlay を拡大描画するための一時キャンバス。crop 解像度で保持する。 */
  let scratch: HTMLCanvasElement | null = null
  let scratchContext: CanvasRenderingContext2D | null = null
  let cleared = true
  let disposed = false

  function ensureScratch(width: number, height: number): CanvasRenderingContext2D | null {
    if (!scratch) {
      scratch = document.createElement('canvas')
      scratchContext = scratch.getContext('2d')
    }
    if (!scratchContext) return null
    if (scratch.width !== width || scratch.height !== height) {
      scratch.width = width
      scratch.height = height
    }
    return scratchContext
  }

  function clearOverlay(): void {
    if (!overlayContext) return
    overlayContext.setTransform(1, 0, 0, 1, 0, 0)
    overlayContext.clearRect(0, 0, overlay.width, overlay.height)
  }

  function applySize(): void {
    const width = Math.max(1, Math.round(cssWidth * pixelRatio))
    const height = Math.max(1, Math.round(cssHeight * pixelRatio))
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width
      overlay.height = height
    }
  }

  /** 選択部位のおおよその画面矩形（device px、左上原点）。 */
  function projectionCrop(camera: THREE.PerspectiveCamera): {
    x: number
    y: number
    width: number
    height: number
  } | null {
    const viewWidth = Math.max(1, Math.round(cssWidth * pixelRatio))
    const viewHeight = Math.max(1, Math.round(cssHeight * pixelRatio))
    const focal = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    let found = false

    for (const object of state.selected) {
      const mesh = object as THREE.Mesh
      if (!mesh.geometry) continue
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
      const sphere = mesh.geometry.boundingSphere
      if (!sphere) continue
      const center = sphere.center.clone().applyMatrix4(mesh.matrixWorld)
      const view = center.clone().applyMatrix4(camera.matrixWorldInverse)
      const depth = -view.z
      // カメラが球の内側・後方にあるときは画面全体を対象にする（安全側）。
      if (!Number.isFinite(depth) || depth <= sphere.radius * 1.05) {
        return { x: 0, y: 0, width: viewWidth, height: viewHeight }
      }
      const ndc = center.clone().project(camera)
      if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y)) return null
      const screenX = (ndc.x * 0.5 + 0.5) * viewWidth
      const screenY = (-ndc.y * 0.5 + 0.5) * viewHeight
      const radiusPx = (sphere.radius / depth) * focal
      if (!Number.isFinite(radiusPx)) return null
      minX = Math.min(minX, screenX - radiusPx)
      maxX = Math.max(maxX, screenX + radiusPx)
      minY = Math.min(minY, screenY - radiusPx)
      maxY = Math.max(maxY, screenY + radiusPx)
      found = true
    }
    if (!found) return null

    const pad = CROP_PADDING_CSS_PX * pixelRatio + STROKE_CSS_PX * 2 * pixelRatio
    const left = Math.max(0, Math.floor(minX - pad))
    const top = Math.max(0, Math.floor(minY - pad))
    const right = Math.min(viewWidth, Math.ceil(maxX + pad))
    const bottom = Math.min(viewHeight, Math.ceil(maxY + pad))
    if (right <= left || bottom <= top) return null
    return { x: left, y: top, width: right - left, height: bottom - top }
  }

  function buildProxies(
    list: readonly THREE.Object3D[],
    material: THREE.Material,
    renderOrder: number,
  ): void {
    for (const object of list) {
      const mesh = object as THREE.Mesh
      if (!mesh.geometry) continue
      if (mesh.visible === false) continue
      mesh.updateWorldMatrix(true, false)
      const proxy = new THREE.Mesh(mesh.geometry, material)
      proxy.matrixAutoUpdate = false
      proxy.matrix.copy(mesh.matrixWorld)
      proxy.matrixWorldNeedsUpdate = true
      proxy.frustumCulled = false
      proxy.renderOrder = renderOrder
      proxyGroup.add(proxy)
    }
  }

  function update(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): boolean {
    const crop = projectionCrop(camera)
    if (!crop) return false
    const scale = Math.min(1, MAX_MASK_SIZE / Math.max(crop.width, crop.height))
    const maskWidth = Math.max(1, Math.round(crop.width * scale))
    const maskHeight = Math.max(1, Math.round(crop.height * scale))

    if (target.width !== maskWidth || target.height !== maskHeight) {
      target.setSize(maskWidth, maskHeight)
    }

    const previousTarget = renderer.getRenderTarget()
    const previousViewport = renderer.getViewport(new THREE.Vector4())
    const previousScissor = renderer.getScissor(new THREE.Vector4())
    const previousScissorTest = renderer.getScissorTest()
    const previousAutoClear = renderer.autoClear
    const previousClearColor = renderer.getClearColor(new THREE.Color())
    const previousClearAlpha = renderer.getClearAlpha()
    const previousAspect = camera.aspect
    const previousProjection = camera.projectionMatrix.clone()

    const viewWidth = Math.max(1, Math.round(cssWidth * pixelRatio))
    const viewHeight = Math.max(1, Math.round(cssHeight * pixelRatio))

    proxyGroup.clear()
    // 先に選択部位の深度を書き、その後に遮蔽物を重ねる（renderOrder で固定）。
    maskMaterial.depthWrite = true
    buildProxies(state.selected, maskMaterial, 0)
    buildProxies(state.occluders, occluderMaterial, 1)

    try {
      camera.setViewOffset(
        viewWidth * scale,
        viewHeight * scale,
        crop.x * scale,
        crop.y * scale,
        maskWidth,
        maskHeight,
      )
      renderer.setRenderTarget(target)
      renderer.setViewport(0, 0, maskWidth, maskHeight)
      renderer.setScissor(0, 0, maskWidth, maskHeight)
      renderer.setScissorTest(false)
      renderer.autoClear = false
      renderer.setClearColor(0x000000, 0)
      renderer.clear(true, true, true)
      renderer.render(proxyGroup, camera)
    } finally {
      proxyGroup.clear()
      renderer.setRenderTarget(previousTarget)
      renderer.setViewport(previousViewport)
      renderer.setScissor(previousScissor)
      renderer.setScissorTest(previousScissorTest)
      renderer.autoClear = previousAutoClear
      renderer.setClearColor(previousClearColor, previousClearAlpha)
      camera.clearViewOffset()
      camera.aspect = previousAspect
      camera.projectionMatrix.copy(previousProjection)
      camera.projectionMatrixInverse.copy(previousProjection).invert()
    }

    const pixels = readMask(renderer, maskWidth, maskHeight)
    if (!pixels) return false
    const radius = Math.max(1, Math.round(STROKE_CSS_PX * pixelRatio * scale))
    const band = composeBand(pixels, maskWidth, maskHeight, radius)
    paint(band, maskWidth, maskHeight, crop)
    strokeCssPx = Math.min(MAX_STROKE_CSS_PX, radius / (pixelRatio * scale))
    return true
  }

  let maskBuffer = new Uint8Array(0)
  let maskSolid = new Uint8Array(0)

  function readMask(
    renderer: THREE.WebGLRenderer,
    width: number,
    height: number,
  ): { solid: Uint8Array; occluded: Uint8Array } | null {
    const needed = width * height * 4
    if (maskBuffer.length !== needed) maskBuffer = new Uint8Array(needed)
    try {
      renderer.readRenderTargetPixels(target, 0, 0, width, height, maskBuffer)
    } catch {
      return null
    }
    if (maskSolid.length !== width * height) maskSolid = new Uint8Array(width * height)
    // gl.readPixels は下から上の行順なので、マスクは上下反転して扱う。
    for (let y = 0; y < height; y += 1) {
      const source = (height - 1 - y) * width * 4
      const destination = y * width
      for (let x = 0; x < width; x += 1) {
        maskSolid[destination + x] = maskBuffer[source + x * 4] > 127 ? 1 : 0
      }
    }
    return { solid: maskSolid, occluded: maskBuffer }
  }

  function composeBand(
    pixels: { solid: Uint8Array; occluded: Uint8Array },
    width: number,
    height: number,
    radius: number,
  ): Uint8Array {
    const band = buildSelectionOutlineMask(pixels.solid, width, height, { radiusPx: radius })
    // 遮蔽されている候補だけを落とす。遮蔽境界そのものには線を作らない。
    for (let y = 0; y < height; y += 1) {
      const source = (height - 1 - y) * width * 4
      const destination = y * width
      for (let x = 0; x < width; x += 1) {
        if (band[destination + x] === 0) continue
        if (pixels.occluded[source + x * 4 + 1] > 127) band[destination + x] = 0
      }
    }
    return band
  }

  function paint(
    band: Uint8Array,
    maskWidth: number,
    maskHeight: number,
    crop: { x: number; y: number; width: number; height: number },
  ): void {
    applySize()
    if (!overlayContext) return
    clearOverlay()
    const bounds = maskBounds(band, maskWidth, maskHeight, 0)
    if (!bounds) return
    const context = ensureScratch(maskWidth, maskHeight)
    if (!context || !scratch) return
    const image = context.createImageData(maskWidth, maskHeight)
    for (let index = 0; index < band.length; index += 1) {
      if (band[index] !== OUTLINE_STROKE) continue
      const offset = index * 4
      image.data[offset] = 255
      image.data[offset + 1] = 255
      image.data[offset + 2] = 255
      image.data[offset + 3] = 255
    }
    context.putImageData(image, 0, 0)
    overlayContext.imageSmoothingEnabled = true
    overlayContext.imageSmoothingQuality = 'high'
    overlayContext.drawImage(
      scratch,
      0,
      0,
      maskWidth,
      maskHeight,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
    )
    cleared = false
  }

  return {
    setSize(width, height, ratio) {
      if (disposed) return
      cssWidth = Math.max(1, width)
      cssHeight = Math.max(1, height)
      pixelRatio = Math.max(0.1, ratio)
      applySize()
      dirty = true
    },
    setState(next) {
      if (disposed) return
      state = { selected: next.selected, occluders: next.occluders }
      dirty = true
      lastRenderAt = Number.NEGATIVE_INFINITY
    },
    renderIfNeeded(renderer, camera, now, throttle) {
      if (disposed) return { status: 'idle', strokeCssPx }
      if (state.selected.length === 0) {
        if (!cleared) {
          clearOverlay()
          cleared = true
        }
        dirty = false
        return { status: 'idle', strokeCssPx }
      }
      if (!dirty) return { status: 'idle', strokeCssPx }
      if (throttle && now - lastRenderAt < MIN_INTERVAL_MS) {
        return { status: 'deferred', strokeCssPx }
      }
      if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
        return { status: 'idle', strokeCssPx }
      }
      const ok = update(renderer, camera as THREE.PerspectiveCamera)
      lastRenderAt = now
      dirty = !ok && state.selected.length > 0
      return { status: ok ? 'updated' : 'idle', strokeCssPx }
    },
    clear() {
      if (disposed) return
      state = { selected: [], occluders: [] }
      dirty = false
      if (!cleared) {
        clearOverlay()
        cleared = true
      }
    },
    isDirty: () => dirty,
    markDirty() {
      if (disposed) return
      dirty = true
      lastRenderAt = Number.NEGATIVE_INFINITY
    },
    dispose() {
      if (disposed) return
      disposed = true
      proxyGroup.clear()
      target.dispose()
      maskMaterial.dispose()
      occluderMaterial.dispose()
      scratch = null
      scratchContext = null
      overlay.remove()
    },
  }
}
