/**
 * 軽量GLBモードの左小胸筋だけを既存OBJ（ELEMENT単位）へ差し替えるための定義と変換。
 *
 * 既存OBJは BodyParts3D 元座標（x=左, y=後, z=上）で、軽量GLBと同じ scene frame
 * （x=右, y=上, z=後）へは (-x, z, y) の回転で移せる。この変換は行列式が +1 の
 * 回転なので、三角形の巻き方向はそのまま使える。
 */
import type { PartBounds, PreviewPart, Vec3 } from './lightweightParts'

export interface PreviewDetailTarget {
  /** 配布 parts.json の id。 */
  partId: string
  fma: string
  /** 既存カタログの ELEMENT。1概念 = 1 ELEMENT であることを実データで確認済み。 */
  elementId: string
  /** public からの相対 URL。 */
  url: string
}

export const PREVIEW_DETAIL_TARGET: PreviewDetailTarget = {
  partId: 'left-pectoralis-minor',
  fma: 'FMA13376',
  elementId: 'FJ1456M',
  url: 'models/atlas/FJ1456M.obj',
}

/** id と FMA の両方が一致した場合だけ詳細差し替えを有効にする。 */
export function findDetailTargetPart(parts: readonly PreviewPart[]): PreviewPart | null {
  return (
    parts.find(
      (part) => part.id === PREVIEW_DETAIL_TARGET.partId && part.fma === PREVIEW_DETAIL_TARGET.fma,
    ) ?? null
  )
}

export function isDetailTargetPart(part: PreviewPart | null | undefined): boolean {
  return (
    !!part && part.id === PREVIEW_DETAIL_TARGET.partId && part.fma === PREVIEW_DETAIL_TARGET.fma
  )
}

export interface ObjMeshData {
  positions: Float32Array
  /** 元OBJの法線数が頂点数と一致した場合のみ設定する。 */
  normals: Float32Array | null
  index: Uint32Array
  vertexCount: number
  triangleCount: number
}

function readCorner(token: string): number {
  const vertex = Number.parseInt(token.split('/')[0] ?? '', 10)
  return Number.isFinite(vertex) ? vertex : 0
}

/** `v` / `vn` / `f`（`v`、`v/vt`、`v//vn`、`v/vt/vn`）だけを読む最小の OBJ パーサ。 */
export function parseObjMesh(text: string): ObjMeshData {
  const trimmed = text.trim()
  if (trimmed === '') throw new Error('OBJ が空です')
  if (trimmed.startsWith('<')) throw new Error('OBJ の代わりに HTML が返りました')

  const positions: number[] = []
  const normals: number[] = []
  const corners: number[] = []

  for (const rawLine of trimmed.split('\n')) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const parts = line.split(/\s+/)
    if (parts[0] === 'v' && parts.length >= 4) {
      positions.push(Number(parts[1]), Number(parts[2]), Number(parts[3]))
    } else if (parts[0] === 'vn' && parts.length >= 4) {
      normals.push(Number(parts[1]), Number(parts[2]), Number(parts[3]))
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const face = parts.slice(1).map(readCorner)
      for (let i = 1; i + 1 < face.length; i += 1) {
        corners.push(face[0], face[i], face[i + 1])
      }
    }
  }

  const vertexCount = positions.length / 3
  if (vertexCount === 0 || corners.length === 0) {
    throw new Error('OBJ に面がありません')
  }
  const positionArray = new Float32Array(positions)
  for (let i = 0; i < positionArray.length; i += 1) {
    if (!Number.isFinite(positionArray[i])) throw new Error('OBJ の座標に数値でない値があります')
  }

  const indices = new Uint32Array(corners.length)
  for (let i = 0; i < corners.length; i += 1) {
    const value = corners[i]
    const resolved = value < 0 ? vertexCount + value : value - 1
    if (resolved < 0 || resolved >= vertexCount) {
      throw new Error('OBJ の面が存在しない頂点を参照しています')
    }
    indices[i] = resolved
  }

  const normalArray = new Float32Array(normals)
  return {
    positions: positionArray,
    normals: normalArray.length === positionArray.length ? normalArray : null,
    index: indices,
    vertexCount,
    triangleCount: indices.length / 3,
  }
}

/** BodyParts3D 元座標 (x=左, y=後, z=上) → scene frame (x=右, y=上, z=後)。 */
export function transformSourceToScene(mesh: ObjMeshData): ObjMeshData {
  const { positions } = mesh
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]
    const y = positions[i + 1]
    const z = positions[i + 2]
    positions[i] = x === 0 ? 0 : -x
    positions[i + 1] = z
    positions[i + 2] = y
  }
  if (mesh.normals) {
    const { normals } = mesh
    for (let i = 0; i < normals.length; i += 3) {
      const x = normals[i]
      const y = normals[i + 1]
      const z = normals[i + 2]
      normals[i] = x === 0 ? 0 : -x
      normals[i + 1] = z
      normals[i + 2] = y
    }
  }
  return mesh
}

export function measureMeshBounds(mesh: ObjMeshData): PartBounds | null {
  if (mesh.vertexCount === 0) return null
  const min: Vec3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
  const max: Vec3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
  const { positions } = mesh
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[i + axis]
      if (value < min[axis]) min[axis] = value
      if (value > max[axis]) max[axis] = value
    }
  }
  return { min, max }
}

export interface BoundsComparison {
  /** 中心の差（mm、scene frame の各軸）。 */
  centerOffset: Vec3
  /** 各軸寸法の差（mm）。 */
  sizeDelta: Vec3
  /** 各軸の min/max 差の最大値（mm）。 */
  maxBoundDiffMm: number
}

export function compareBounds(a: PartBounds, b: PartBounds): BoundsComparison {
  const centerA: Vec3 = [
    (a.min[0] + a.max[0]) / 2,
    (a.min[1] + a.max[1]) / 2,
    (a.min[2] + a.max[2]) / 2,
  ]
  const centerB: Vec3 = [
    (b.min[0] + b.max[0]) / 2,
    (b.min[1] + b.max[1]) / 2,
    (b.min[2] + b.max[2]) / 2,
  ]
  let maxBoundDiffMm = 0
  for (let axis = 0; axis < 3; axis += 1) {
    maxBoundDiffMm = Math.max(
      maxBoundDiffMm,
      Math.abs(a.min[axis] - b.min[axis]),
      Math.abs(a.max[axis] - b.max[axis]),
    )
  }
  return {
    centerOffset: [centerA[0] - centerB[0], centerA[1] - centerB[1], centerA[2] - centerB[2]],
    sizeDelta: [
      a.max[0] - a.min[0] - (b.max[0] - b.min[0]),
      a.max[1] - a.min[1] - (b.max[1] - b.min[1]),
      a.max[2] - a.min[2] - (b.max[2] - b.min[2]),
    ],
    maxBoundDiffMm,
  }
}

export interface LoadedDetailMesh {
  mesh: ObjMeshData
  bounds: PartBounds
}

/** 取得・パース・共通 frame への変換・寸法検査をまとめて行う。 */
export async function loadDetailMesh(
  url: string,
  signal: AbortSignal,
): Promise<LoadedDetailMesh> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const text = await response.text()
  const mesh = transformSourceToScene(parseObjMesh(text))
  const bounds = measureMeshBounds(mesh)
  if (!bounds) throw new Error('OBJ の形状を測定できませんでした')
  return { mesh, bounds }
}
