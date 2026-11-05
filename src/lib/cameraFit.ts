/**
 * 対象 ELEMENT 群の bounds とカメラ距離の計算。Three.js の実体に依存しない純粋関数群。
 */
import * as THREE from 'three'
import { ANATOMICAL_AXES, type ViewDirection } from './anatomicalDirections'

export const DEFAULT_FIT_PADDING = 1.15

export function isValidBox(box: THREE.Box3 | null | undefined): box is THREE.Box3 {
  if (!box || box.isEmpty()) return false
  return [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every((value) =>
    Number.isFinite(value),
  )
}

/** 空・非有限の box を無視して和を取る。全て無効なら null。 */
export function unionBoxes(boxes: Iterable<THREE.Box3>): THREE.Box3 | null {
  const result = new THREE.Box3()
  let hasValue = false
  for (const box of boxes) {
    if (!isValidBox(box)) continue
    result.union(box)
    hasValue = true
  }
  return hasValue && isValidBox(result) ? result : null
}

/**
 * 縦横の狭い方の画角で球が収まる距離。aspect が小さい（縦長）ほど距離が伸びる。
 */
export function fitDistance(
  radius: number,
  fovDegrees: number,
  aspect: number,
  padding = DEFAULT_FIT_PADDING,
): number {
  if (!Number.isFinite(radius) || radius <= 0) return 0
  const vFov = THREE.MathUtils.degToRad(Math.min(179, Math.max(1, fovDegrees)))
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * safeAspect)
  const limiting = Math.min(vFov, hFov)
  const distance = (padding * radius) / Math.sin(limiting / 2)
  return Number.isFinite(distance) && distance > 0 ? distance : 0
}

export interface FitTarget {
  center: THREE.Vector3
  radius: number
  distance: number
}

export function computeFitTarget(
  box: THREE.Box3,
  fovDegrees: number,
  aspect: number,
  padding = DEFAULT_FIT_PADDING,
): FitTarget | null {
  if (!isValidBox(box)) return null
  const sphere = box.getBoundingSphere(new THREE.Sphere())
  if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) return null
  const distance = fitDistance(sphere.radius, fovDegrees, aspect, padding)
  if (distance <= 0) return null
  return { center: sphere.center.clone(), radius: sphere.radius, distance }
}

/** 視点方向の単位ベクトル。current は現在のカメラ方向をそのまま使う。 */
export function viewDirectionVector(
  direction: ViewDirection,
  current?: THREE.Vector3,
): THREE.Vector3 {
  if (direction === 'current') {
    if (current && current.lengthSq() > 1e-8) return current.clone().normalize()
    return ANATOMICAL_AXES.front.clone()
  }
  return ANATOMICAL_AXES[direction].clone().normalize()
}
