import type { AtlasCatalog, ConceptRecord, ElementRecord } from './anatomyModels'

export const SUPPLEMENTAL_CATALOG_URL = 'models/z-anatomy/catalog.json'

export interface SupplementalCatalog {
  schemaVersion: 1
  source: { id: 'z-anatomy'; commit: string; credit: string; license: string; licenseUrl: string }
  concepts: Record<string, ConceptRecord>
  elements: Record<string, ElementRecord>
  bounds: Record<string, number[]>
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name}: オブジェクトが必要です`)
  return value as Record<string, unknown>
}

export function parseSupplementalCatalog(value: unknown): SupplementalCatalog {
  const raw = object(value, 'Z-Anatomy')
  if (raw.schemaVersion !== 1) throw new Error('Z-Anatomy: schemaVersionが対応外です')
  const source = object(raw.source, 'source')
  if (source.id !== 'z-anatomy' || ['commit', 'credit', 'license', 'licenseUrl'].some((key) => typeof source[key] !== 'string' || !source[key])) {
    throw new Error('Z-Anatomy: 出典・ライセンスが不正です')
  }
  const concepts = object(raw.concepts, 'concepts')
  const elements = object(raw.elements, 'elements')
  const bounds = object(raw.bounds, 'bounds')
  const nonemptyStrings = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && s.length > 0)
  const tissues = ['muscle', 'fascia', 'ligament', 'aponeurosis']
  if (Object.keys(concepts).length === 0) throw new Error('Z-Anatomy: パーツがありません')
  for (const [id, value] of Object.entries(concepts)) {
    const c = object(value, id)
    if (!id.startsWith('ZA_') || c.id !== id || c.sourceId !== 'z-anatomy' ||
      typeof c.englishName !== 'string' || typeof c.japaneseName !== 'string' ||
      !nonemptyStrings(c.elementIds) || !nonemptyStrings(c.systemIds) || !c.systemIds.includes('muscle') ||
      !nonemptyStrings(c.regions) || !Array.isArray(c.aliases) || !c.aliases.every((s) => typeof s === 'string') ||
      !['left', 'right', 'midline'].includes(String(c.side)) || !['superficial', 'deep', 'mixed'].includes(String(c.depth)) ||
      !tissues.includes(String(c.tissue))) throw new Error(`Z-Anatomy: 概念が不正です: ${id}`)
    object(c.classification, `${id}.classification`)
    for (const eid of c.elementIds) {
      const element = object(elements[eid], eid)
      if (!Array.isArray(element.conceptIds) || !element.conceptIds.includes(id)) throw new Error(`Z-Anatomy: 相互参照が不正です: ${id}`)
    }
  }
  for (const [id, value] of Object.entries(elements)) {
    const e = object(value, id)
    const box = bounds[id]
    if (!id.startsWith('ZA_MESH_') || e.id !== id || e.sourceId !== 'z-anatomy' ||
      typeof e.url !== 'string' || !/^models\/z-anatomy\/[a-z0-9-]+\.obj$/.test(e.url) ||
      !nonemptyStrings(e.conceptIds) || !nonemptyStrings(e.systemIds) || !tissues.includes(String(e.tissue)) ||
      typeof e.doubleSided !== 'boolean' || typeof e.sourceFile !== 'string' ||
      ['bytes', 'vertexCount', 'triangleCount'].some((key) => !Number.isInteger(e[key]) || Number(e[key]) <= 0) ||
      !Array.isArray(box) || box.length !== 6 || !box.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
      box.slice(0, 3).some((n, axis) => n > box[axis + 3])) throw new Error(`Z-Anatomy: 形状レコードが不正です: ${id}`)
    for (const cid of e.conceptIds) {
      const c = object(concepts[cid], cid)
      if (!Array.isArray(c.elementIds) || !c.elementIds.includes(id)) throw new Error(`Z-Anatomy: 未定義の概念: ${cid}`)
    }
  }
  return raw as unknown as SupplementalCatalog
}

export async function loadSupplementalCatalog(signal?: AbortSignal): Promise<SupplementalCatalog> {
  const response = await fetch(`${import.meta.env.BASE_URL}${SUPPLEMENTAL_CATALOG_URL}`, { signal })
  if (!response.ok) throw new Error(`Z-Anatomyを取得できません（HTTP ${response.status}）`)
  return parseSupplementalCatalog(await response.json())
}

/** Merge only in the memo workspace; retain the original atlas unchanged. */
export function mergeSupplementalCatalog(base: AtlasCatalog, addition: SupplementalCatalog): AtlasCatalog {
  for (const id of Object.keys(addition.concepts)) if (base.concepts[id]) throw new Error(`概念IDの衝突: ${id}`)
  for (const id of Object.keys(addition.elements)) if (base.elements[id]) throw new Error(`ELEMENT IDの衝突: ${id}`)
  const concepts = { ...base.concepts, ...addition.concepts }
  const elements = { ...base.elements, ...addition.elements }
  const allConcepts = Object.values(concepts)
  const allElements = Object.values(elements)
  const bytes = allElements.reduce((n, e) => n + e.bytes, 0)
  const vertices = allElements.reduce((n, e) => n + e.vertexCount, 0)
  const triangles = allElements.reduce((n, e) => n + e.triangleCount, 0)
  return {
    ...base, concepts, elements, bounds: { ...base.bounds, ...addition.bounds },
    conceptIndex: Object.keys(concepts).sort(), elementIndex: Object.keys(elements).sort(),
    meta: { ...base.meta,
      models: { ...base.meta.models, elementCount: allElements.length, totalBytes: bytes, totalVertices: vertices, totalTriangles: triangles },
      counts: { concepts: allConcepts.length, elements: allElements.length, bytes, vertices, triangles,
        systems: base.meta.counts.systems.map((s) => {
          const es = allElements.filter((e) => e.systemIds.includes(s.id))
          return { ...s, concepts: allConcepts.filter((c) => c.systemIds.includes(s.id)).length, elements: es.length,
            bytes: es.reduce((n, e) => n + e.bytes, 0), vertices: es.reduce((n, e) => n + e.vertexCount, 0), triangles: es.reduce((n, e) => n + e.triangleCount, 0) }
        }),
      },
    },
  }
}
