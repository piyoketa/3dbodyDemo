/**
 * 既存OBJモードで、クリックした ELEMENT から隠す筋肉概念を解決する。
 *
 * ELEMENT は複数の概念に共有されることがあるため、配列の先頭を主概念として
 * 採用しない。候補が複数、または左右を断定できない概念は自動で隠さず、
 * 影響範囲を示してから明示操作させる。
 */
import type { AtlasCatalog, ConceptRecord } from './anatomyModels'

export function isMuscleConcept(concept: ConceptRecord): boolean {
  return concept.systemIds.includes('muscle')
}

/** 左右を断定できない side。分割・推測はしない。 */
export function isSideAmbiguous(concept: ConceptRecord): boolean {
  return concept.side === 'bilateral' || concept.side === 'unknown'
}

/** ELEMENT に実在する筋肉概念をカタログ順で返す（先頭を主概念にしない）。 */
export function resolveMuscleConceptCandidates(
  catalog: AtlasCatalog,
  elementId: string,
): ConceptRecord[] {
  const element = catalog.elements[elementId]
  if (!element) return []
  const result: ConceptRecord[] = []
  for (const conceptId of element.conceptIds) {
    const concept = catalog.concepts[conceptId]
    if (!concept || !isMuscleConcept(concept)) continue
    if (result.some((entry) => entry.id === conceptId)) continue
    result.push(concept)
  }
  return result
}

/** 1件でも候補欄を経由させる必要があるか。0件は「隠せない」ので false。 */
export function requiresConceptChoice(candidates: readonly ConceptRecord[]): boolean {
  if (candidates.length === 0) return false
  if (candidates.length > 1) return true
  return isSideAmbiguous(candidates[0])
}

/** ELEMENT を共有する他の概念（骨・神経も含む）。 */
export function resolveElementShare(
  catalog: AtlasCatalog,
  elementId: string,
  excludeConceptIds: readonly string[] = [],
): string[] {
  const element = catalog.elements[elementId]
  if (!element) return []
  const exclude = new Set(excludeConceptIds)
  return element.conceptIds.filter((id) => !exclude.has(id) && Boolean(catalog.concepts[id]))
}

export interface ConceptImpact {
  /** 対象概念の実在 ELEMENT。隠すと描画されなくなる。 */
  elementIds: string[]
  /** それらの ELEMENT を共有する他の概念。《共有形状》として表示が消える。 */
  sharedConceptIds: string[]
}

export function resolveConceptImpact(catalog: AtlasCatalog, conceptId: string): ConceptImpact {
  const concept = catalog.concepts[conceptId]
  if (!concept) return { elementIds: [], sharedConceptIds: [] }
  const elementIds = concept.elementIds.filter((id) => Boolean(catalog.elements[id]))
  const shared = new Set<string>()
  for (const elementId of elementIds) {
    for (const otherId of catalog.elements[elementId].conceptIds) {
      if (otherId === conceptId || !catalog.concepts[otherId]) continue
      shared.add(otherId)
    }
  }
  return { elementIds, sharedConceptIds: [...shared] }
}
