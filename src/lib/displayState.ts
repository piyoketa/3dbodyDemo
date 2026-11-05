/**
 * 表示状態の型と、ELEMENT ごとの描画スタイルを決める純粋関数。
 *
 * 優先順位（仕様として固定）:
 *  1. 有効な系統が無い / 明示非表示の概念は非表示（注目や選択で OFF を解除しない）
 *  2. 明示的な部位 opacity 指定（複数ある場合は最小値、非表示が最優先）
 *  3. 部位 opacity 未指定なら注目 ELEMENT は opacity=1 + 注目色
 *  4. それ以外の筋肉は「注目以外を薄く」で 0.08、表層透過で確認済み表層のみ 0.15
 *  5. それ以外は有効系統 opacity の最大値
 *  6. 選択中は色だけを変え、非表示や opacity は変更しない
 */
import type { AtlasCatalog, ConceptRecord, ElementRecord, SystemId } from './anatomyModels'

export interface SystemState {
  enabled: boolean
  opacity: number
}

export interface ConceptOverride {
  hidden?: boolean
  opacity?: number
}

export interface DisplayState {
  systems: Record<SystemId, SystemState>
  conceptOverrides: Record<string, ConceptOverride>
  focusConceptIds: string[]
  dimOthers: boolean
  focusOnly: boolean
  surfaceTransparency: boolean
  selectedElementId: string | null
}

export type ElementEmphasis = 'none' | 'focus' | 'dimmed' | 'hidden'

export interface ElementStyle {
  visible: boolean
  opacity: number
  color: number
  transparent: boolean
  depthWrite: boolean
  emphasis: ElementEmphasis
  selected: boolean
}

export const SYSTEM_COLORS: Record<SystemId, number> = {
  muscle: 0xb8574a,
  skeleton: 0xd9cfb6,
  nerve: 0xe0be4c,
}

export const FOCUS_COLOR = 0x4ea1ff
export const SELECTED_COLOR = 0x7cf7d0
export const DIMMED_OPACITY = 0.08
export const SURFACE_OPACITY = 0.15

export function createDefaultDisplayState(): DisplayState {
  return {
    systems: {
      muscle: { enabled: true, opacity: 1 },
      skeleton: { enabled: true, opacity: 0.55 },
      nerve: { enabled: false, opacity: 1 },
    },
    conceptOverrides: {},
    focusConceptIds: [],
    dimOthers: false,
    focusOnly: false,
    surfaceTransparency: false,
    selectedElementId: null,
  }
}

export function cloneDisplayState(state: DisplayState): DisplayState {
  return {
    systems: {
      muscle: { ...state.systems.muscle },
      skeleton: { ...state.systems.skeleton },
      nerve: { ...state.systems.nerve },
    },
    conceptOverrides: Object.fromEntries(
      Object.entries(state.conceptOverrides).map(([id, override]) => [id, { ...override }]),
    ),
    focusConceptIds: [...state.focusConceptIds],
    dimOthers: state.dimOthers,
    focusOnly: state.focusOnly,
    surfaceTransparency: state.surfaceTransparency,
    selectedElementId: state.selectedElementId,
  }
}

/** 明示的な非表示。すでに非表示なら同じ参照を返す（履歴を増やさないため）。 */
export function hideConcept(
  overrides: Record<string, ConceptOverride>,
  conceptId: string,
): Record<string, ConceptOverride> {
  if (overrides[conceptId]?.hidden) return overrides
  return { ...overrides, [conceptId]: { ...overrides[conceptId], hidden: true } }
}

/** hidden だけを外し、同じ override の opacity は保持する。空になったら削除する。 */
export function restoreConceptHidden(
  overrides: Record<string, ConceptOverride>,
  conceptId: string,
): Record<string, ConceptOverride> {
  const current = overrides[conceptId]
  if (!current?.hidden) return overrides
  const next: ConceptOverride = { ...current }
  delete next.hidden
  const result = { ...overrides }
  if (Object.keys(next).length === 0) delete result[conceptId]
  else result[conceptId] = next
  return result
}

/** 明示的に隠した概念だけを解除する。opacity などの指定は保持する。 */
export function restoreAllHiddenConcepts(
  overrides: Record<string, ConceptOverride>,
): Record<string, ConceptOverride> {
  const hiddenIds = hiddenConceptIds(overrides)
  if (hiddenIds.length === 0) return overrides
  let result = overrides
  for (const conceptId of hiddenIds) result = restoreConceptHidden(result, conceptId)
  return result
}

export function hiddenConceptIds(overrides: Record<string, ConceptOverride>): string[] {
  return Object.entries(overrides)
    .filter(([, override]) => override.hidden === true)
    .map(([conceptId]) => conceptId)
}

export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(1, Math.max(0, value))
}

export function isSuperficialElement(
  element: ElementRecord,
  concepts: Record<string, ConceptRecord>,
): boolean {
  let hasMuscleConcept = false
  for (const conceptId of element.conceptIds) {
    const concept = concepts[conceptId]
    if (!concept || !concept.systemIds.includes('muscle')) continue
    hasMuscleConcept = true
    if (concept.depth !== 'superficial') return false
  }
  return hasMuscleConcept
}

export function resolveElementStyle(
  element: ElementRecord,
  concepts: Record<string, ConceptRecord>,
  state: DisplayState,
): ElementStyle {
  const hidden: ElementStyle = {
    visible: false,
    opacity: 0,
    color: 0x000000,
    transparent: false,
    depthWrite: false,
    emphasis: 'hidden',
    selected: false,
  }

  const enabledSystems = element.systemIds.filter((id) => state.systems[id]?.enabled)
  if (enabledSystems.length === 0) return hidden

  let overrideHidden = false
  let overrideOpacity: number | null = null
  for (const conceptId of element.conceptIds) {
    const override = state.conceptOverrides[conceptId]
    if (!override) continue
    if (override.hidden) overrideHidden = true
    if (typeof override.opacity === 'number') {
      const value = clampOpacity(override.opacity)
      overrideOpacity = overrideOpacity === null ? value : Math.min(overrideOpacity, value)
    }
  }
  if (overrideHidden) return hidden

  const focusSet = new Set(state.focusConceptIds)
  const isFocus = element.conceptIds.some((id) => focusSet.has(id))
  if (state.focusOnly && state.focusConceptIds.length > 0 && !isFocus) return hidden

  const maxSystemOpacity = enabledSystems.reduce(
    (max, id) => Math.max(max, clampOpacity(state.systems[id].opacity)),
    0,
  )
  const isMuscle = element.systemIds.includes('muscle')

  let opacity: number
  let emphasis: ElementEmphasis = 'none'
  if (overrideOpacity !== null) {
    opacity = overrideOpacity
    emphasis = isFocus ? 'focus' : 'none'
  } else if (isFocus) {
    opacity = 1
    emphasis = 'focus'
  } else if (isMuscle && state.dimOthers && state.focusConceptIds.length > 0) {
    opacity = DIMMED_OPACITY
    emphasis = 'dimmed'
  } else if (isMuscle && state.surfaceTransparency && isSuperficialElement(element, concepts)) {
    opacity = SURFACE_OPACITY
    emphasis = 'dimmed'
  } else {
    opacity = maxSystemOpacity
  }

  if (opacity <= 0.001) return hidden

  const primarySystem = enabledSystems[0]
  const baseColor = SYSTEM_COLORS[primarySystem] ?? SYSTEM_COLORS.muscle
  const selected = state.selectedElementId === element.id
  const color = selected ? SELECTED_COLOR : emphasis === 'focus' ? FOCUS_COLOR : baseColor
  const transparent = opacity < 1

  return {
    visible: true,
    opacity,
    color,
    transparent,
    depthWrite: !transparent,
    emphasis,
    selected,
  }
}

export interface StyleSummary {
  visible: number
  focus: number
  dimmed: number
}

export function summarizeStyles(styles: Iterable<ElementStyle>): StyleSummary {
  const summary: StyleSummary = { visible: 0, focus: 0, dimmed: 0 }
  for (const style of styles) {
    if (!style.visible) continue
    summary.visible += 1
    if (style.emphasis === 'focus') summary.focus += 1
    if (style.emphasis === 'dimmed') summary.dimmed += 1
  }
  return summary
}

/** 表示状態から、読み込みが必要な ELEMENT ID を優先度付きで求める（0 が最優先）。 */
export function collectLoadPlan(
  catalog: AtlasCatalog,
  state: DisplayState,
): { elementId: string; priority: number }[] {
  const focusSet = new Set(state.focusConceptIds)
  const basePriority: Record<SystemId, number> = { muscle: 1, skeleton: 2, nerve: 3 }
  const plan: { elementId: string; priority: number }[] = []
  for (const element of Object.values(catalog.elements)) {
    const style = resolveElementStyle(element, catalog.concepts, state)
    if (!style.visible) continue
    const isFocus = element.conceptIds.some((id) => focusSet.has(id))
    const systemPriority = Math.min(...element.systemIds.map((id) => basePriority[id] ?? 4))
    plan.push({ elementId: element.id, priority: isFocus ? 0 : systemPriority })
  }
  plan.sort((a, b) => a.priority - b.priority || a.elementId.localeCompare(b.elementId))
  return plan
}
