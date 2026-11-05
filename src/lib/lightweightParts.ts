/**
 * 既存軽量GLB（Robotic Spine Universe 配布の BodyParts3D 派生モデル）の部位メタデータ。
 *
 * 配布物は筋肉・皮膚それぞれ 1 メッシュに結合され、頂点属性 `_PART` に
 * parts 配列の位置（0 始まり）が正規化 ushort で入っている。
 * 対応は実データで確認済み（Documents/SPEC/lightweight-preview.md）。
 */

export const PREVIEW_BASE = 'models/preview-rsu'
export const PREVIEW_PARTS_URL = `${PREVIEW_BASE}/parts.json`

export const PREVIEW_LAYER_FILES = {
  muscles: `${PREVIEW_BASE}/muscles.m.glb`,
  skin: `${PREVIEW_BASE}/skin.m.glb`,
} as const

export type PreviewLayerId = keyof typeof PREVIEW_LAYER_FILES

/** `_PART` は normalized ushort なので、実値 = round(属性値 * 65535)。 */
export const PART_LABEL_SCALE = 65535

export type Vec3 = [number, number, number]

export interface PreviewPartRecord {
  id: string
  name: string
  group: string
  side: 'L' | 'R' | 'M'
  fma: string | null
  min: Vec3
  max: Vec3
}

export interface PreviewPart extends PreviewPartRecord {
  /** parts 配列の位置。GLB の `_PART` 属性値と一致する。 */
  label: number
  /** FMA が既存カタログの概念と一致した場合のみ補完する日本語名。 */
  japaneseName?: string
  catalogConceptId?: string
}

export interface PreviewLayer {
  parts: PreviewPart[]
}

export interface PreviewManifest {
  source: {
    name: string
    attribution: string
    url: string
    licence: string
  }
  frame: {
    name: string
    scene: string
    fromSource: string
    note: string
  }
  layers: Record<PreviewLayerId, PreviewLayer>
}

interface RawLayer {
  parts?: unknown
}

function readString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} が文字列ではありません`)
  }
  return value
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function readVec3(value: unknown, label: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new Error(`${label} が3要素の配列ではありません`)
  }
  const result = value.map((item) => {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      throw new Error(`${label} に有限の数値でない値があります`)
    }
    return item
  })
  return [result[0], result[1], result[2]]
}

function parseLayer(raw: unknown, side: PreviewLayerId): PreviewLayer {
  const layer = raw as RawLayer | undefined
  if (!layer || !Array.isArray(layer.parts) || layer.parts.length === 0) {
    throw new Error(`layers.${side}.parts が空です`)
  }
  const seen = new Set<string>()
  const parts: PreviewPart[] = layer.parts.map((entry, label) => {
    const part = entry as Record<string, unknown>
    if (!part || typeof part !== 'object') {
      throw new Error(`layers.${side}.parts[${label}] がオブジェクトではありません`)
    }
    const id = readString(part.id, `layers.${side}.parts[${label}].id`)
    if (seen.has(id)) throw new Error(`layers.${side}.parts の id が重複しています: ${id}`)
    seen.add(id)

    const min = readVec3(part.min, `layers.${side}.parts[${label}].min`)
    const max = readVec3(part.max, `layers.${side}.parts[${label}].max`)
    for (let axis = 0; axis < 3; axis += 1) {
      if (min[axis] > max[axis]) {
        throw new Error(`layers.${side}.parts[${label}] の min/max が逆転しています`)
      }
    }

    const sideValue = part.side
    return {
      label,
      id,
      name: readString(part.name, `layers.${side}.parts[${label}].name`),
      group: readOptionalString(part.group) ?? side,
      side: sideValue === 'L' || sideValue === 'R' ? sideValue : 'M',
      fma: readOptionalString(part.fma) ?? null,
      min,
      max,
    }
  })
  return { parts }
}

export function parsePreviewManifest(raw: unknown): PreviewManifest {
  if (!raw || typeof raw !== 'object') throw new Error('parts.json の形式が不正です')
  const root = raw as Record<string, unknown>
  const layers = root.layers as Record<string, unknown> | undefined
  if (!layers || typeof layers !== 'object') throw new Error('parts.json に layers がありません')

  const source = (root.source ?? {}) as Record<string, unknown>
  const frame = (root.frame ?? {}) as Record<string, unknown>

  return {
    source: {
      name: readOptionalString(source.name) ?? 'BodyParts3D 4.0',
      attribution:
        readOptionalString(source.attribution) ??
        'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
      url: readOptionalString(source.url) ?? '',
      licence: readOptionalString(source.licence) ?? '',
    },
    frame: {
      name: readOptionalString(frame.name) ?? '',
      scene: readOptionalString(frame.scene) ?? '',
      fromSource: readOptionalString(frame.fromSource) ?? '',
      note: readOptionalString(frame.note) ?? '',
    },
    layers: {
      muscles: parseLayer(layers.muscles, 'muscles'),
      skin: parseLayer(layers.skin, 'skin'),
    },
  }
}

/** Three.js の BufferAttribute 互換（テストでは単純な実装を渡す）。 */
export interface PartLabelAttribute {
  readonly count: number
  readonly normalized?: boolean
  getX(index: number): number
}

/** normalized ushort の属性値を parts 配列の位置へ変換する。 */
export function decodePartLabel(value: number, normalized = true): number {
  if (!Number.isFinite(value)) return -1
  const label = normalized ? Math.round(value * PART_LABEL_SCALE) : Math.round(value)
  return Number.isFinite(label) && label >= 0 ? label : -1
}

export function partLabelAt(attribute: PartLabelAttribute, vertexIndex: number): number {
  if (vertexIndex < 0 || vertexIndex >= attribute.count) return -1
  return decodePartLabel(attribute.getX(vertexIndex), attribute.normalized !== false)
}

export interface TriangleLabels {
  /** 三角形ごとの部位ラベル。頂点間で不一致だった場合は先頭頂点を採用する。 */
  triangleLabels: Uint16Array
  mismatchedTriangles: number
}

export function buildTriangleLabels(
  index: ArrayLike<number>,
  labels: PartLabelAttribute,
): TriangleLabels {
  const triangleCount = Math.floor(index.length / 3)
  const triangleLabels = new Uint16Array(triangleCount)
  let mismatchedTriangles = 0
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const a = partLabelAt(labels, index[triangle * 3])
    const b = partLabelAt(labels, index[triangle * 3 + 1])
    const c = partLabelAt(labels, index[triangle * 3 + 2])
    if (a !== b || b !== c) mismatchedTriangles += 1
    triangleLabels[triangle] = a < 0 ? 0 : a
  }
  return { triangleLabels, mismatchedTriangles }
}

/** 指定部位の三角形だけを参照する index。単一部位の確認や検証に使う。 */
export function extractPartIndex(
  index: ArrayLike<number>,
  triangleLabels: ArrayLike<number>,
  label: number,
): Uint32Array {
  let matches = 0
  for (let triangle = 0; triangle < triangleLabels.length; triangle += 1) {
    if (triangleLabels[triangle] === label) matches += 1
  }
  const result = new Uint32Array(matches * 3)
  let cursor = 0
  for (let triangle = 0; triangle < triangleLabels.length; triangle += 1) {
    if (triangleLabels[triangle] !== label) continue
    const source = triangle * 3
    result[cursor++] = index[source]
    result[cursor++] = index[source + 1]
    result[cursor++] = index[source + 2]
  }
  return result
}

/**
 * ラベルごとの頂点 index 表。可視集合の index を組み立てるたびに
 * 全三角形を走査しなくて済むよう、インストール時に一度だけ作る。
 */
export function buildPartIndexTable(
  index: ArrayLike<number>,
  triangleLabels: ArrayLike<number>,
): Map<number, Uint32Array> {
  const counts = countTrianglesByLabel(triangleLabels)
  const table = new Map<number, Uint32Array>()
  for (const [label, triangles] of counts) {
    table.set(label, new Uint32Array(triangles * 3))
  }
  const cursors = new Map<number, number>()
  for (let triangle = 0; triangle < triangleLabels.length; triangle += 1) {
    const label = triangleLabels[triangle]
    const target = table.get(label)
    if (!target) continue
    const cursor = cursors.get(label) ?? 0
    const source = triangle * 3
    target[cursor] = index[source]
    target[cursor + 1] = index[source + 1]
    target[cursor + 2] = index[source + 2]
    cursors.set(label, cursor + 3)
  }
  return table
}

export function countTrianglesByLabel(triangleLabels: ArrayLike<number>): Map<number, number> {
  const counts = new Map<number, number>()
  for (let i = 0; i < triangleLabels.length; i += 1) {
    const label = triangleLabels[i]
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return counts
}

export interface LabelRange {
  min: number
  max: number
  distinct: number
}

export function inspectLabels(triangleLabels: ArrayLike<number>): LabelRange {
  const seen = new Set<number>()
  let min = Number.POSITIVE_INFINITY
  let max = -1
  for (let i = 0; i < triangleLabels.length; i += 1) {
    const label = triangleLabels[i]
    seen.add(label)
    if (label < min) min = label
    if (label > max) max = label
  }
  return { min: seen.size > 0 ? min : -1, max, distinct: seen.size }
}

export interface PartBounds {
  min: Vec3
  max: Vec3
}

export function unionPartBounds(parts: Iterable<PreviewPart>): PartBounds | null {
  let hasValue = false
  const min: Vec3 = [0, 0, 0]
  const max: Vec3 = [0, 0, 0]
  for (const part of parts) {
    if (!hasValue) {
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = part.min[axis]
        max[axis] = part.max[axis]
      }
      hasValue = true
      continue
    }
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], part.min[axis])
      max[axis] = Math.max(max[axis], part.max[axis])
    }
  }
  return hasValue ? { min, max } : null
}

export function matchesPartQuery(part: PreviewPart, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [part.name, part.id, part.fma ?? '', part.japaneseName ?? ''].some((value) =>
    value.toLowerCase().includes(needle),
  )
}

export function filterParts(parts: PreviewPart[], query: string): PreviewPart[] {
  return parts.filter((part) => matchesPartQuery(part, query))
}

/**
 * FMA が一致した部位だけ既存カタログの日本語名を補完する。
 * 一致しない部位は配布英語名のまま残し、存在しない FMA / ELEMENT を作らない。
 */
export function applyCatalogNames(
  parts: PreviewPart[],
  concepts: Record<string, { japaneseName?: string } | undefined>,
): PreviewPart[] {
  return parts.map((part) => {
    if (!part.fma) return part
    const concept = concepts[part.fma]
    if (!concept?.japaneseName) return part
    return { ...part, japaneseName: concept.japaneseName, catalogConceptId: part.fma }
  })
}

/** 試用で形状を確認する対象。parts.json の id を直接指定する。 */
export const PREVIEW_FOCUS_PART_IDS = [
  'left-pectoralis-minor',
  'right-pectoralis-minor',
  'left-scalenus-anterior',
  'left-scalenus-medius',
  'left-scalenus-posterior',
  'right-scalenus-anterior',
  'right-scalenus-medius',
  'right-scalenus-posterior',
] as const

export function findPartByLabel(parts: PreviewPart[], label: number): PreviewPart | null {
  return parts[label] ?? null
}
