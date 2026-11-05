/**
 * 軽量GLBモードの表示状態と、そこから導く可視性・色の規則。
 *
 * 状態の所有者は App.vue。ここには初期値・リセット規則・集合操作・
 * 描画計画の純粋関数だけを置き、Three.js に依存させない（単体テスト対象）。
 */

export interface PreviewDisplayState {
  selectedLabel: number | null
  /** 注目部位。追加順を保持し、重複しない。 */
  focusLabels: number[]
  /** 非表示部位。選択・注目・詳細要求より優先する。 */
  hiddenLabels: number[]
  /** 注目が1件以上あるときだけ注目外を隠す。 */
  focusOnly: boolean
  skinVisible: boolean
  skinOpacity: number
  /** 左小胸筋専用の詳細表示要求。選択とは独立。 */
  detailRequested: boolean
}

export const PREVIEW_DEFAULT_SKIN_OPACITY = 0.08

export function createDefaultPreviewDisplayState(): PreviewDisplayState {
  return {
    selectedLabel: null,
    focusLabels: [],
    hiddenLabels: [],
    focusOnly: false,
    skinVisible: true,
    skinOpacity: PREVIEW_DEFAULT_SKIN_OPACITY,
    detailRequested: false,
  }
}

/** モード切り替え用。皮膚設定だけは現在値を残し、他は初期値へ戻す。 */
export function resetPreviewDisplayState(state: PreviewDisplayState): PreviewDisplayState {
  return {
    ...createDefaultPreviewDisplayState(),
    skinVisible: state.skinVisible,
    skinOpacity: state.skinOpacity,
  }
}

export function clonePreviewDisplayState(state: PreviewDisplayState): PreviewDisplayState {
  return { ...state, focusLabels: [...state.focusLabels], hiddenLabels: [...state.hiddenLabels] }
}

export function addFocusLabel(state: PreviewDisplayState, label: number): PreviewDisplayState {
  if (state.focusLabels.includes(label)) return state
  return { ...state, focusLabels: [...state.focusLabels, label] }
}

export function removeFocusLabel(state: PreviewDisplayState, label: number): PreviewDisplayState {
  if (!state.focusLabels.includes(label)) return state
  const focusLabels = state.focusLabels.filter((entry) => entry !== label)
  // 注目が空になったら注目のみ表示は成立しないので解除する。
  return { ...state, focusLabels, focusOnly: focusLabels.length > 0 ? state.focusOnly : false }
}

export function toggleFocusLabel(state: PreviewDisplayState, label: number): PreviewDisplayState {
  return state.focusLabels.includes(label)
    ? removeFocusLabel(state, label)
    : addFocusLabel(state, label)
}

/** 明示的な非表示。すでに非表示なら同じ参照を返す（履歴を増やさないため）。 */
export function hideLabel(state: PreviewDisplayState, label: number): PreviewDisplayState {
  if (state.hiddenLabels.includes(label)) return state
  return { ...state, hiddenLabels: [...state.hiddenLabels, label] }
}

/** 明示的な復帰。隠していなければ同じ参照を返す。 */
export function restoreHiddenLabel(state: PreviewDisplayState, label: number): PreviewDisplayState {
  if (!state.hiddenLabels.includes(label)) return state
  return { ...state, hiddenLabels: state.hiddenLabels.filter((entry) => entry !== label) }
}

export function toggleHiddenLabel(state: PreviewDisplayState, label: number): PreviewDisplayState {
  return state.hiddenLabels.includes(label)
    ? restoreHiddenLabel(state, label)
    : hideLabel(state, label)
}

export function setFocusOnly(state: PreviewDisplayState, focusOnly: boolean): PreviewDisplayState {
  if (!focusOnly) return { ...state, focusOnly: false }
  // 注目0件では注目のみ表示にできない。
  return { ...state, focusOnly: state.focusLabels.length > 0 }
}

export function restoreHiddenLabels(state: PreviewDisplayState): PreviewDisplayState {
  if (state.hiddenLabels.length === 0) return state
  return { ...state, hiddenLabels: [] }
}

export function setDetailRequested(
  state: PreviewDisplayState,
  detailRequested: boolean,
): PreviewDisplayState {
  return { ...state, detailRequested }
}

export interface PreviewRenderPlan {
  /** 低詳細メッシュで描画するラベル。 */
  visibleLabels: number[]
  /** 可視かつ注目されているラベル（選択色は resolvePreviewColorRole が優先する）。 */
  focusLabels: number[]
  /** 可視な選択部位。非表示の場合は null。 */
  selectedLabel: number | null
  focusOnlyActive: boolean
  /** 詳細実体を表示しているラベル。低詳細の visibleLabels からは除外済み。 */
  detailLabel: number | null
}

/**
 * hidden 最優先 → focusOnly → 詳細差し替えの順で可視集合を決める。
 * `detailReadyLabel` は詳細実体が利用可能なラベル（未ロードなら null）。
 */
export function buildPreviewRenderPlan(
  allLabels: readonly number[],
  state: PreviewDisplayState,
  detailReadyLabel: number | null = null,
): PreviewRenderPlan {
  const hidden = new Set(state.hiddenLabels)
  const focus = new Set(state.focusLabels)
  const focusOnlyActive = state.focusOnly && focus.size > 0

  const visible: number[] = []
  for (const label of allLabels) {
    if (hidden.has(label)) continue
    if (focusOnlyActive && !focus.has(label)) continue
    visible.push(label)
  }

  const visibleSet = new Set(visible)
  const focusLabels = state.focusLabels.filter(
    (label) => visibleSet.has(label) && !hidden.has(label),
  )
  const selectedLabel =
    state.selectedLabel !== null && visibleSet.has(state.selectedLabel)
      ? state.selectedLabel
      : null

  const detailLabel =
    detailReadyLabel !== null && visibleSet.has(detailReadyLabel) ? detailReadyLabel : null

  return {
    visibleLabels: detailLabel === null ? visible : visible.filter((label) => label !== detailLabel),
    focusLabels,
    selectedLabel,
    focusOnlyActive,
    detailLabel,
  }
}

export type PreviewColorRole = 'selected' | 'focus' | 'muscle'

/** 選択色 > 注目色 > 通常色。 */
export function resolvePreviewColorRole(label: number, plan: PreviewRenderPlan): PreviewColorRole {
  if (plan.selectedLabel === label) return 'selected'
  if (plan.focusLabels.includes(label)) return 'focus'
  return 'muscle'
}

/**
 * 低詳細メッシュに重ねる overlay のラベル割り当て。
 * 選択色を注目色より優先し、二重着色を避けるため互いに排他にする。
 */
export function selectOverlayLabels(plan: PreviewRenderPlan): {
  focus: number[]
  selected: number[]
} {
  const focus = plan.focusLabels.filter(
    (label) => label !== plan.selectedLabel && label !== plan.detailLabel,
  )
  const selected =
    plan.selectedLabel !== null && plan.selectedLabel !== plan.detailLabel
      ? [plan.selectedLabel]
      : []
  return { focus, selected }
}

/** 描画計画が前回と同じかを判定するための署名。 */
export function previewPlanSignature(
  plan: PreviewRenderPlan,
  colorRoleOfDetail: PreviewColorRole | null = null,
): string {
  return [
    plan.visibleLabels.join(','),
    plan.focusLabels.join(','),
    plan.selectedLabel ?? '-',
    plan.detailLabel ?? '-',
    plan.focusOnlyActive ? 'only' : 'all',
    colorRoleOfDetail ?? '-',
  ].join('|')
}
