/**
 * 全身アトラスのカタログ型と取得。
 *
 * カタログは scripts/prepare-atlas.mjs が公式配布物から生成する。
 * 名称・IDは公式配布物（isa_parts_list.txt / isa_element_parts.txt /
 * isa_inclusion_relation_list.txt）で確認した値のみを含む。
 */

export type SystemId = 'muscle' | 'skeleton' | 'nerve'
export type BodyRegionId =
  | 'head'
  | 'neck'
  | 'thorax'
  | 'abdomen'
  | 'back'
  | 'pelvis'
  | 'upper-limb'
  | 'lower-limb'
export type ConceptSide = 'left' | 'right' | 'midline' | 'bilateral' | 'unknown'
export type MuscleDepth = 'superficial' | 'deep' | 'mixed' | 'unknown'

export interface ElementRecord {
  /** FJ から始まる ELEMENT ID（OBJ ファイル名と一致） */
  id: string
  /** BASE_URL からの相対パス */
  url: string
  sourceFile: string
  conceptIds: string[]
  systemIds: SystemId[]
  bytes: number
  vertexCount: number
  triangleCount: number
  /** Optional external geometry, kept separate from BodyParts3D FMA/FJ IDs. */
  sourceId?: 'z-anatomy'
  tissue?: 'muscle' | 'fascia' | 'ligament' | 'aponeurosis'
  doubleSided?: boolean
}

export interface ConceptClassification {
  system: string
  region: string
  depth: string
  name: string
}

export interface ConceptRecord {
  id: string
  representationId?: string
  englishName: string
  japaneseName?: string
  aliases: string[]
  side: ConceptSide
  regions: BodyRegionId[]
  systemIds: SystemId[]
  elementIds: string[]
  depth: MuscleDepth
  classification: ConceptClassification
  sourceId?: 'z-anatomy'
  tissue?: 'muscle' | 'fascia' | 'ligament' | 'aponeurosis'
}

export interface RegionRecord {
  id: BodyRegionId
  labelJa: string
  labelEn: string
}

export interface SystemCount {
  id: SystemId
  labelJa: string
  concepts: number
  elements: number
  bytes: number
  vertices: number
  triangles: number
  recordedInSubtree: number
}

export interface CatalogMeta {
  generatedAt: string
  generator: string
  source: typeof DATA_SOURCE
  inputs: { role: string; path: string; sha256: string; bytes: number }[]
  models: {
    directory: string
    elementCount: number
    totalBytes: number
    totalVertices: number
    totalTriangles: number
  }
  counts: {
    concepts: number
    elements: number
    bytes: number
    vertices: number
    triangles: number
    systems: SystemCount[]
  }
  curation: { systemBasis: string; regionBasis: string; depthBasis: string }
}

export interface AtlasCatalog {
  meta: CatalogMeta
  regions: RegionRecord[]
  concepts: Record<string, ConceptRecord>
  elements: Record<string, ElementRecord>
  conceptIndex: string[]
  elementIndex: string[]
  /** 元 OBJ 座標系（Z 上）での [minX,minY,minZ,maxX,maxY,maxZ] */
  bounds: Record<string, number[]>
}

export const DATA_SOURCE = {
  title: 'BodyParts3D',
  archive: 'isa_BP3D_4.0_obj_99.zip（ポリゴン99%削減版）',
  credit:
    'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  licenseName: 'CC BY 4.0 International',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  downloadUrl: 'https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/download.html',
  readmeUrl: 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README.html',
  licensePageUrl: 'https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/lic.html',
} as const

export const SYSTEM_LABELS: Record<SystemId, string> = {
  muscle: '筋肉',
  skeleton: '骨格',
  nerve: '神経',
}

export const SIDE_LABELS: Record<ConceptSide, string> = {
  left: '左',
  right: '右',
  midline: '正中',
  bilateral: '左右',
  unknown: '不明',
}

export const DEPTH_LABELS: Record<MuscleDepth, string> = {
  superficial: '表層',
  deep: '深層',
  mixed: '混在',
  unknown: '未分類',
}

export const CATALOG_URL = 'atlas/catalog.json'

export function resolveModelUrl(element: ElementRecord): string {
  return `${import.meta.env.BASE_URL}${element.url}`
}

export async function loadAtlasCatalog(signal?: AbortSignal): Promise<AtlasCatalog> {
  const response = await fetch(`${import.meta.env.BASE_URL}${CATALOG_URL}`, { signal })
  if (!response.ok) {
    throw new Error(`カタログを取得できませんでした（HTTP ${response.status}）`)
  }
  const catalog = (await response.json()) as AtlasCatalog
  assertCatalog(catalog)
  return catalog
}

function assertCatalog(catalog: AtlasCatalog): void {
  if (!catalog?.meta || !catalog.concepts || !catalog.elements) {
    throw new Error('カタログの形式が不正です（meta / concepts / elements がありません）')
  }
  const elements = Object.values(catalog.elements)
  if (elements.length === 0) throw new Error('カタログに ELEMENT がありません')
  for (const element of elements) {
    if (!element.id || !element.url || element.conceptIds.length === 0) {
      throw new Error(`ELEMENT レコードが不正です: ${element.id ?? '(id なし)'}`)
    }
    for (const conceptId of element.conceptIds) {
      if (!catalog.concepts[conceptId]) {
        throw new Error(`ELEMENT ${element.id} が未定義の概念 ${conceptId} を参照しています`)
      }
    }
  }
  for (const concept of Object.values(catalog.concepts)) {
    if (concept.elementIds.length === 0) {
      throw new Error(`概念 ${concept.id} に ELEMENT がありません`)
    }
  }
}
