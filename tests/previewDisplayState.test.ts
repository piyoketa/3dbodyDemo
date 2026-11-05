import { describe, expect, it } from 'vitest'
import {
  addFocusLabel,
  buildPreviewRenderPlan,
  createDefaultPreviewDisplayState,
  hideLabel,
  previewPlanSignature,
  removeFocusLabel,
  resetPreviewDisplayState,
  resolvePreviewColorRole,
  restoreHiddenLabel,
  restoreHiddenLabels,
  selectOverlayLabels,
  setDetailRequested,
  setFocusOnly,
  toggleHiddenLabel,
  type PreviewDisplayState,
} from '../src/lib/previewDisplayState'

const LABELS = [0, 1, 2, 3, 4]

function state(patch: Partial<PreviewDisplayState> = {}): PreviewDisplayState {
  return { ...createDefaultPreviewDisplayState(), ...patch }
}

describe('初期値とリセット', () => {
  it('初期値は全身表示・注目なし・詳細要求なし', () => {
    const initial = createDefaultPreviewDisplayState()
    expect(initial.selectedLabel).toBeNull()
    expect(initial.focusLabels).toEqual([])
    expect(initial.hiddenLabels).toEqual([])
    expect(initial.focusOnly).toBe(false)
    expect(initial.skinVisible).toBe(true)
    expect(initial.detailRequested).toBe(false)
  })

  it('モード切り替えのリセットは皮膚設定だけを残す', () => {
    const current = state({
      selectedLabel: 2,
      focusLabels: [2, 3],
      hiddenLabels: [1],
      focusOnly: true,
      detailRequested: true,
      skinVisible: false,
      skinOpacity: 0.42,
    })
    const reset = resetPreviewDisplayState(current)
    expect(reset).toEqual({
      ...createDefaultPreviewDisplayState(),
      skinVisible: false,
      skinOpacity: 0.42,
    })
    expect(reset.focusLabels).toEqual([])
    expect(reset.detailRequested).toBe(false)
  })
})

describe('集合操作', () => {
  it('注目は追加順を保ち重複しない', () => {
    const first = addFocusLabel(state(), 3)
    const second = addFocusLabel(first, 1)
    const again = addFocusLabel(second, 3)
    expect(again.focusLabels).toEqual([3, 1])
    expect(again).toBe(second)
  })

  it('最後の注目を解除すると注目のみ表示も解除する', () => {
    const withFocus = setFocusOnly(addFocusLabel(state(), 4), true)
    expect(withFocus.focusOnly).toBe(true)
    const cleared = removeFocusLabel(withFocus, 4)
    expect(cleared.focusLabels).toEqual([])
    expect(cleared.focusOnly).toBe(false)
  })

  it('注目0件では注目のみ表示を有効にしない', () => {
    expect(setFocusOnly(state(), true).focusOnly).toBe(false)
    expect(setFocusOnly(state({ focusLabels: [1] }), true).focusOnly).toBe(true)
    expect(setFocusOnly(state({ focusLabels: [1], focusOnly: true }), false).focusOnly).toBe(false)
  })

  it('非表示は注目と独立して切り替わり、一括復帰できる', () => {
    const hidden = toggleHiddenLabel(toggleHiddenLabel(state(), 2), 3)
    expect(hidden.hiddenLabels).toEqual([2, 3])
    expect(toggleHiddenLabel(hidden, 2).hiddenLabels).toEqual([3])
    expect(restoreHiddenLabels(hidden).hiddenLabels).toEqual([])
    expect(restoreHiddenLabels(state())).toEqual(state())
  })

  it('詳細要求は選択と独立している', () => {
    const requested = setDetailRequested(state({ selectedLabel: 1 }), true)
    expect(requested.detailRequested).toBe(true)
    expect(requested.selectedLabel).toBe(1)
  })

  it('明示的な hide は冪等で、重複した履歴を作らない', () => {
    const first = hideLabel(state(), 4)
    expect(first.hiddenLabels).toEqual([4])
    const again = hideLabel(first, 4)
    expect(again).toBe(first)
  })

  it('明示的な復帰は隠していなければ状態を変えない', () => {
    const hidden = hideLabel(state(), 4)
    expect(restoreHiddenLabel(hidden, 4).hiddenLabels).toEqual([])
    const untouched = state()
    expect(restoreHiddenLabel(untouched, 4)).toBe(untouched)
  })

  it('hide と復帰を繰り返しても他の集合を変えない', () => {
    const base = state({ selectedLabel: 2, focusLabels: [2], focusOnly: true })
    const hidden = hideLabel(base, 3)
    const restored = restoreHiddenLabel(hidden, 3)
    expect(restored).toEqual(base)
  })
})

describe('可視集合と色の優先順位', () => {
  it('hidden は選択・注目・focusOnly より優先する', () => {
    const plan = buildPreviewRenderPlan(
      LABELS,
      state({ focusOnly: true, focusLabels: [1, 2], hiddenLabels: [2] }),
    )
    expect(plan.visibleLabels).toEqual([1])
    expect(plan.focusLabels).toEqual([1])
    expect(plan.focusOnlyActive).toBe(true)
  })

  it('非表示にした選択部位は selectedLabel から外して描画しない', () => {
    const plan = buildPreviewRenderPlan(LABELS, state({ selectedLabel: 3, hiddenLabels: [3] }))
    expect(plan.selectedLabel).toBeNull()
    expect(plan.visibleLabels).toEqual([0, 1, 2, 4])
  })

  it('注目が空なら focusOnly が立っていても全体を表示する', () => {
    const plan = buildPreviewRenderPlan(LABELS, state({ focusOnly: true }))
    expect(plan.focusOnlyActive).toBe(false)
    expect(plan.visibleLabels).toEqual(LABELS)
  })

  it('選択色は注目色より優先する', () => {
    const plan = buildPreviewRenderPlan(LABELS, state({ selectedLabel: 1, focusLabels: [1, 2] }))
    expect(resolvePreviewColorRole(1, plan)).toBe('selected')
    expect(resolvePreviewColorRole(2, plan)).toBe('focus')
    expect(resolvePreviewColorRole(0, plan)).toBe('muscle')
  })

  it('overlay は選択と注目を排他にし、非表示部位を含めない', () => {
    const plan = buildPreviewRenderPlan(
      LABELS,
      state({ selectedLabel: 1, focusLabels: [1, 2, 3], hiddenLabels: [3] }),
    )
    const labels = selectOverlayLabels(plan)
    expect(labels.selected).toEqual([1])
    expect(labels.focus).toEqual([2])
  })

  it('詳細実体があるときだけ低詳細から対象を外す', () => {
    const withDetail = buildPreviewRenderPlan(LABELS, state({ selectedLabel: 2 }), 2)
    expect(withDetail.detailLabel).toBe(2)
    expect(withDetail.visibleLabels).toEqual([0, 1, 3, 4])
    expect(selectOverlayLabels(withDetail)).toEqual({ focus: [], selected: [] })

    const hiddenDetail = buildPreviewRenderPlan(LABELS, state({ hiddenLabels: [2] }), 2)
    expect(hiddenDetail.detailLabel).toBeNull()
    expect(hiddenDetail.visibleLabels).toEqual([0, 1, 3, 4])

    const notRequested = buildPreviewRenderPlan(LABELS, state(), null)
    expect(notRequested.detailLabel).toBeNull()
    expect(notRequested.visibleLabels).toEqual(LABELS)
  })

  it('可視計画が変わらなければ署名も変わらない', () => {
    const a = buildPreviewRenderPlan(LABELS, state({ focusLabels: [1] }))
    const b = buildPreviewRenderPlan(LABELS, state({ focusLabels: [1], detailRequested: true }))
    expect(previewPlanSignature(a)).toBe(previewPlanSignature(b))
    const c = buildPreviewRenderPlan(LABELS, state({ focusLabels: [1], focusOnly: true }))
    expect(previewPlanSignature(a)).not.toBe(previewPlanSignature(c))
  })
})
