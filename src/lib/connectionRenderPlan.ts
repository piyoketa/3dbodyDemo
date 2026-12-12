/**
 * 関係性メモの描画計画（DOM / Three.js 非依存）。
 *
 * FMA 概念 → カタログ ELEMENT → 軽量 GLB の part label を多対多で解決し、
 * 高精細 OBJ が揃うまでは GLB を関連 fallback として残す。
 * 未収録・未対応は描画対象から外すだけで、元の文章と ID は変更しない。
 */
import type { AtlasCatalog, ConceptSide, ElementRecord } from './anatomyModels'
import type { ConnectionMemo, MemoRelationshipKind, PainAnchor } from './connectionMemos'
import { resolveMemoRelationship } from './connectionMemos'
import type { PreviewManifest } from './lightweightParts'
import type { ConceptState } from './connectionMemoState'
import { connectionConceptName } from '../data/connectionMemoDefaults'

export interface ConnectionViewRequest {
  memoId: string | null
  title: string
  relatedConceptIds: string[]
  tightConceptIds: string[]
  weakConceptIds: string[]
  painPoints: {
    id: string
    symptom: string
    regionLabel: string
    anchor: PainAnchor | null
  }[]
  relationshipKind: MemoRelationshipKind
  camera: { position: [number, number, number]; target: [number, number, number] }
  showLabels: boolean
  /** true のときだけ高精細 OBJ を読み込む。未指定・false は軽量 GLB のみで描画する。 */
  highRes?: boolean
}

export function createConnectionViewRequest(
  memo: ConnectionMemo,
  options?: { showLabels?: boolean; highRes?: boolean },
): ConnectionViewRequest {
  return {
    memoId: memo.id,
    title: memo.title,
    relatedConceptIds: [...memo.relatedConceptIds],
    tightConceptIds: [...memo.tightConceptIds],
    weakConceptIds: [...memo.weakConceptIds],
    painPoints: memo.painPoints.map((pain) => ({
      id: pain.id,
      symptom: pain.symptom,
      regionLabel: pain.regionLabel,
      anchor: pain.anchor
        ? {
            elementId: pain.anchor.elementId,
            localPosition: [...pain.anchor.localPosition],
            localNormal: [...pain.anchor.localNormal],
          }
        : null,
    })),
    relationshipKind: resolveMemoRelationship(memo).kind,
    camera: {
      position: [...memo.camera.position],
      target: [...memo.camera.target],
    },
    showLabels: options?.showLabels ?? true,
    highRes: options?.highRes ?? true,
  }
}

export interface ConnectionPlanConcept {
  conceptId: string
  name: string
  englishName: string
  side: ConceptSide | 'unknown'
  state: ConceptState
  elementIds: string[]
  glbLabels: number[]
  /** 元 OBJ 座標系の [minX,minY,minZ,maxX,maxY,maxZ]。 */
  sourceBounds: [number, number, number, number, number, number] | null
  /** カタログで ELEMENT まで解決できたか。 */
  resolved: boolean
}

export interface ConnectionPlanElement {
  elementId: string
  url: string
  conceptIds: string[]
  state: ConceptState
  tissue?: ElementRecord['tissue']
  doubleSided?: boolean
}

export interface ConnectionPlanPainPoint {
  id: string
  symptom: string
  regionLabel: string
  anchor: PainAnchor | null
  /** anchor の ELEMENT がカタログに存在するか。 */
  anchorResolved: boolean
}

export interface ConnectionRenderPlan {
  request: ConnectionViewRequest
  concepts: ConnectionPlanConcept[]
  elements: ConnectionPlanElement[]
  requiredElementIds: string[]
  loadedElementIds: string[]
  pendingElementIds: string[]
  /** 高精細 OBJ が揃うまで GLB のまま表示する関連 label。 */
  fallbackLabels: number[]
  /** 高精細 OBJ に置き換え、背景 GLB から除外する label。 */
  replacedLabels: number[]
  /** 背景として灰色表示する label。 */
  backgroundLabels: number[]
  allLabels: number[]
  painPoints: ConnectionPlanPainPoint[]
  warnings: string[]
}

function stateOf(conceptId: string, tight: ReadonlySet<string>, weak: ReadonlySet<string>): ConceptState {
  const isTight = tight.has(conceptId)
  const isWeak = weak.has(conceptId)
  if (isTight && isWeak) return 'both'
  if (isTight) return 'tight'
  if (isWeak) return 'weak'
  return 'none'
}

function mergeState(a: ConceptState, b: ConceptState): ConceptState {
  if (a === 'none') return b
  if (b === 'none') return a
  if (a === b) return a
  return 'both'
}

function unionBounds(
  elementIds: readonly string[],
  catalog: AtlasCatalog,
): [number, number, number, number, number, number] | null {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  let found = false
  for (const elementId of elementIds) {
    const bounds = catalog.bounds[elementId]
    if (!bounds || bounds.length !== 6) continue
    found = true
    minX = Math.min(minX, bounds[0])
    minY = Math.min(minY, bounds[1])
    minZ = Math.min(minZ, bounds[2])
    maxX = Math.max(maxX, bounds[3])
    maxY = Math.max(maxY, bounds[4])
    maxZ = Math.max(maxZ, bounds[5])
  }
  return found ? [minX, minY, minZ, maxX, maxY, maxZ] : null
}

export function resolveConnectionRenderPlan(
  request: ConnectionViewRequest,
  catalog: AtlasCatalog,
  manifest: PreviewManifest,
  loadedElementIds: ReadonlySet<string> = new Set(),
): ConnectionRenderPlan {
  const warnings: string[] = []
  const muscles = manifest.layers.muscles.parts
  const allLabels = muscles.map((part) => part.label)
  const labelsByFma = new Map<string, number[]>()
  for (const part of muscles) {
    if (!part.fma) continue
    const labels = labelsByFma.get(part.fma) ?? []
    labels.push(part.label)
    labelsByFma.set(part.fma, labels)
  }

  const useHighRes = request.highRes !== false
  const tight = new Set(request.tightConceptIds)
  const weak = new Set(request.weakConceptIds)
  const concepts: ConnectionPlanConcept[] = []
  const elementMap = new Map<string, ConnectionPlanElement>()
  const requiredElementIds: string[] = []
  const seenConcepts = new Set<string>()

  for (const conceptId of request.relatedConceptIds) {
    if (seenConcepts.has(conceptId)) continue
    seenConcepts.add(conceptId)
    const record = catalog.concepts[conceptId]
    if (!record) {
      warnings.push(`カタログにない概念のため描画しません: ${conceptId}`)
      concepts.push({
        conceptId,
        name: conceptId,
        englishName: conceptId,
        side: 'unknown',
        state: stateOf(conceptId, tight, weak),
        elementIds: [],
        glbLabels: [],
        sourceBounds: null,
        resolved: false,
      })
      continue
    }
    if (!record.systemIds.includes('muscle')) {
      warnings.push(`筋肉以外の概念のため描画しません: ${conceptId}`)
    }
    const elementIds = record.elementIds.filter((elementId) => Boolean(catalog.elements[elementId]))
    if (elementIds.length !== record.elementIds.length) {
      warnings.push(`カタログで解決できない ELEMENT があります: ${conceptId}`)
    }
    const glbLabels = labelsByFma.get(conceptId) ?? []
    if (glbLabels.length === 0 && (useHighRes ? record.sourceId !== 'z-anatomy' : true)) {
      warnings.push(
        useHighRes
          ? `軽量GLBに対応する部位がない概念です（OBJでのみ表示します）: ${conceptId}`
          : `軽量GLBに未収録の部位のため省略されます: ${conceptId}`,
      )
    }
    const state = stateOf(conceptId, tight, weak)
    concepts.push({
      conceptId,
      name: connectionConceptName(conceptId, record),
      englishName: record.englishName,
      side: record.side,
      state,
      elementIds,
      glbLabels,
      sourceBounds: unionBounds(elementIds, catalog),
      resolved: useHighRes ? elementIds.length > 0 : glbLabels.length > 0 || elementIds.length > 0,
    })
    if (useHighRes) {
      for (const elementId of elementIds) {
        const existing = elementMap.get(elementId)
        if (existing) {
          existing.state = mergeState(existing.state, state)
          if (!existing.conceptIds.includes(conceptId)) existing.conceptIds.push(conceptId)
          continue
        }
        const element = catalog.elements[elementId]
        elementMap.set(elementId, {
          elementId,
          url: element.url,
          conceptIds: [conceptId],
          state,
          tissue: element.tissue,
          doubleSided: element.doubleSided,
        })
        requiredElementIds.push(elementId)
      }
    }
  }

  const loaded = new Set(requiredElementIds.filter((id) => loadedElementIds.has(id)))
  const pending = requiredElementIds.filter((id) => !loaded.has(id))

  const conceptFullyLoaded = new Map(
    concepts.map((concept) => [
      concept.conceptId,
      concept.elementIds.length > 0 && concept.elementIds.every((id) => loaded.has(id)),
    ]),
  )
  const labelOwners = new Map<number, string[]>()
  for (const concept of concepts) {
    for (const label of concept.glbLabels) {
      const owners = labelOwners.get(label) ?? []
      if (!owners.includes(concept.conceptId)) owners.push(concept.conceptId)
      labelOwners.set(label, owners)
    }
  }
  const relatedLabels = new Set<number>(labelOwners.keys())
  const fallback: number[] = []
  const replaced: number[] = []
  for (const label of relatedLabels) {
    const owners = labelOwners.get(label) ?? []
    const pendingOwner = owners.some((conceptId) => !conceptFullyLoaded.get(conceptId))
    if (pendingOwner) fallback.push(label)
    else replaced.push(label)
  }
  fallback.sort((a, b) => a - b)
  replaced.sort((a, b) => a - b)
  const excluded = new Set([...fallback, ...replaced])
  const backgroundLabels = allLabels.filter((label) => !excluded.has(label))

  const painPoints = request.painPoints.map((pain) => {
    const anchorResolved = pain.anchor ? Boolean(catalog.elements[pain.anchor.elementId]) : false
    if (pain.anchor && !anchorResolved) {
      warnings.push(`痛み位置の ELEMENT がカタログにありません: ${pain.anchor.elementId}`)
    }
    return { ...pain, anchorResolved }
  })

  return {
    request,
    concepts,
    elements: [...elementMap.values()],
    requiredElementIds,
    loadedElementIds: [...loaded],
    pendingElementIds: pending,
    fallbackLabels: fallback,
    replacedLabels: replaced,
    backgroundLabels,
    allLabels,
    painPoints,
    warnings: [...new Set(warnings)],
  }
}

/** 計画の同一性判定用。カメラと痛み位置の変更も含める。 */
export function connectionPlanSignature(plan: ConnectionRenderPlan | null): string {
  if (!plan) return ''
  const states = plan.concepts.map((concept) => `${concept.conceptId}:${concept.state}`).join(',')
  const pains = plan.painPoints
    .map((pain) => (pain.anchor ? `${pain.id}@${pain.anchor.elementId}` : `${pain.id}@null`))
    .join(',')
  return [
    plan.request.memoId ?? '',
    plan.request.highRes ? 'hi' : 'lo',
    plan.request.camera.position.join('/'),
    plan.request.camera.target.join('/'),
    states,
    plan.fallbackLabels.join('.'),
    plan.replacedLabels.join('.'),
    plan.loadedElementIds.join('.'),
    pains,
  ].join('|')
}

export function conceptStateAt(plan: ConnectionRenderPlan, conceptId: string): ConceptState {
  return plan.concepts.find((concept) => concept.conceptId === conceptId)?.state ?? 'none'
}

export function labelConceptIds(plan: ConnectionRenderPlan): Map<number, string[]> {
  const result = new Map<number, string[]>()
  for (const concept of plan.concepts) {
    for (const label of concept.glbLabels) {
      const ids = result.get(label) ?? []
      ids.push(concept.conceptId)
      result.set(label, ids)
    }
  }
  return result
}
