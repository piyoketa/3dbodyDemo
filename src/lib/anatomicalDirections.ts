/**
 * BodyParts3D の座標軸を Three.js に合わせた結果の校正値。
 *
 * OBJ の座標系は X=左右（+X が解剖学的左）、Y=前後（-Y が前）、Z=上下（+Z が頭側）。
 * 根拠（99%削減版の実測 bounds）:
 *   - 左大腿骨 FJ3259 の中心 X=+91、右大腿骨 FJ3258 は X が負 → +X が左
 *   - 前頭骨 FJ3200 の中心 Y=-142、後頭部側の要素は Y がより大きい → -Y が前
 *   - 全身の Z 範囲は約 0〜1800mm → +Z が頭側
 * modelRoot を X 軸で -90° 回すと Y が上・Z が前になる（Z=-Y のため前は +Z）。
 */
import * as THREE from 'three'

export const MODEL_ROOT_ROTATION_X = -Math.PI / 2

/** カメラを置く方向（対象中心から見た向き）。前は +Z。 */
export const ANATOMICAL_AXES = {
  front: new THREE.Vector3(0, 0, 1),
  back: new THREE.Vector3(0, 0, -1),
  left: new THREE.Vector3(1, 0, 0),
  right: new THREE.Vector3(-1, 0, 0),
} as const

export type ViewDirection = 'front' | 'back' | 'left' | 'right' | 'current'

export const VIEW_DIRECTION_LABELS: Record<ViewDirection, string> = {
  front: '前面',
  back: '背面',
  left: '左側面',
  right: '右側面',
  current: '現在の方向',
}
