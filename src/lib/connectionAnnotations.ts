/**
 * 3D の関連筋名・痛みマーカーを画面座標へ移す純粋計算。
 *
 * 元 OBJ 座標系 (x=左, y=後, z=上) と、軽量ビューアの world
 * (x=左, y=上, z=前) の変換を一箇所に固定する。左右を 2 回反転させない。
 */
import * as THREE from 'three'
import type { Vec3Tuple } from './connectionMemos'

export interface ProjectedPoint {
  x: number
  y: number
  visible: boolean
  behind: boolean
}

export type AnnotationKind = 'label' | 'pain'

export interface AnnotationMember {
  conceptId: string
  text: string
  state?: string
}

export interface AnnotationEntry {
  id: string
  kind: AnnotationKind
  text: string
  conceptId?: string
  painPointId?: string
  state?: string
  anchor: { x: number; y: number }
  priority?: number
  /** 折り畳んだ筋群の構成筋。クリックで展開する。 */
  members?: AnnotationMember[]
}

export interface PositionedAnnotation extends AnnotationEntry {
  side: 'left' | 'right'
  labelX: number
  labelY: number
  anchorX: number
  anchorY: number
  behind: boolean
  visible: boolean
}

export interface LayoutViewport {
  width: number
  height: number
  margin?: number
  gap?: number
}

/** 元 OBJ (x=左, y=後, z=上) → world (x=左, y=上, z=前)。modelRoot の Y 回転 π を含む。 */
export function sourceToWorld(point: Vec3Tuple): Vec3Tuple {
  return [point[0], point[2], -point[1]]
}

export function worldToSource(point: Vec3Tuple): Vec3Tuple {
  return [point[0], -point[2], point[1]]
}

/** 回転だけなので法線も同じ変換で移し、正規化する。 */
export function sourceNormalToWorld(normal: Vec3Tuple): Vec3Tuple {
  const value = sourceToWorld(normal)
  const length = Math.hypot(value[0], value[1], value[2]) || 1
  return [value[0] / length, value[1] / length, value[2] / length]
}

export function worldNormalToSource(normal: Vec3Tuple): Vec3Tuple {
  const value = worldToSource(normal)
  const length = Math.hypot(value[0], value[1], value[2]) || 1
  return [value[0] / length, value[1] / length, value[2] / length]
}

export function projectWorldPoint(
  world: Vec3Tuple,
  camera: THREE.Camera,
  width: number,
  height: number,
): ProjectedPoint {
  if (width <= 0 || height <= 0) return { x: 0, y: 0, visible: false, behind: false }
  camera.updateMatrixWorld()
  const cameraSpace = new THREE.Vector4(world[0], world[1], world[2], 1).applyMatrix4(
    camera.matrixWorldInverse,
  )
  const behind = cameraSpace.z > -0.001
  const clip = cameraSpace.applyMatrix4(camera.projectionMatrix)
  const w = Math.abs(clip.w) > 1e-6 ? clip.w : behind ? -1 : 1
  const x = ((clip.x / w) * 0.5 + 0.5) * width
  const y = (-(clip.y / w) * 0.5 + 0.5) * height
  const visible = !behind && Number.isFinite(x) && Number.isFinite(y)
  return { x, y, visible, behind }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * 画面内に収まるようラベルを左右の余白へ寄せ、同側で縦に重ならないようずらす。
 * 画面外・カメラ後方は visible:false とし、呼び出し側で通常ラベルを隠す。
 */
export function layoutAnnotations(
  entries: readonly (AnnotationEntry & { projected: ProjectedPoint })[],
  viewport: LayoutViewport,
): PositionedAnnotation[] {
  const margin = viewport.margin ?? 16
  const gap = viewport.gap ?? 28
  const width = Math.max(0, viewport.width)
  const height = Math.max(0, viewport.height)
  const center = width / 2

  const grouped: Record<'left' | 'right', PositionedAnnotation[]> = { left: [], right: [] }
  for (const entry of entries) {
    const { projected } = entry
    const side: 'left' | 'right' = entry.anchor.x < center ? 'left' : 'right'
    const inBounds =
      projected.visible &&
      entry.anchor.x >= 0 &&
      entry.anchor.x <= width &&
      entry.anchor.y >= 0 &&
      entry.anchor.y <= height
    grouped[side].push({
      ...entry,
      side,
      labelX: side === 'left' ? margin : width - margin,
      labelY: clamp(entry.anchor.y, margin, height - margin),
      anchorX: clamp(entry.anchor.x, 0, width),
      anchorY: clamp(entry.anchor.y, 0, height),
      behind: projected.behind,
      visible: inBounds,
    })
  }

  for (const side of ['left', 'right'] as const) {
    const items = grouped[side]
      .filter((entry) => entry.visible)
      .sort((a, b) => a.anchorY - b.anchorY || (b.priority ?? 0) - (a.priority ?? 0))
    let cursor = margin
    for (const item of items) {
      item.labelY = Math.max(item.labelY, cursor)
      cursor = item.labelY + gap
    }
    const overflow = cursor - gap - (height - margin)
    if (overflow > 0 && items.length > 0) {
      for (const item of items) item.labelY -= overflow
      let floor = height - margin
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index]
        item.labelY = Math.min(item.labelY, floor)
        floor = item.labelY - gap
      }
    }
  }

  return [...grouped.left, ...grouped.right]
}

export function annotationSignature(items: readonly PositionedAnnotation[]): string {
  return items
    .map(
      (item) =>
        `${item.id}:${Math.round(item.labelX)}:${Math.round(item.labelY)}:${Math.round(item.anchorX)}:${Math.round(item.anchorY)}:${item.behind ? 1 : 0}:${item.visible ? 1 : 0}:${item.text}`,
    )
    .join('|')
}
