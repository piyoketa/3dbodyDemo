<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import AnatomyViewer from './components/AnatomyViewer.vue'
import AtlasControls from './components/AtlasControls.vue'
import StructureBrowser from './components/StructureBrowser.vue'
import LightweightPreview from './components/LightweightPreview.vue'
import LightweightPanel from './components/LightweightPanel.vue'
import ConnectionMemoWorkspace from './components/ConnectionMemoWorkspace.vue'
import {
  DATA_SOURCE,
  SIDE_LABELS,
  SYSTEM_LABELS,
  loadAtlasCatalog,
  type AtlasCatalog,
  type ConceptRecord,
  type SystemId,
} from './lib/anatomyModels'
import {
  createDefaultDisplayState,
  hiddenConceptIds,
  hideConcept,
  restoreAllHiddenConcepts,
  restoreConceptHidden,
  resolveElementStyle,
  type DisplayState,
} from './lib/displayState'
import type {
  ViewerHideRequest,
  ViewerSelection,
  ViewerStatus,
} from './lib/createAnatomyViewer'
import type {
  PreviewHideRequest,
  PreviewSelection,
  PreviewStatus,
} from './lib/createLightweightPreview'
import {
  PREVIEW_PARTS_URL,
  applyCatalogNames,
  parsePreviewManifest,
  type PreviewManifest,
  type PreviewPart,
} from './lib/lightweightParts'
import { findDetailTargetPart } from './lib/previewDetail'
import {
  addFocusLabel,
  createDefaultPreviewDisplayState,
  hideLabel,
  removeFocusLabel,
  resetPreviewDisplayState,
  restoreHiddenLabel,
  restoreHiddenLabels,
  setDetailRequested,
  setFocusOnly,
  type PreviewDisplayState,
} from './lib/previewDisplayState'
import {
  isSideAmbiguous,
  requiresConceptChoice,
  resolveConceptImpact,
  resolveElementShare,
  resolveMuscleConceptCandidates,
} from './lib/hideCandidates'
import { pushHideHistory, removeHideHistory, takeLastHide } from './lib/hideHistory'
import type { ViewDirection } from './lib/anatomicalDirections'
import { EXPLANATION_PRESET, type PresetStage } from './data/explanationPresets'
import { IS_LOW_RES_ONLY } from './lib/runtimeMode'

type ViewMode = 'glb' | 'obj'
type WorkspaceMode = 'atlas' | 'memos'

const workspaceMode = ref<WorkspaceMode>('atlas')
const memoWorkspaceRef = ref<InstanceType<typeof ConnectionMemoWorkspace> | null>(null)
const viewMode = ref<ViewMode>('glb')
const panelOpen = ref(false)
const menuOpen = ref(false)
const selectionExpanded = ref(false)
const catalog = shallowRef<AtlasCatalog | null>(null)
const catalogError = ref('')
const status = ref<ViewerStatus | null>(null)
const selection = ref<ViewerSelection | null>(null)
const notice = ref('')
const viewerRef = ref<InstanceType<typeof AnatomyViewer> | null>(null)
const displayState = reactive<DisplayState>(createDefaultDisplayState())
const activePresetStageIds = ref<string[]>([])

const previewManifest = shallowRef<PreviewManifest | null>(null)
const previewManifestError = ref('')
const previewManifestLoading = ref(false)
const previewStatus = ref<PreviewStatus | null>(null)
const previewSelection = ref<PreviewSelection | null>(null)
const previewRef = ref<InstanceType<typeof LightweightPreview> | null>(null)
/** 軽量GLBモードの表示状態は App が所有する。 */
const previewDisplay = reactive<PreviewDisplayState>(createDefaultPreviewDisplayState())
/** 軽量GLBモードの非表示履歴（label）。OBJ とは独立させ、相互変換しない。 */
const previewHideHistory = ref<number[]>([])
/** 既存OBJモードの非表示履歴（概念ID）。 */
const objectHideHistory = ref<string[]>([])
/** OBJ で隠す筋肉概念を選ばせる候補。null なら候補欄を閉じている。 */
const hideCandidate = ref<{ elementId: string; conceptIds: string[] } | null>(null)

/** OBJ の非表示一覧。正本は hidden 状態で、履歴ではない。 */
const hiddenConcepts = computed(() => {
  const current = catalog.value
  if (!current) return []
  return hiddenConceptIds(displayState.conceptOverrides)
    .map((conceptId) => current.concepts[conceptId])
    .filter((concept): concept is ConceptRecord => Boolean(concept))
    .map((concept) => ({
      concept,
      name: conceptName(concept),
      side: SIDE_LABELS[concept.side],
      shared: sharedConceptSummary(resolveConceptImpact(current, concept.id).sharedConceptIds),
    }))
})

/** 選択中 ELEMENT に対応する筋肉概念。先頭を主概念として採用しない。 */
const selectedMuscleCandidates = computed<ConceptRecord[]>(() => {
  const current = catalog.value
  const elementId = selection.value?.elementId
  if (!current || !elementId) return []
  return resolveMuscleConceptCandidates(current, elementId)
})

const selectedIsAmbiguous = computed(() =>
  selectedMuscleCandidates.value.some((concept) => isSideAmbiguous(concept)),
)

/** 選択中 ELEMENT を共有する他概念。隠すと一緒に消える形状の説明に使う。 */
const selectedSharedConcepts = computed<ConceptRecord[]>(() => {
  const current = catalog.value
  const elementId = selection.value?.elementId
  if (!current || !elementId) return []
  const exclude = selectedMuscleCandidates.value.map((concept) => concept.id)
  return resolveElementShare(current, elementId, exclude)
    .map((conceptId) => current.concepts[conceptId])
    .filter((concept): concept is ConceptRecord => Boolean(concept))
})

const hideCandidateView = computed(() => {
  const state = hideCandidate.value
  const current = catalog.value
  if (!state || !current) return null
  const element = current.elements[state.elementId]
  if (!element) return null
  const candidates = state.conceptIds
    .map((conceptId) => current.concepts[conceptId])
    .filter((concept): concept is ConceptRecord => Boolean(concept))
  if (candidates.length === 0) return null
  return {
    elementId: state.elementId,
    candidates: candidates.map((concept) => ({
      concept,
      name: conceptName(concept),
      side: SIDE_LABELS[concept.side],
      ambiguous: isSideAmbiguous(concept),
      shared: sharedConceptSummary(resolveConceptImpact(current, concept.id).sharedConceptIds),
    })),
    shared: sharedConceptSummary(
      resolveElementShare(current, state.elementId, state.conceptIds),
    ),
  }
})

const abortController = new AbortController()
let noticeTimer = 0

const systemIds: SystemId[] = ['muscle', 'skeleton', 'nerve']

const phaseLabel = computed(() => {
  if (catalogError.value) return 'エラー'
  if (!catalog.value) return 'カタログ読み込み中'
  switch (status.value?.phase) {
    case 'ready':
      return '表示可能'
    case 'partial':
      return '一部のみ表示（読み込み失敗あり）'
    case 'error':
      return '読み込めませんでした'
    default:
      return '読み込み中'
  }
})

const phase = computed(() => (catalogError.value ? 'error' : (status.value?.phase ?? 'loading')))

const progress = computed(() => {
  const counts = status.value?.counts
  if (!counts) return null
  let loaded = 0
  let total = 0
  let failed = 0
  for (const id of systemIds) {
    if (!displayState.systems[id].enabled) continue
    loaded += counts[id].loaded
    total += counts[id].total
    failed += counts[id].failed
  }
  return { loaded, total, failed }
})

const allSystemsOff = computed(() => systemIds.every((id) => !displayState.systems[id].enabled))

const focusCount = computed(() => displayState.focusConceptIds.length)

const catalogSummary = computed(() => {
  const counts = catalog.value?.meta.counts
  if (!counts) return ''
  const parts = counts.systems.map(
    (system) => `${SYSTEM_LABELS[system.id]} ${system.concepts}概念 / ${system.elements} ELEMENT`,
  )
  return `${parts.join('、')}（合計 ${(counts.bytes / 1024 / 1024).toFixed(1)} MB）`
})

onMounted(async () => {
  await Promise.allSettled([loadCatalog(), loadPreviewManifest()])
})

async function loadCatalog(): Promise<void> {
  try {
    catalog.value = await loadAtlasCatalog(abortController.signal)
  } catch (error) {
    if (abortController.signal.aborted) return
    catalogError.value =
      error instanceof Error ? error.message : 'カタログの読み込みに失敗しました。'
  }
}

async function loadPreviewManifest(): Promise<void> {
  if (previewManifestLoading.value) return
  previewManifestLoading.value = true
  previewManifestError.value = ''
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}${PREVIEW_PARTS_URL}`, {
      signal: abortController.signal,
    })
    if (!response.ok) {
      throw new Error(`部位メタデータを取得できませんでした（HTTP ${response.status}）`)
    }
    previewManifest.value = parsePreviewManifest(await response.json())
  } catch (error) {
    if (abortController.signal.aborted) return
    previewManifestError.value =
      error instanceof Error ? error.message : '部位メタデータを読み込めませんでした。'
  } finally {
    previewManifestLoading.value = false
  }
}

function setWorkspaceMode(mode: WorkspaceMode): void {
  if (workspaceMode.value === mode) return
  if (
    workspaceMode.value === 'memos' &&
    memoWorkspaceRef.value?.hasUnsavedDraft() &&
    typeof window !== 'undefined' &&
    !window.confirm('未保存のメモ編集があります。破棄してアトラスへ移動しますか？')
  ) {
    return
  }
  if (workspaceMode.value === 'memos') memoWorkspaceRef.value?.discardDraft()
  workspaceMode.value = mode
  notice.value = ''
  hideCandidate.value = null
  if (mode === 'atlas') {
    if (!catalog.value && !catalogError.value) void loadCatalog()
    if (!previewManifest.value && !previewManifestError.value) void loadPreviewManifest()
  }
}

function retryWorkspaceLoads(): void {
  if (!catalog.value) void loadCatalog()
  if (!previewManifest.value) void loadPreviewManifest()
}

function setViewMode(mode: ViewMode): void {
  if (viewMode.value === mode) return
  viewMode.value = mode
  // 候補欄はモードをまたがない。
  hideCandidate.value = null
  // v-if でビューアを破棄するため、選択・注目・詳細要求は初期値へ戻す。
  // 明示的な非表示と履歴はモードごとに保持し、互いのモードへは反映しない。
  if (mode === 'glb') {
    previewSelection.value = null
    previewStatus.value = null
    const reset = resetPreviewDisplayState(previewDisplay)
    Object.assign(previewDisplay, {
      ...reset,
      hiddenLabels: [...previewDisplay.hiddenLabels],
    })
    if (!previewManifest.value) void loadPreviewManifest()
  } else {
    selection.value = null
    displayState.selectedElementId = null
  }
}

const previewDetailLabel = computed(() => {
  const manifest = previewManifest.value
  return manifest ? findDetailTargetPart(manifest.layers.muscles.parts)?.label ?? null : null
})

function handlePreviewStatus(next: PreviewStatus): void {
  previewStatus.value = next
}

function handlePreviewSelection(next: PreviewSelection | null): void {
  previewSelection.value = next
  previewDisplay.selectedLabel = next?.part.label ?? null
  selectionExpanded.value = false
}

const previewParts = computed<PreviewPart[]>(() => {
  const base = previewManifest.value?.layers.muscles.parts ?? []
  return catalog.value ? applyCatalogNames(base, catalog.value.concepts) : base
})

const selectedPreviewPart = computed<PreviewPart | null>(() => {
  const label = previewDisplay.selectedLabel
  if (label === null) return null
  return previewParts.value[label] ?? null
})

const previewFocusSet = computed(() => new Set(previewDisplay.focusLabels))
const previewHiddenSet = computed(() => new Set(previewDisplay.hiddenLabels))

const hasBottomSelection = computed(() => {
  if (viewMode.value === 'glb') {
    return Boolean(previewSelection.value && selectedPreviewPart.value)
  }
  return Boolean(selection.value || hideCandidateView.value)
})

function togglePanel(): void {
  panelOpen.value = !panelOpen.value
  if (panelOpen.value) menuOpen.value = false
}

function toggleMenu(): void {
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) panelOpen.value = false
}

function selectPreviewPart(label: number | null): void {
  previewDisplay.selectedLabel = label
}

function addPreviewFocus(label: number): void {
  Object.assign(previewDisplay, addFocusLabel(previewDisplay, label))
}

function removePreviewFocus(label: number): void {
  Object.assign(previewDisplay, removeFocusLabel(previewDisplay, label))
}

function previewPartOf(label: number): PreviewPart | null {
  return previewManifest.value?.layers.muscles.parts[label] ?? null
}

function previewPartName(part: PreviewPart): string {
  return part.japaneseName ?? part.name
}

function previewSideLabel(side: PreviewPart['side']): string {
  return side === 'L' ? '左' : side === 'R' ? '右' : '正中'
}

/** 明示的な非表示は冪等。すでに非表示なら履歴も通知も増やさない。 */
function hidePreviewPart(label: number): void {
  const part = previewPartOf(label)
  if (!part) {
    showNotice('対象の部位が見つかりませんでした。')
    return
  }
  const next = hideLabel(previewDisplay, label)
  if (next === previewDisplay) return
  Object.assign(previewDisplay, next)
  previewHideHistory.value = pushHideHistory(previewHideHistory.value, label)
  if (previewDisplay.selectedLabel === label) {
    previewDisplay.selectedLabel = null
    previewSelection.value = null
  }
  showNotice(
    `${previewPartName(part)}（${previewSideLabel(part.side)} / ${part.id}）を非表示にしました。`,
  )
}

function restorePreviewPart(label: number): void {
  const next = restoreHiddenLabel(previewDisplay, label)
  if (next === previewDisplay) return
  Object.assign(previewDisplay, next)
  previewHideHistory.value = removeHideHistory(previewHideHistory.value, label)
  const part = previewPartOf(label)
  const name = part ? previewPartName(part) : `ラベル ${label}`
  showNotice(`${name}の非表示指定を解除しました。表示条件により見えない場合があります。`)
}

function togglePreviewHidden(label: number): void {
  if (previewDisplay.hiddenLabels.includes(label)) restorePreviewPart(label)
  else hidePreviewPart(label)
}

function handlePreviewHideRequest(request: PreviewHideRequest): void {
  hidePreviewPart(request.label)
}

function undoPreviewHide(): void {
  const result = takeLastHide(previewHideHistory.value, (label) =>
    previewDisplay.hiddenLabels.includes(label),
  )
  previewHideHistory.value = result.history
  if (result.id === null) return
  Object.assign(previewDisplay, restoreHiddenLabel(previewDisplay, result.id))
  const part = previewPartOf(result.id)
  const name = part ? previewPartName(part) : `ラベル ${result.id}`
  showNotice(`${name}の非表示指定を解除しました。表示条件により見えない場合があります。`)
}

function restorePreviewHidden(): void {
  if (previewDisplay.hiddenLabels.length === 0) return
  Object.assign(previewDisplay, restoreHiddenLabels(previewDisplay))
  previewHideHistory.value = []
  showNotice('このモードの非表示をすべて解除しました。表示条件により見えない場合があります。')
}

function resetPreviewDisplay(): void {
  const next = resetPreviewDisplayState(previewDisplay)
  Object.assign(previewDisplay, {
    ...createDefaultPreviewDisplayState(),
    skinVisible: next.skinVisible,
    skinOpacity: next.skinOpacity,
  })
  previewHideHistory.value = []
  showNotice('表示設定と非表示設定を初期化しました。')
}

function setPreviewFocusOnly(value: boolean): void {
  Object.assign(previewDisplay, setFocusOnly(previewDisplay, value))
}

function setPreviewDetail(requested: boolean): void {
  Object.assign(previewDisplay, setDetailRequested(previewDisplay, requested))
  const label = previewDetailLabel.value
  if (requested && label !== null) {
    Object.assign(previewDisplay, addFocusLabel(previewDisplay, label))
  }
}

function retryPreviewDetail(): void {
  previewRef.value?.retryDetail()
}

function fitPreviewFocus(): void {
  previewRef.value?.fitFocus()
}

function fitPreviewPart(label: number): void {
  previewRef.value?.fitPart(label)
}

function fitPreviewAll(): void {
  previewRef.value?.fitAll({ direction: 'current', animate: true })
}

function changePreviewView(direction: ViewDirection): void {
  previewRef.value?.setViewDirection(direction)
}

function retryPreviewLayer(layer: 'muscles' | 'skin'): void {
  previewRef.value?.retryLayer(layer)
}

onBeforeUnmount(() => {
  abortController.abort()
  window.clearTimeout(noticeTimer)
})

function showNotice(message: string): void {
  notice.value = message
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    notice.value = ''
  }, 6000)
}

function handleStatusChange(next: ViewerStatus): void {
  status.value = next
}

function handleSelectionChange(next: ViewerSelection | null): void {
  selection.value = next
  displayState.selectedElementId = next?.elementId ?? null
  // 選択が変わったら候補欄は閉じる。
  hideCandidate.value = null
}

function toggleSystem(id: SystemId, enabled: boolean): void {
  displayState.systems[id].enabled = enabled
}

function setSystemOpacity(id: SystemId, value: number): void {
  displayState.systems[id].opacity = value
}

function setOption(key: 'dimOthers' | 'focusOnly' | 'surfaceTransparency', value: boolean): void {
  displayState[key] = value
}

function conceptName(concept: ConceptRecord): string {
  return concept.japaneseName ?? concept.englishName
}

function conceptLabel(concept: ConceptRecord): string {
  return `${conceptName(concept)}（${SIDE_LABELS[concept.side]} / ${concept.id}）`
}

/** 共有形状として一緒に見えなくなる概念の説明。 */
function sharedConceptSummary(conceptIds: readonly string[], limit = 3): string {
  const current = catalog.value
  if (!current) return ''
  const names = conceptIds
    .map((id) => current.concepts[id])
    .filter((concept): concept is ConceptRecord => Boolean(concept))
    .map((concept) => conceptName(concept))
  if (names.length === 0) return ''
  if (names.length <= limit) return names.join('、')
  return `${names.slice(0, limit).join('、')} 他 ${names.length - limit} 件`
}

/** 明示的な非表示は冪等。すでに非表示なら履歴も通知も増やさない。 */
function hideObjectConcept(conceptId: string): void {
  const current = catalog.value
  const concept = current?.concepts[conceptId]
  if (!current || !concept) {
    showNotice('対象の筋肉概念が見つかりませんでした。')
    return
  }
  if (!concept.systemIds.includes('muscle')) {
    showNotice('筋肉概念ではないため非表示にできません。')
    return
  }
  const nextOverrides = hideConcept(displayState.conceptOverrides, conceptId)
  if (nextOverrides === displayState.conceptOverrides) return
  displayState.conceptOverrides = nextOverrides
  objectHideHistory.value = pushHideHistory(objectHideHistory.value, conceptId)
  hideCandidate.value = null

  // 隠れた ELEMENT を選択中なら解除する。別部位の選択は保持する。
  const selectedId = selection.value?.elementId ?? null
  if (selectedId && current.elements[selectedId]) {
    const style = resolveElementStyle(
      current.elements[selectedId],
      current.concepts,
      displayState,
    )
    if (!style.visible) clearSelection()
  }

  const impact = resolveConceptImpact(current, conceptId)
  const shared = sharedConceptSummary(impact.sharedConceptIds)
  const suffix = shared ? ` 共有形状のため ${shared} も表示されません。` : ''
  showNotice(`${conceptLabel(concept)}を非表示にしました。${suffix}`)
}

function restoreObjectConcept(conceptId: string): void {
  const nextOverrides = restoreConceptHidden(displayState.conceptOverrides, conceptId)
  if (nextOverrides === displayState.conceptOverrides) return
  displayState.conceptOverrides = nextOverrides
  objectHideHistory.value = removeHideHistory(objectHideHistory.value, conceptId)
  const concept = catalog.value?.concepts[conceptId]
  const name = concept ? conceptName(concept) : conceptId
  showNotice(`${name}の非表示指定を解除しました。表示条件により見えない場合があります。`)
}

function toggleHidden(conceptId: string): void {
  if (displayState.conceptOverrides[conceptId]?.hidden) restoreObjectConcept(conceptId)
  else hideObjectConcept(conceptId)
}

/** Shift＋クリックの ELEMENT から、隠す筋肉概念を決める。 */
function requestObjectHide(elementId: string): void {
  const current = catalog.value
  if (!current) return
  if (!current.elements[elementId]) {
    showNotice('対象の ELEMENT が見つかりませんでした。')
    return
  }
  const candidates = resolveMuscleConceptCandidates(current, elementId)
  if (candidates.length === 0) {
    showNotice('この位置の最前面は筋肉ではありません。筋肉を指定してください。')
    return
  }
  if (!requiresConceptChoice(candidates)) {
    hideObjectConcept(candidates[0].id)
    return
  }
  // 複数候補・左右不明は自動で隠さず、対象と影響を示してから操作させる。
  hideCandidate.value = { elementId, conceptIds: candidates.map((concept) => concept.id) }
}

function handleObjectHideRequest(request: ViewerHideRequest): void {
  requestObjectHide(request.elementId)
}

function hideObjectCandidate(conceptId: string): void {
  const state = hideCandidate.value
  const current = catalog.value
  if (!state || !current) return
  const element = current.elements[state.elementId]
  const concept = current.concepts[conceptId]
  const stillValid =
    Boolean(element) &&
    Boolean(concept) &&
    element.conceptIds.includes(conceptId) &&
    state.conceptIds.includes(conceptId)
  if (!stillValid) {
    hideCandidate.value = null
    showNotice('候補が古くなったため操作を取り消しました。もう一度選択してください。')
    return
  }
  hideObjectConcept(conceptId)
}

function undoObjectHide(): void {
  const result = takeLastHide(objectHideHistory.value, (conceptId) =>
    Boolean(displayState.conceptOverrides[conceptId]?.hidden),
  )
  objectHideHistory.value = result.history
  if (result.id === null) return
  displayState.conceptOverrides = restoreConceptHidden(displayState.conceptOverrides, result.id)
  const concept = catalog.value?.concepts[result.id]
  const name = concept ? conceptName(concept) : result.id
  showNotice(`${name}の非表示指定を解除しました。表示条件により見えない場合があります。`)
}

function restoreAllObjectHidden(): void {
  if (hiddenConceptIds(displayState.conceptOverrides).length === 0) return
  displayState.conceptOverrides = restoreAllHiddenConcepts(displayState.conceptOverrides)
  objectHideHistory.value = []
  showNotice('このモードの非表示をすべて解除しました。表示条件により見えない場合があります。')
}

function setConceptOpacity(conceptId: string, opacity: number | null): void {
  const current = { ...displayState.conceptOverrides[conceptId] }
  if (opacity === null) delete current.opacity
  else current.opacity = opacity
  if (Object.keys(current).length === 0) delete displayState.conceptOverrides[conceptId]
  else displayState.conceptOverrides[conceptId] = current
}

function toggleFocus(conceptId: string): void {
  const set = new Set(displayState.focusConceptIds)
  if (set.has(conceptId)) set.delete(conceptId)
  else set.add(conceptId)
  displayState.focusConceptIds = [...set]
}

function clearFocus(): void {
  displayState.focusConceptIds = []
}

function fitFocus(): void {
  if (displayState.focusConceptIds.length === 0) return
  viewerRef.value?.fitToConcepts(displayState.focusConceptIds, {
    direction: 'current',
    animate: true,
  })
}

function resetView(): void {
  viewerRef.value?.resetView()
}

function resetDisplay(): void {
  Object.assign(displayState, createDefaultDisplayState())
  activePresetStageIds.value = []
  objectHideHistory.value = []
  hideCandidate.value = null
  viewerRef.value?.resetView()
  showNotice('表示設定とこのモードの非表示設定を初期化しました。')
}

function changeView(direction: ViewDirection): void {
  viewerRef.value?.setViewDirection(direction)
}

function clearSelection(): void {
  selection.value = null
  displayState.selectedElementId = null
}

function retryFailed(): void {
  viewerRef.value?.retryFailed()
}

async function applyPresetStages(stages: PresetStage[]): Promise<void> {
  const conceptIds = [...new Set(stages.flatMap((stage) => stage.conceptIds.map((ref) => ref.id)))]
  displayState.focusConceptIds = conceptIds
  displayState.systems.muscle.enabled = true
  displayState.systems.skeleton.enabled = false
  displayState.systems.nerve.enabled = false
  displayState.dimOthers = true
  displayState.focusOnly = false
  displayState.surfaceTransparency = false
  // プリセットは注目と透過だけを変える。明示的な非表示は保持する。
  for (const conceptId of conceptIds) {
    const current = displayState.conceptOverrides[conceptId]
    if (!current) continue
    const next = { ...current }
    delete next.opacity
    if (Object.keys(next).length === 0) delete displayState.conceptOverrides[conceptId]
    else displayState.conceptOverrides[conceptId] = next
  }
  activePresetStageIds.value = stages.map((stage) => stage.id)
  await nextTick()
  viewerRef.value?.fitToConcepts(conceptIds, {
    direction: EXPLANATION_PRESET.cameraDirection,
    animate: true,
  })
}

function isStageActive(stageId: string): boolean {
  return activePresetStageIds.value.includes(stageId)
}
</script>

<template>
  <div class="app">
    <header v-if="workspaceMode === 'memos'" class="app-header">
      <div>
        <h1>関係性メモ</h1>
        <p class="app-subtitle">保存した関係性メモを、筋肉の形状と説明で確認する</p>
      </div>
      <div class="header-actions">
        <div class="mode-switch" role="group" aria-label="作業モード">
          <button
            type="button"
            class="chip-button"
            :aria-pressed="false"
            @click="setWorkspaceMode('atlas')"
          >
            アトラス
          </button>
          <button
            type="button"
            class="chip-button"
            :aria-pressed="true"
            @click="setWorkspaceMode('memos')"
          >
            関係性メモ
          </button>
        </div>
        <a
          class="source-link"
          :href="DATA_SOURCE.downloadUrl"
          target="_blank"
          rel="noopener noreferrer"
        >
          データ提供: BodyParts3D
        </a>
      </div>
    </header>

    <main v-if="workspaceMode === 'atlas'" class="app-main">
      <section class="viewer-pane">
        <template v-if="viewMode === 'glb'">
          <LightweightPreview
            v-if="previewManifest"
            ref="previewRef"
            :manifest="previewManifest"
            :display="previewDisplay"
            @status-change="handlePreviewStatus"
            @selection-change="handlePreviewSelection"
            @hide-request="handlePreviewHideRequest"
            @notice="showNotice"
          />
          <p v-if="!previewManifest && !previewManifestError" class="viewer-overlay" role="status">
            軽量GLBの部位メタデータを読み込み中…
          </p>
          <div v-else-if="previewManifestError" class="viewer-overlay viewer-overlay--error" role="alert">
            <p>{{ previewManifestError }}</p>
            <div class="button-row">
              <button type="button" class="action-button" @click="loadPreviewManifest">再試行</button>
              <button type="button" class="action-button" @click="setViewMode('obj')">
                既存OBJで表示
              </button>
            </div>
          </div>
          <p
            v-else-if="previewStatus && previewStatus.layers.muscles.state !== 'ready'"
            class="viewer-badge"
          >
            筋肉モデルを読み込み中…
          </p>
          <p v-if="notice" class="viewer-toast" role="status">{{ notice }}</p>
        </template>

        <template v-else>
          <AnatomyViewer
            v-if="catalog"
            ref="viewerRef"
            :catalog="catalog"
            :display-state="displayState"
            @status-change="handleStatusChange"
            @selection-change="handleSelectionChange"
            @hide-request="handleObjectHideRequest"
            @notice="showNotice"
          />
          <p v-if="!catalog && !catalogError" class="viewer-overlay" role="status">
            カタログを読み込み中…
          </p>
          <p v-else-if="catalogError" class="viewer-overlay viewer-overlay--error" role="alert">
            {{ catalogError }}
          </p>

          <p v-if="catalog && progress && progress.loaded < progress.total" class="viewer-badge">
            読み込み中 {{ progress.loaded }} / {{ progress.total }}
          </p>
          <p v-if="notice" class="viewer-toast" role="status">{{ notice }}</p>

          <div v-if="catalog && allSystemsOff" class="viewer-overlay viewer-overlay--empty">
            <p>表示中の系統がありません。</p>
            <button type="button" class="action-button" @click="resetDisplay">初期設定に戻す</button>
          </div>
        </template>

        <div class="viewer-fab-bar">
          <button
            type="button"
            class="fab-button"
            :aria-expanded="panelOpen"
            @click="togglePanel"
          >
            設定・検索
          </button>
          <button
            type="button"
            class="fab-button"
            :aria-expanded="menuOpen"
            @click="toggleMenu"
          >
            メニュー
          </button>
        </div>

        <div v-if="menuOpen" class="viewer-menu-popover" role="dialog" aria-label="メニュー">
          <div class="viewer-menu-group">
            <span class="viewer-menu-label">作業モード</span>
            <div class="mode-switch" role="group" aria-label="作業モード">
              <button
                type="button"
                class="chip-button"
                :aria-pressed="true"
                @click="setWorkspaceMode('atlas'); menuOpen = false"
              >
                アトラス
              </button>
              <button
                type="button"
                class="chip-button"
                :aria-pressed="false"
                @click="setWorkspaceMode('memos'); menuOpen = false"
              >
                関係性メモ
              </button>
            </div>
          </div>
          <div v-if="!IS_LOW_RES_ONLY" class="viewer-menu-group">
            <span class="viewer-menu-label">表示方式</span>
            <div class="mode-switch" role="group" aria-label="表示方式">
              <button
                type="button"
                class="chip-button"
                :aria-pressed="viewMode === 'glb'"
                @click="setViewMode('glb'); menuOpen = false"
              >
                軽量GLB（試用）
              </button>
              <button
                type="button"
                class="chip-button"
                :aria-pressed="viewMode === 'obj'"
                @click="setViewMode('obj'); menuOpen = false"
              >
                既存OBJ（全身）
              </button>
            </div>
          </div>
          <a
            class="source-link"
            :href="DATA_SOURCE.downloadUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            データ提供: BodyParts3D
          </a>
        </div>

        <section
          v-if="!panelOpen && hasBottomSelection"
          class="selection-sheet"
          aria-label="選択中の筋肉詳細"
        >
          <template v-if="viewMode === 'glb' && previewSelection && selectedPreviewPart">
            <div class="selection-sheet-head">
              <div class="selection-sheet-titles">
                <h2 class="selection-sheet-title">{{ previewPartName(selectedPreviewPart) }}</h2>
                <p class="selection-sheet-sub">{{ selectedPreviewPart.name }}</p>
              </div>
              <div class="selection-sheet-head-actions">
                <button
                  type="button"
                  class="chip-button"
                  :aria-expanded="selectionExpanded"
                  @click="selectionExpanded = !selectionExpanded"
                >
                  {{ selectionExpanded ? '簡略' : '詳細' }}
                </button>
                <button
                  type="button"
                  class="chip-button"
                  aria-label="選択解除"
                  @click="selectPreviewPart(null)"
                >
                  ✕
                </button>
              </div>
            </div>

            <div class="selection-sheet-meta">
              <span class="badge">{{ previewSideLabel(selectedPreviewPart.side) }}</span>
              <span class="badge badge--id">{{ selectedPreviewPart.id }}</span>
              <span v-if="selectedPreviewPart.fma" class="badge badge--id">
                {{ selectedPreviewPart.fma }}
              </span>
              <span v-if="previewHiddenSet.has(selectedPreviewPart.label)" class="badge">
                非表示中
              </span>
            </div>

            <div class="selection-sheet-actions">
              <button
                type="button"
                class="chip-button"
                @click="fitPreviewPart(selectedPreviewPart.label)"
              >
                対象へ寄る
              </button>
              <button
                type="button"
                class="chip-button chip-button--focus"
                :aria-pressed="previewFocusSet.has(selectedPreviewPart.label)"
                @click="
                  previewFocusSet.has(selectedPreviewPart.label)
                    ? removePreviewFocus(selectedPreviewPart.label)
                    : addPreviewFocus(selectedPreviewPart.label)
                "
              >
                {{ previewFocusSet.has(selectedPreviewPart.label) ? '注目を解除' : '注目に追加' }}
              </button>
              <button
                type="button"
                class="chip-button"
                @click="togglePreviewHidden(selectedPreviewPart.label)"
              >
                {{ previewHiddenSet.has(selectedPreviewPart.label) ? '非表示を戻す' : '非表示にする' }}
              </button>
            </div>

            <div v-if="selectionExpanded" class="selection-sheet-extra">
              <dl class="kv">
                <dt>三角形 / ラベル</dt>
                <dd>
                  {{ previewSelection.triangleCount.toLocaleString() }} / {{ selectedPreviewPart.label }}
                </dd>
                <dt>日本語名</dt>
                <dd>{{ selectedPreviewPart.japaneseName ? '既存カタログと一致' : '英語名を使用' }}</dd>
              </dl>
              <p v-if="previewHiddenSet.has(selectedPreviewPart.label)" class="note note--warning">
                この部位は非表示です。「非表示を戻す」で表示されます。
              </p>
            </div>
          </template>

          <template v-else-if="viewMode === 'obj' && selection">
            <div class="selection-sheet-head">
              <div class="selection-sheet-titles">
                <h2 class="selection-sheet-title">
                  {{ selection.concepts[0]?.japaneseName ?? selection.concepts[0]?.englishName }}
                </h2>
                <p class="selection-sheet-sub">{{ selection.concepts[0]?.englishName }}</p>
              </div>
              <div class="selection-sheet-head-actions">
                <button
                  type="button"
                  class="chip-button"
                  :aria-expanded="selectionExpanded"
                  @click="selectionExpanded = !selectionExpanded"
                >
                  {{ selectionExpanded ? '簡略' : '詳細' }}
                </button>
                <button
                  type="button"
                  class="chip-button"
                  aria-label="選択解除"
                  @click="clearSelection"
                >
                  ✕
                </button>
              </div>
            </div>

            <div class="selection-sheet-meta">
              <span class="badge badge--id">{{ selection.elementId }}</span>
              <span class="badge">
                {{ selection.systemIds.map((id) => SYSTEM_LABELS[id]).join(' / ') }}
              </span>
            </div>

            <div class="selection-sheet-actions">
              <button
                type="button"
                class="chip-button chip-button--focus"
                @click="selection.concepts[0] && toggleFocus(selection.concepts[0].id)"
              >
                先頭を注目に追加/解除
              </button>
              <button
                v-if="selectedMuscleCandidates.length === 1 && !selectedIsAmbiguous"
                type="button"
                class="chip-button"
                @click="hideObjectConcept(selectedMuscleCandidates[0].id)"
              >
                この筋肉を隠す
              </button>
              <button
                v-else-if="selectedMuscleCandidates.length > 1 || selectedIsAmbiguous"
                type="button"
                class="chip-button"
                @click="selectionExpanded = true"
              >
                隠す候補を選ぶ
              </button>
            </div>

            <div v-if="selectionExpanded" class="selection-sheet-extra">
              <dl class="kv">
                <dt>頂点 / 三角形</dt>
                <dd>
                  {{ selection.vertexCount.toLocaleString() }} /
                  {{ selection.triangleCount.toLocaleString() }}
                </dd>
              </dl>
              <ul class="selection-concepts">
                <li v-for="concept in selection.concepts" :key="concept.id">
                  <span class="selection-en">{{ concept.englishName }}</span>
                  <span class="badge badge--id">{{ concept.id }}</span>
                </li>
              </ul>
              <template v-if="selectedMuscleCandidates.length > 1 || selectedIsAmbiguous">
                <p class="note note--warning">
                  筋肉概念が複数、または左右を断定できないため、隠す概念を選んでください。
                </p>
                <ul class="concept-list">
                  <li
                    v-for="concept in selectedMuscleCandidates"
                    :key="concept.id"
                    class="concept-row"
                  >
                    <span class="concept-name">{{ conceptName(concept) }}</span>
                    <div class="concept-actions">
                      <span class="badge">{{ SIDE_LABELS[concept.side] }}</span>
                      <button
                        type="button"
                        class="chip-button"
                        @click="hideObjectConcept(concept.id)"
                      >
                        隠す
                      </button>
                    </div>
                  </li>
                </ul>
              </template>
            </div>
          </template>

          <template v-else-if="viewMode === 'obj' && hideCandidateView">
            <div class="selection-sheet-head">
              <div class="selection-sheet-titles">
                <h2 class="selection-sheet-title">隠す筋肉の候補</h2>
                <p class="selection-sheet-sub">ELEMENT {{ hideCandidateView.elementId }}</p>
              </div>
              <button
                type="button"
                class="chip-button"
                aria-label="閉じる"
                @click="hideCandidate = null"
              >
                ✕
              </button>
            </div>
            <div class="selection-sheet-extra">
              <ul class="concept-list">
                <li
                  v-for="item in hideCandidateView.candidates"
                  :key="item.concept.id"
                  class="concept-row"
                >
                  <span class="concept-name">{{ item.name }}</span>
                  <div class="concept-actions">
                    <span class="badge">{{ item.side }}</span>
                    <button
                      type="button"
                      class="chip-button"
                      @click="hideObjectConcept(item.concept.id)"
                    >
                      この概念を隠す
                    </button>
                  </div>
                </li>
              </ul>
            </div>
          </template>
        </section>
      </section>

      <div v-if="panelOpen" class="panel-backdrop" @click="panelOpen = false"></div>
      <aside v-if="panelOpen" class="panel panel--drawer" aria-label="設定と検索パネル">
        <div class="panel-drawer-header">
          <span class="panel-drawer-title">設定・部位検索</span>
          <button type="button" class="chip-button" @click="panelOpen = false">✕ 閉じる</button>
        </div>
        <LightweightPanel
          v-if="viewMode === 'glb' && previewManifest"
          :manifest="previewManifest"
          :catalog="catalog"
          :status="previewStatus"
          :selection="previewSelection"
          :display="previewDisplay"
          :undo-count="previewHideHistory.length"
          @update:skin-visible="previewDisplay.skinVisible = $event"
          @update:skin-opacity="previewDisplay.skinOpacity = $event"
          @select-part="selectPreviewPart"
          @add-focus="addPreviewFocus"
          @remove-focus="removePreviewFocus"
          @toggle-hidden="togglePreviewHidden"
          @undo-hidden="undoPreviewHide"
          @fit-part="fitPreviewPart"
          @fit-focus="fitPreviewFocus"
          @fit-all="fitPreviewAll"
          @set-focus-only="setPreviewFocusOnly"
          @restore-hidden="restorePreviewHidden"
          @reset-display="resetPreviewDisplay"
          @set-detail="setPreviewDetail"
          @retry-detail="retryPreviewDetail"
          @view="changePreviewView"
          @retry-layer="retryPreviewLayer"
          @switch-mode="setViewMode"
        />
        <section v-else-if="viewMode === 'glb'" class="panel-block">
          <h2>状態</h2>
          <template v-if="previewManifestError">
            <p class="note note--warning">{{ previewManifestError }}</p>
            <div class="button-row">
              <button type="button" class="action-button" @click="loadPreviewManifest">再試行</button>
              <button type="button" class="action-button" @click="setViewMode('obj')">
                既存OBJで表示
              </button>
            </div>
          </template>
          <p v-else class="note">
            軽量GLBの部位メタデータを読み込んでいます。読み込めない場合は既存OBJへ切り替えてください。
          </p>
        </section>

        <template v-else>
          <section class="panel-block">
          <h2>状態</h2>
          <p class="status-line" :data-status="phase">
            <span class="status-dot" aria-hidden="true"></span>{{ phaseLabel }}
          </p>
          <p v-if="progress" class="status-detail">
            表示対象 {{ progress.loaded }} / {{ progress.total }} ELEMENT
            <template v-if="progress.failed > 0">（失敗 {{ progress.failed }}）</template>
          </p>
          <p v-if="catalog" class="note">{{ catalogSummary }}</p>
          <p class="note">
            神経は BodyParts3D 4.0 に収録された頭蓋神経枝のみです。脊髄神経・坐骨神経は収録されていません。
          </p>
        </section>

        <section class="panel-block">
          <h2>説明用プリセット</h2>
          <p class="note note--warning">{{ EXPLANATION_PRESET.disclaimer }}</p>
          <ol class="preset-list">
            <li
              v-for="stage in EXPLANATION_PRESET.stages"
              :key="stage.id"
              class="preset-stage"
              :class="{ 'preset-stage--active': isStageActive(stage.id) }"
            >
              <p class="preset-title">{{ stage.title }}</p>
              <p class="preset-summary">{{ stage.summary }}</p>
              <ul class="preset-notes">
                <li v-for="note in stage.notes" :key="note">{{ note }}</li>
              </ul>
              <button type="button" class="chip-button" @click="applyPresetStages([stage])">
                この段階を表示
              </button>
            </li>
          </ol>
          <button
            type="button"
            class="action-button action-button--wide"
            @click="applyPresetStages(EXPLANATION_PRESET.stages)"
          >
            3段階すべてを表示
          </button>
        </section>

        <AtlasControls
          :display-state="displayState"
          :status="status"
          :busy="false"
          @toggle-system="toggleSystem"
          @set-system-opacity="setSystemOpacity"
          @set-option="setOption"
          @fit-focus="fitFocus"
          @reset-view="resetView"
          @reset-display="resetDisplay"
          @view="changeView"
          @retry-failed="retryFailed"
          @clear-focus="clearFocus"
        />

        <section class="panel-block">
          <h2>選択中の部位</h2>
          <template v-if="selection">
            <p class="selection-title">
              {{ selection.concepts[0]?.japaneseName ?? selection.concepts[0]?.englishName }}
            </p>
            <ul class="selection-concepts">
              <li v-for="concept in selection.concepts" :key="concept.id">
                <span class="selection-en">{{ concept.englishName }}</span>
                <span class="badge badge--id">{{ concept.id }}</span>
              </li>
            </ul>
            <p v-if="selection.concepts.length > 1" class="note">
              この ELEMENT は {{ selection.concepts.length }} 件の概念に共有されています。主概念は断定しません。
            </p>
            <dl class="kv">
              <dt>ELEMENT</dt>
              <dd>{{ selection.elementId }}</dd>
              <dt>系統</dt>
              <dd>{{ selection.systemIds.map((id) => SYSTEM_LABELS[id]).join(' / ') }}</dd>
              <dt>頂点 / 三角形</dt>
              <dd>{{ selection.vertexCount.toLocaleString() }} / {{ selection.triangleCount.toLocaleString() }}</dd>
            </dl>
            <div class="button-row">
              <button
                type="button"
                class="chip-button chip-button--focus"
                @click="selection.concepts[0] && toggleFocus(selection.concepts[0].id)"
              >
                先頭の概念を注目に追加/解除
              </button>
              <button type="button" class="chip-button" @click="clearSelection">選択解除</button>
            </div>

            <template v-if="selectedMuscleCandidates.length === 0">
              <p class="note">この ELEMENT に対応する筋肉概念がありません。筋肉を指定してください。</p>
            </template>
            <template
              v-else-if="selectedMuscleCandidates.length === 1 && !selectedIsAmbiguous"
            >
              <div class="button-row">
                <button
                  type="button"
                  class="chip-button"
                  @click="hideObjectConcept(selectedMuscleCandidates[0].id)"
                >
                  この筋肉を隠す
                </button>
              </div>
            </template>
            <template v-else>
              <p class="note note--warning">
                筋肉概念が複数、または左右を断定できないため、隠す概念を選んでください。
              </p>
              <ul class="concept-list">
                <li
                  v-for="concept in selectedMuscleCandidates"
                  :key="concept.id"
                  class="concept-row"
                >
                  <span class="concept-name">{{ conceptName(concept) }}</span>
                  <span class="concept-en">{{ concept.englishName }}</span>
                  <div class="concept-actions">
                    <span class="badge">{{ SIDE_LABELS[concept.side] }}</span>
                    <span class="badge badge--id">{{ concept.id }}</span>
                    <span v-if="isSideAmbiguous(concept)" class="badge">左右不明</span>
                    <button
                      type="button"
                      class="chip-button"
                      @click="hideObjectConcept(concept.id)"
                    >
                      この概念を隠す
                    </button>
                  </div>
                </li>
              </ul>
              <p v-if="selectedIsAmbiguous" class="note note--warning">
                左右を断定できない概念です。左右独立を保証できないため、分割や推測はしません。
              </p>
            </template>
            <p v-if="selectedSharedConcepts.length > 0" class="note">
              この ELEMENT は {{ selectedSharedConcepts.length }} 件の他概念と共有しています（{{
                sharedConceptSummary(selectedSharedConcepts.map((concept) => concept.id))
              }}）。共有形状のため、隠すと一緒に表示されなくなります。
            </p>
          </template>
          <p v-else class="muted">
            3D のメッシュをクリックすると選択されます。ドラッグでは選択されません。
          </p>
        </section>

        <section v-if="hideCandidateView" class="panel-block">
          <h2>隠す筋肉の候補</h2>
          <p class="note">
            ELEMENT {{ hideCandidateView.elementId }} の最前面に、隠す筋肉の候補が複数あります。
            自動では隠しません。対象を選んでください。
          </p>
          <ul class="concept-list">
            <li
              v-for="entry in hideCandidateView.candidates"
              :key="entry.concept.id"
              class="concept-row"
            >
              <span class="concept-name">{{ entry.name }}</span>
              <span class="concept-en">{{ entry.concept.englishName }}</span>
              <div class="concept-actions">
                <span class="badge">{{ entry.side }}</span>
                <span class="badge badge--id">{{ entry.concept.id }}</span>
                <span v-if="entry.ambiguous" class="badge">左右不明</span>
                <button
                  type="button"
                  class="chip-button"
                  @click="hideObjectCandidate(entry.concept.id)"
                >
                  この概念を隠す
                </button>
              </div>
              <p v-if="entry.shared" class="note">共有形状: {{ entry.shared }}</p>
            </li>
          </ul>
          <p v-if="hideCandidateView.shared" class="note">
            この ELEMENT を共有する他概念: {{ hideCandidateView.shared }}
          </p>
          <button type="button" class="chip-button" @click="hideCandidate = null">取消</button>
        </section>

        <section class="panel-block">
          <h2>非表示の筋肉（{{ hiddenConcepts.length }}）</h2>
          <p v-if="hiddenConcepts.length === 0" class="muted">非表示の筋肉はありません。</p>
          <ul v-else class="concept-list">
            <li
              v-for="entry in hiddenConcepts"
              :key="entry.concept.id"
              class="concept-row concept-row--hidden"
            >
              <span class="concept-name">{{ entry.name }}</span>
              <span class="concept-en">{{ entry.concept.englishName }}</span>
              <div class="concept-actions">
                <span class="badge">{{ entry.side }}</span>
                <span class="badge badge--id">{{ entry.concept.id }}</span>
                <button
                  type="button"
                  class="chip-button"
                  @click="restoreObjectConcept(entry.concept.id)"
                >
                  復帰
                </button>
              </div>
              <p v-if="entry.shared" class="note">共有していた形状: {{ entry.shared }}</p>
            </li>
          </ul>
          <div class="button-row">
            <button
              type="button"
              class="chip-button"
              :disabled="objectHideHistory.length === 0"
              @click="undoObjectHide"
            >
              1つ戻す
            </button>
            <button
              type="button"
              class="chip-button"
              :disabled="hiddenConcepts.length === 0"
              @click="restoreAllObjectHidden"
            >
              すべて再表示
            </button>
          </div>
          <p class="note">
            復帰は非表示指定だけを解除します。系統OFF・不透明度・注目のみ表示はそのままなので、
            まだ見えない場合があります。
          </p>
        </section>

        <details class="panel-block panel-block--browser">
          <summary>部位リスト（{{ catalog?.meta.counts.concepts ?? 0 }} 概念）</summary>
          <StructureBrowser
            v-if="catalog"
            :catalog="catalog"
            :display-state="displayState"
            @toggle-hidden="toggleHidden"
            @set-opacity="setConceptOpacity"
            @toggle-focus="toggleFocus"
          />
        </details>

        <section class="panel-block">
          <h2>操作</h2>
          <ul class="controls-list">
            <li><span>左ドラッグ</span>回転</li>
            <li><span>ホイール / ピンチ</span>拡大・縮小</li>
            <li><span>右ドラッグ</span>平行移動</li>
            <li><span>クリック</span>メッシュ選択</li>
            <li><span>Shift＋クリック</span>筋肉を隠す</li>
            <li><span>空白クリック</span>選択解除</li>
          </ul>
          <p class="note">
            薄く表示した筋肉より、不透明な筋肉・注目部位を優先して選択します。薄い部位は部位リストから選べます。
            Shift＋クリックは最前面の可視 ELEMENT を対象にし、奥の筋肉を推測で隠しません。
            タップ操作では選択後に「この筋肉を隠す」ボタンを使ってください。
          </p>
        </section>

        <section class="panel-block panel-block--credit">
          <h2>クレジット</h2>
          <p>{{ DATA_SOURCE.credit }}</p>
          <p class="muted">
            使用データ: {{ DATA_SOURCE.archive }} / 収録範囲と欠落は Documents/SPEC/atlas-coverage.md を参照。
          </p>
          <p>
            <a :href="DATA_SOURCE.licenseUrl" target="_blank" rel="noopener noreferrer">
              {{ DATA_SOURCE.licenseName }}
            </a>
            <span class="sep">/</span>
            <a :href="DATA_SOURCE.readmeUrl" target="_blank" rel="noopener noreferrer">公式README</a>
          </p>
          <p v-if="focusCount > 0" class="muted">注目中の概念: {{ focusCount }} 件</p>
        </section>
        </template>
      </aside>
    </main>

    <main v-else class="app-main app-main--memos">
      <ConnectionMemoWorkspace
        v-if="catalog && previewManifest"
        ref="memoWorkspaceRef"
        :catalog="catalog"
        :manifest="previewManifest"
        @notice="showNotice"
      />
      <div v-else class="memo-workspace-loading">
        <p v-if="!catalog && !catalogError" class="note" role="status">
          カタログを読み込み中…
        </p>
        <p v-if="!previewManifest && !previewManifestError" class="note" role="status">
          軽量GLBの部位メタデータを読み込み中…
        </p>
        <p v-if="catalogError" class="note note--warning" role="alert">{{ catalogError }}</p>
        <p v-if="previewManifestError" class="note note--warning" role="alert">
          {{ previewManifestError }}
        </p>
        <button type="button" class="action-button" @click="retryWorkspaceLoads">再試行</button>
      </div>
      <p v-if="notice" class="viewer-toast" role="status">{{ notice }}</p>
    </main>
  </div>
</template>
