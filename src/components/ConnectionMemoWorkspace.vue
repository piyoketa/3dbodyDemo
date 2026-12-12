<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import LightweightPreview from './LightweightPreview.vue'
import ConnectionAnnotations from './ConnectionAnnotations.vue'
import ConnectionMemoList from './ConnectionMemoList.vue'
import ConnectionMemoDetails from './ConnectionMemoDetails.vue'
import ConnectionSelectedStructure from './ConnectionSelectedStructure.vue'
import ConnectionMemoEditor from './ConnectionMemoEditor.vue'
import type { AtlasCatalog } from '../lib/anatomyModels'
import type { PreviewManifest } from '../lib/lightweightParts'
import {
  cloneMemo,
  createEmptyMemo,
  parseConnectionMemo,
  parseConnectionMemoJson,
  type ConnectionMemo,
  type Vec3Tuple,
} from '../lib/connectionMemos'
import {
  selectedIdAfterDelete,
  replaceMemoInList,
} from '../lib/connectionMemoState'
import {
  applyMemoImport,
  createMemoBlob,
  createMemoId,
  discardMemoCache,
  downloadMemoBlob,
  fetchBundledMemos,
  findMemoImportConflicts,
  mergeBundledMemos,
  readMemoCache,
  suggestMemoFileName,
  writeMemoCache,
  upgradeUneditedBundledMemos,
  type BundledMemoFailure,
  type MemoImportConflict,
  type MemoImportDecision,
  type StorageLike,
} from '../lib/connectionMemoStorage'
import {
  createConnectionViewRequest,
  resolveConnectionRenderPlan,
} from '../lib/connectionRenderPlan'
import type { ConnectionViewStatus, SurfacePick } from '../lib/createLightweightPreview'
import type { PositionedAnnotation } from '../lib/connectionAnnotations'
import { createDefaultPreviewDisplayState } from '../lib/previewDisplayState'
import {
  cloneConnectionAppearance,
  type ConnectionAppearance,
} from '../lib/connectionAppearance'
import { resolveSelectedStructures } from '../lib/connectionStructureDetails'
import { loadSupplementalCatalog, mergeSupplementalCatalog, type SupplementalCatalog } from '../lib/supplementalAnatomy'
import { IS_LOW_RES_ONLY } from '../lib/runtimeMode'

const props = defineProps<{
  catalog: AtlasCatalog
  manifest: PreviewManifest
}>()

const emit = defineEmits<{
  (event: 'notice', message: string): void
}>()

const supplemental = shallowRef<SupplementalCatalog | null>(null)
const sourceReady = ref(IS_LOW_RES_ONLY)
const sourceError = ref('')
const sourceController = new AbortController()
const catalog = computed(() => supplemental.value ? mergeSupplementalCatalog(props.catalog, supplemental.value) : props.catalog)

async function loadAdditionalAnatomy(): Promise<void> {
  sourceReady.value = false
  sourceError.value = ''
  try {
    supplemental.value = await loadSupplementalCatalog(sourceController.signal)
  } catch (error) {
    if (!sourceController.signal.aborted) sourceError.value = error instanceof Error ? error.message : '追加モデルを読み込めませんでした。'
  } finally {
    if (!sourceController.signal.aborted) sourceReady.value = true
  }
}

const viewerRef = ref<InstanceType<typeof LightweightPreview> | null>(null)
const editorRef = ref<InstanceType<typeof ConnectionMemoEditor> | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const memos = ref<ConnectionMemo[]>([])
const selectedMemoId = ref<string | null>(null)
const bundledLoading = ref(false)
const bundledFailures = ref<BundledMemoFailure[]>([])
const cacheError = ref('')
const storageWarning = ref('')
const autoSaveBlocked = ref(false)
const initialized = ref(false)
function isCompactViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches
}

const leftOpen = ref(!isCompactViewport())
const rightOpen = ref(!isCompactViewport())
const highRes = ref(false)
const labelsVisible = ref(!isCompactViewport())
const mobileToolsOpen = ref(false)
const annotations = ref<PositionedAnnotation[]>([])
const connectionStatus = ref<ConnectionViewStatus | null>(null)
const selectedConceptIds = ref<string[]>([])
/** 硬い / 弱いの状態色スイッチ。メモ本体とは独立したセッション内の設定。 */
const appearance = ref<ConnectionAppearance>(cloneConnectionAppearance())

const editing = ref(false)
const editorDraft = ref<ConnectionMemo | null>(null)
const draftDirty = ref(false)
const editorError = ref('')
const painPickId = ref<string | null>(null)
const pendingSelectId = ref<string | null>(null)

interface ImportState {
  conflicts: MemoImportConflict[]
  incoming: ConnectionMemo[]
  decisions: Record<string, MemoImportDecision>
}
const importState = ref<ImportState | null>(null)
const connectionDisplay = createDefaultPreviewDisplayState()
connectionDisplay.skinVisible = false
connectionDisplay.skinOpacity = 0
connectionDisplay.detailRequested = false

let bundledController: AbortController | null = null

const selectedMemo = computed(() => memos.value.find((memo) => memo.id === selectedMemoId.value) ?? null)
const displayMemo = computed(() => {
  if (editing.value && editorDraft.value) return editorDraft.value
  return selectedMemo.value
})
const connectionRequest = computed(() =>
  displayMemo.value
    ? createConnectionViewRequest(displayMemo.value, {
        showLabels: labelsVisible.value,
        highRes: !IS_LOW_RES_ONLY && highRes.value,
      })
    : null,
)
const detailPlan = computed(() =>
  displayMemo.value
    ? resolveConnectionRenderPlan(connectionRequest.value!, catalog.value, props.manifest)
    : null,
)
const warnings = computed(() => detailPlan.value?.warnings ?? [])
const selectedStructures = computed(() =>
  resolveSelectedStructures(selectedConceptIds.value, catalog.value, displayMemo.value),
)

function storage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function persist(): void {
  if (!initialized.value) return
  if (autoSaveBlocked.value) return
  const result = writeMemoCache(storage(), memos.value, selectedMemoId.value)
  storageWarning.value = result.ok ? '' : result.error
}

function ensureSelection(): void {
  if (selectedMemoId.value && memos.value.some((memo) => memo.id === selectedMemoId.value)) return
  selectedMemoId.value = memos.value[0]?.id ?? null
}

async function loadBundled(persistAfter: boolean): Promise<void> {
  bundledLoading.value = true
  bundledController?.abort()
  const controller = new AbortController()
  bundledController = controller
  try {
    const result = await fetchBundledMemos({ signal: controller.signal })
    if (controller.signal.aborted) return
    const merged = mergeBundledMemos(memos.value, result.memos)
    memos.value = merged.memos
    bundledFailures.value = result.failures
    ensureSelection()
    initialized.value = true
    if (persistAfter && result.failures.length === 0) persist()
    if (merged.addedIds.length > 0 && !selectedMemoId.value) selectedMemoId.value = merged.addedIds[0]
  } finally {
    if (bundledController === controller) bundledController = null
    bundledLoading.value = false
  }
}

onMounted(async () => {
  window.addEventListener('beforeunload', handleBeforeUnload)
  if (!IS_LOW_RES_ONLY) {
    await loadAdditionalAnatomy()
  }
  if (sourceController.signal.aborted) return
  const cache = readMemoCache(storage())
  if (cache.state === 'valid') {
    memos.value = cache.memos
    selectedMemoId.value = cache.selectedMemoId
    initialized.value = true
    // Old unedited defaults need the new tissue IDs too. Full-content hashes
    // protect personal changes, including edits in unknown extension fields.
    const bundled = await fetchBundledMemos({ signal: sourceController.signal })
    if (sourceController.signal.aborted) return
    const beforeUpgrade = memos.value
    const update = await upgradeUneditedBundledMemos(beforeUpgrade, bundled.memos)
    if (!sourceController.signal.aborted && !editing.value && memos.value === beforeUpgrade && update.updatedIds.length > 0) {
      memos.value = update.memos
      persist()
      emit('notice', '未編集の初期メモに、内腹斜筋・靭帯・筋膜のモデルを追加しました。')
    }
    return
  }
  if (cache.state === 'corrupt') {
    cacheError.value = cache.error
    autoSaveBlocked.value = true
  } else if (cache.state === 'unavailable') {
    storageWarning.value = cache.error
    autoSaveBlocked.value = true
  }
  await loadBundled(true)
})

onBeforeUnmount(() => {
  sourceController.abort()
  bundledController?.abort()
  window.removeEventListener('beforeunload', handleBeforeUnload)
})

function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (!editing.value || !draftDirty.value) return
  event.preventDefault()
  event.returnValue = ''
}

function selectMemo(id: string): void {
  if (id === selectedMemoId.value) return
  if (editing.value && draftDirty.value) {
    pendingSelectId.value = id
    return
  }
  finishEditing()
  selectedMemoId.value = id
  selectedConceptIds.value = []
  if (isCompactViewport()) leftOpen.value = false
  persist()
}

function toggleLeftPane(): void {
  leftOpen.value = !leftOpen.value
  if (leftOpen.value && isCompactViewport()) {
    rightOpen.value = false
    mobileToolsOpen.value = false
  }
}

function toggleRightPane(): void {
  rightOpen.value = !rightOpen.value
  if (rightOpen.value && isCompactViewport()) {
    leftOpen.value = false
    mobileToolsOpen.value = false
  }
}

function finishEditing(): void {
  editing.value = false
  editorDraft.value = null
  draftDirty.value = false
  editorError.value = ''
  painPickId.value = null
  viewerRef.value?.setPainPickMode(false)
}

function handleDraftChange(memo: ConnectionMemo): void {
  editorDraft.value = memo
}

function handleDraftDirty(dirty: boolean): void {
  draftDirty.value = dirty
}

function startEdit(): void {
  const memo = selectedMemo.value
  if (!memo) return
  editorError.value = ''
  editorDraft.value = cloneMemo(memo)
  editing.value = true
  rightOpen.value = true
}

function saveDraft(memo: ConnectionMemo): boolean {
  const candidate = {
    ...cloneMemo(memo),
    updatedAt: new Date().toISOString(),
  }
  try {
    const validated = parseConnectionMemo(candidate, 'memos[0]')
    memos.value = replaceMemoInList(memos.value, validated)
    selectedMemoId.value = validated.id
    finishEditing()
    persist()
    emit('notice', 'メモを保存しました。JSON保存で持ち出せます。')
    return true
  } catch (error) {
    editorError.value = error instanceof Error ? error.message : 'メモを検証できませんでした'
    emit('notice', `保存できませんでした。${editorError.value}`)
    return false
  }
}

function cancelEdit(): void {
  if (draftDirty.value && typeof window !== 'undefined' && !window.confirm('未保存の変更を破棄しますか？')) return
  finishEditing()
}

function resolvePendingSelect(mode: 'save' | 'discard' | 'back'): void {
  const id = pendingSelectId.value
  pendingSelectId.value = null
  if (mode === 'back' || !id) return
  if (mode === 'save') {
    if (!editorDraft.value || !saveDraft(editorDraft.value)) {
      pendingSelectId.value = id
      return
    }
  }
  finishEditing()
  selectedMemoId.value = id
  persist()
}

function createMemo(): void {
  if (editing.value && draftDirty.value) {
    if (typeof window !== 'undefined' && !window.confirm('未保存の変更を破棄して新規メモを作成しますか？')) return
    finishEditing()
  }
  const pose = viewerRef.value?.getCameraPose() ?? {
    position: [0, 900, -2400] as Vec3Tuple,
    target: [0, 900, 0] as Vec3Tuple,
  }
  const memo = createEmptyMemo({
    id: createMemoId(),
    title: '新しい関係性メモ',
    now: new Date().toISOString(),
    camera: pose,
  })
  memos.value = [...memos.value, memo]
  selectedMemoId.value = memo.id
  persist()
  startEdit()
}

function deleteMemo(): void {
  const memo = selectedMemo.value
  if (!memo) return
  if (typeof window !== 'undefined' && !window.confirm(`「${memo.title}」を削除しますか？`)) return
  const remaining = memos.value.filter((entry) => entry.id !== memo.id)
  selectedMemoId.value = selectedIdAfterDelete(memos.value, memo.id, selectedMemoId.value)
  memos.value = remaining
  selectedConceptIds.value = []
  if (editing.value) finishEditing()
  persist()
  emit('notice', 'メモを削除しました。')
}

function discardCache(): void {
  discardMemoCache(storage())
  cacheError.value = ''
  autoSaveBlocked.value = false
  persist()
  emit('notice', '復元データを破棄し、現在のメモを保存しました。')
}

async function retryBundledFile(path: string): Promise<void> {
  const result = await fetchBundledMemos({ paths: [path] })
  if (result.memos.length > 0) {
    const merged = mergeBundledMemos(memos.value, result.memos)
    memos.value = merged.memos
    ensureSelection()
    persist()
  }
  if (result.failures.length === 0) {
    bundledFailures.value = bundledFailures.value.filter((failure) => failure.path !== path)
    emit('notice', `${path} を読み込みました。`)
  } else {
    bundledFailures.value = [
      ...bundledFailures.value.filter((failure) => failure.path !== path),
      ...result.failures,
    ]
  }
}

async function reloadDefaults(): Promise<void> {
  const result = await fetchBundledMemos()
  if (result.memos.length === 0) {
    emit('notice', '初期メモを読み込めませんでした。')
    bundledFailures.value = result.failures
    return
  }
  beginImport(result.memos, result.failures)
}

function beginImport(incoming: ConnectionMemo[], failures: BundledMemoFailure[] = []): void {
  if (editing.value && draftDirty.value) {
    if (typeof window !== 'undefined' && !window.confirm('未保存の変更を破棄して取り込みますか？')) return
    finishEditing()
  }
  const conflicts = findMemoImportConflicts(memos.value, incoming)
  if (failures.length > 0) bundledFailures.value = failures
  if (conflicts.length === 0) {
    const result = applyMemoImport(memos.value, incoming, {})
    memos.value = result.memos
    selectedMemoId.value = result.selectedMemoId
    persist()
    emit('notice', `${result.addedIds.length} 件のメモを取り込みました。`)
    return
  }
  const decisions: Record<string, MemoImportDecision> = {}
  for (const conflict of conflicts) decisions[conflict.memoId] = 'replace'
  importState.value = { conflicts, incoming, decisions }
}

function applyImport(): void {
  const state = importState.value
  if (!state) return
  try {
    const result = applyMemoImport(memos.value, state.incoming, state.decisions)
    memos.value = result.memos
    selectedMemoId.value = result.selectedMemoId
    importState.value = null
    persist()
    emit(
      'notice',
      `取り込みました（置換 ${result.replacedIds.length} 件 / 追加 ${result.addedIds.length} 件）。`,
    )
  } catch (error) {
    importState.value = null
    emit('notice', error instanceof Error ? error.message : '取り込みに失敗しました。')
  }
}

function cancelImport(): void {
  importState.value = null
  emit('notice', '取り込みを取り消しました。既存のメモは変更していません。')
}

function openJsonPicker(): void {
  fileInput.value?.click()
}

async function handleFileInput(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed = parseConnectionMemoJson(await file.text())
    beginImport(parsed.memos)
  } catch (error) {
    emit('notice', `JSONを取り込めませんでした。${error instanceof Error ? error.message : String(error)}`)
  }
}

function exportSelected(): void {
  const memo = selectedMemo.value
  if (!memo) return
  const blob = createMemoBlob([memo])
  const ok = downloadMemoBlob(blob, suggestMemoFileName([memo]))
  emit('notice', ok ? '選択中のメモをJSONで保存しました。' : 'JSONをダウンロードできませんでした。')
}

function exportAll(): void {
  if (memos.value.length === 0) return
  const blob = createMemoBlob(memos.value)
  const ok = downloadMemoBlob(blob, suggestMemoFileName(memos.value))
  emit('notice', ok ? 'すべてのメモをJSONで保存しました。' : 'JSONをダウンロードできませんでした。')
}

function handleSurfacePick(pick: SurfacePick): void {
  const painId = painPickId.value
  painPickId.value = null
  viewerRef.value?.setPainPickMode(false)
  if (!painId) return
  editorRef.value?.applyAnchor(painId, pick.anchor)
  emit('notice', '痛み位置をメモに反映しました。保存すると確定します。')
}

function startPainPick(painId: string): void {
  painPickId.value = painId
  viewerRef.value?.setPainPickMode(true)
  emit('notice', '3Dの高精細筋肉の表面をクリックして痛み位置を指定します。')
}

function captureCamera(): void {
  const pose = viewerRef.value?.getCameraPose()
  if (!pose) return
  editorRef.value?.applyCamera(pose)
  emit('notice', '現在の視点をメモに反映しました。保存すると確定します。')
}

function focusConcept(conceptId: string): void {
  const concept = catalog.value.concepts[conceptId]
  if (!concept) {
    emit('notice', `概念 ${conceptId} はカタログにありません。`)
    return
  }
  // 3Dクリックと同じ選択処理へ流し、カメラは既存の fit を維持する。
  viewerRef.value?.selectConnectionConcepts([conceptId])
  selectedConceptIds.value = [conceptId]
  leftOpen.value = true
  rightOpen.value = true
  viewerRef.value?.fitConnectionElements(concept.elementIds)
}

function handleConceptSelect(conceptIds: string[]): void {
  selectedConceptIds.value = conceptIds
  // 選択したら解説を見せる。閉じていた左ペインを開く。
  if (conceptIds.length > 0) leftOpen.value = true
}

function clearConceptSelection(): void {
  viewerRef.value?.selectConnectionConcepts([])
  selectedConceptIds.value = []
}

function retryDetails(): void {
  viewerRef.value?.retryConnectionDetails()
}

function hasUnsavedDraft(): boolean {
  return editing.value && draftDirty.value
}

function discardDraft(): void {
  finishEditing()
}

defineExpose({ hasUnsavedDraft, discardDraft })
</script>

<template>
  <div
    class="memo-workspace"
    :class="{
      'memo-workspace--left-closed': !leftOpen,
      'memo-workspace--right-closed': !rightOpen,
    }"
  >
    <div v-if="leftOpen" class="memo-modal-backdrop" @click="leftOpen = false"></div>
    <aside v-if="leftOpen" class="memo-pane memo-pane--left">
      <div class="memo-pane-mobile-bar">
        <span>メモ一覧</span>
        <button type="button" class="chip-button" @click="leftOpen = false">✕ 閉じる</button>
      </div>
      <div class="memo-pane-scroll">
        <ConnectionMemoList
          :memos="memos"
          :selected-id="selectedMemoId"
          :loading="bundledLoading"
          :failures="bundledFailures"
          :cache-error="cacheError"
          :storage-warning="storageWarning"
          @select="selectMemo"
          @new="createMemo"
          @import-json="openJsonPicker"
          @export-selected="exportSelected"
          @export-all="exportAll"
          @retry-file="retryBundledFile"
          @reload-defaults="reloadDefaults"
          @discard-cache="discardCache"
        />
      </div>
      <div v-if="!IS_LOW_RES_ONLY" class="memo-pane-scroll memo-pane-scroll--selected">
        <ConnectionSelectedStructure :items="selectedStructures" @clear="clearConceptSelection" />
      </div>
    </aside>

    <section class="memo-viewer-pane">
      <div class="memo-toolbar">
        <button
          type="button"
          class="chip-button"
          :aria-pressed="leftOpen"
          @click="toggleLeftPane"
        >
          メモ一覧
        </button>
        <button
          type="button"
          class="chip-button"
          :aria-pressed="rightOpen"
          @click="toggleRightPane"
        >
          説明
        </button>
        <button
          type="button"
          class="chip-button memo-mobile-only"
          @click="viewerRef?.fitAll({ direction: 'current', animate: true })"
        >
          全体
        </button>
        <button
          type="button"
          class="chip-button memo-mobile-only"
          :aria-expanded="mobileToolsOpen"
          @click="mobileToolsOpen = !mobileToolsOpen"
        >
          表示設定
        </button>

        <div class="memo-toolbar-extras" :class="{ 'memo-toolbar-extras--open': mobileToolsOpen }">
          <label v-if="!IS_LOW_RES_ONLY" class="memo-inline-toggle">
            <input v-model="highRes" type="checkbox" /> 高精細モデル
          </label>
          <label class="memo-inline-toggle">
            <input v-model="labelsVisible" type="checkbox" /> 部位名
          </label>
          <label class="memo-inline-toggle">
            <input v-model="appearance.showTightTint" type="checkbox" /> 硬い部位の色
          </label>
          <label class="memo-inline-toggle">
            <input v-model="appearance.showWeakTint" type="checkbox" /> 弱い部位の色
          </label>
          <button
            type="button"
            class="chip-button"
            :disabled="!displayMemo"
            @click="displayMemo && viewerRef?.fitConnectionElements(displayMemo.relatedConceptIds.flatMap((id) => catalog.concepts[id]?.elementIds ?? []))"
          >
            関連筋へ
          </button>
          <button
            type="button"
            class="chip-button"
            :disabled="!displayMemo"
            @click="displayMemo && viewerRef?.setCameraPose(displayMemo.camera)"
          >
            保存視点
          </button>
          <button type="button" class="chip-button memo-desktop-only" @click="viewerRef?.fitAll({ direction: 'current', animate: true })">
            全体
          </button>
          <button
            v-if="connectionStatus && connectionStatus.failed.length > 0"
            type="button"
            class="chip-button"
            @click="retryDetails"
          >
            高精細を再試行
          </button>
        </div>
      </div>

      <div class="memo-viewer-canvas">
        <LightweightPreview
          v-if="sourceReady"
          :key="supplemental?.source.commit ?? 'base'"
          ref="viewerRef"
          :manifest="manifest"
          :catalog="catalog"
          :display="connectionDisplay"
          :connection-view="connectionRequest"
          :connection-appearance="appearance"
          @notice="emit('notice', $event)"
          @connection-status="connectionStatus = $event"
          @annotations-change="annotations = $event"
          @surface-pick="handleSurfacePick"
          @concept-select="handleConceptSelect"
        />
        <p v-else class="viewer-overlay" role="status">追加の解剖モデルを準備しています…</p>
        <ConnectionAnnotations
          :items="annotations"
          @focus-concept="focusConcept"
        />
        <section
          v-if="!leftOpen && !rightOpen"
          class="memo-mobile-sheet"
          aria-label="関係性メモの概要"
        >
          <template v-if="displayMemo">
            <div class="memo-mobile-sheet-head">
              <h2 class="memo-mobile-sheet-title">{{ displayMemo.title }}</h2>
              <div class="memo-mobile-sheet-legend">
                <span class="memo-legend-item">
                  <span class="memo-legend-swatch memo-legend-swatch--tight" aria-hidden="true"></span>
                  硬い {{ displayMemo.tightConceptIds.length }}
                </span>
                <span class="memo-legend-item">
                  <span class="memo-legend-swatch memo-legend-swatch--weak" aria-hidden="true"></span>
                  弱い {{ displayMemo.weakConceptIds.length }}
                </span>
              </div>
            </div>
            <div v-if="selectedStructures.length > 0" class="memo-mobile-selected">
              <span>選択中: {{ selectedStructures.map((item) => item.name).join(' / ') }}</span>
              <button type="button" class="chip-button" @click="clearConceptSelection">✕</button>
            </div>
            <p v-else class="memo-mobile-sheet-summary">
              {{ displayMemo.pathwayTitle || displayMemo.overallNote || '3D上の筋肉をタップすると部位名を確認できます' }}
            </p>
            <div class="memo-mobile-sheet-actions">
              <button type="button" class="chip-button chip-button--focus" @click="toggleRightPane">
                詳しく読む
              </button>
              <button type="button" class="chip-button" @click="toggleLeftPane">
                別のメモ
              </button>
              <button
                type="button"
                class="chip-button"
                @click="viewerRef?.fitConnectionElements(displayMemo.relatedConceptIds.flatMap((id) => catalog.concepts[id]?.elementIds ?? []))"
              >
                関連筋へ
              </button>
            </div>
          </template>
          <template v-else>
            <p class="memo-mobile-sheet-summary">メモが選択されていません。</p>
            <div class="memo-mobile-sheet-actions">
              <button type="button" class="chip-button chip-button--focus" @click="toggleLeftPane">
                メモを選ぶ
              </button>
            </div>
          </template>
        </section>
      </div>

      <div class="memo-status">
        <span v-if="sourceError && !IS_LOW_RES_ONLY" class="note note--warning" role="alert">
          {{ sourceError }}
          <button type="button" class="chip-button" :disabled="!sourceReady" @click="loadAdditionalAnatomy">追加モデルを再試行</button>
        </span>
        <span v-if="!IS_LOW_RES_ONLY && highRes && connectionStatus" class="note">
          高精細 {{ connectionStatus.loadedElementIds.length }} / {{ connectionStatus.loadedElementIds.length + connectionStatus.pendingElementIds.length }} ELEMENT
          <template v-if="connectionStatus.failed.length > 0">（失敗 {{ connectionStatus.failed.length }}）</template>
        </span>
        <span v-if="connectionStatus && connectionStatus.painPickActive" class="badge badge--warning">
          痛み位置を指定中：筋肉の表面をクリック
        </span>
        <span v-if="selectedConceptIds.length > 0" class="badge">
          選択: {{ selectedConceptIds.map((id) => catalog.concepts[id]?.japaneseName ?? id).join('、') }}
        </span>
      </div>

      <div class="memo-legend" aria-label="色と線の凡例">
        <span class="memo-legend-item">
          <span class="memo-legend-swatch memo-legend-swatch--tight" aria-hidden="true"></span>
          硬い（赤寄り）{{ appearance.showTightTint ? '' : '・色OFF' }}
        </span>
        <span class="memo-legend-item">
          <span class="memo-legend-swatch memo-legend-swatch--weak" aria-hidden="true"></span>
          弱い（青紫寄り）{{ appearance.showWeakTint ? '' : '・色OFF' }}
        </span>
        <span class="memo-legend-item">
          <span class="memo-legend-swatch memo-legend-swatch--selected" aria-hidden="true"></span>
          選択中の部位は外周だけ白線
        </span>
      </div>

      <p v-if="supplemental" class="memo-source-credit note">
        追加モデル：<a href="https://github.com/LluisV/Z-Anatomy" target="_blank" rel="noopener noreferrer">Z-Anatomy</a>
        · Gauthier Kervyn ほか · BodyParts3D由来 ·
        <a :href="supplemental.source.licenseUrl" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>
        （抽出・位置合わせ済み）
      </p>

      <div v-if="connectionStatus?.failed.length" class="memo-failures memo-failures--inline">
        <p class="note note--warning">一部の高精細モデルを読み込めませんでした。既存GLBがある部位は代替表示しています。追加モデルは再試行してください。</p>
        <ul>
          <li v-for="failure in connectionStatus.failed" :key="failure.elementId">
            <span>{{ failure.elementId }}</span>
            <span class="memo-failure-message">{{ failure.message }}</span>
          </li>
        </ul>
      </div>
    </section>

    <aside v-if="rightOpen" class="memo-pane memo-pane--right">
      <div class="memo-pane-mobile-bar">
        <span>{{ editing ? 'メモを編集' : 'メモ詳細' }}</span>
        <button type="button" class="chip-button" @click="rightOpen = false">✕ 閉じる</button>
      </div>
      <ConnectionMemoEditor
        v-if="editing && selectedMemo"
        ref="editorRef"
        :memo="selectedMemo"
        :catalog="catalog"
        @save="saveDraft"
        @cancel="cancelEdit"
        @dirty-change="handleDraftDirty"
        @draft-change="handleDraftChange"
        @pick-pain="startPainPick"
        @capture-camera="captureCamera"
        @focus-concept="focusConcept"
      />
      <ConnectionMemoDetails
        v-else-if="selectedMemo"
        :memo="selectedMemo"
        :catalog="catalog"
        :warnings="warnings"
        @edit="startEdit"
        @delete="deleteMemo"
        @focus-concept="focusConcept"
      />
      <div v-else class="memo-empty">
        <h2>説明</h2>
        <p class="note">左の一覧からメモを選択してください。</p>
      </div>
      <p v-if="editorError" class="note note--warning" role="alert">{{ editorError }}</p>
      <p v-if="painPickId" class="badge badge--warning">痛み位置を指定中です。</p>
    </aside>

    <input
      ref="fileInput"
      class="hidden-file-input"
      type="file"
      accept=".json,application/json"
      @change="handleFileInput"
    />

    <div v-if="pendingSelectId" class="memo-modal" role="dialog" aria-modal="true">
      <div class="memo-modal-body">
        <h2>未保存の変更があります</h2>
        <p class="note">別のメモへ移動する前に、編集内容をどう扱うか選んでください。</p>
        <div class="button-row">
          <button type="button" class="action-button" @click="resolvePendingSelect('save')">保存して移動</button>
          <button type="button" class="chip-button" @click="resolvePendingSelect('discard')">破棄して移動</button>
          <button type="button" class="chip-button" @click="resolvePendingSelect('back')">戻る</button>
        </div>
      </div>
    </div>

    <div v-if="importState" class="memo-modal" role="dialog" aria-modal="true">
      <div class="memo-modal-body">
        <h2>メモ ID が重複しています</h2>
        <p class="note">各ファイルのメモについて、置換か別メモとして追加かを選んでください。</p>
        <ul class="memo-conflicts">
          <li v-for="conflict in importState.conflicts" :key="conflict.memoId">
            <p class="memo-strong">{{ conflict.incomingTitle }}</p>
            <p class="note">既存: {{ conflict.existingTitle }}（{{ conflict.memoId }}）</p>
            <select v-model="importState.decisions[conflict.memoId]">
              <option value="replace">置換</option>
              <option value="add">別メモとして追加</option>
              <option value="cancel">取り込みを取消</option>
            </select>
          </li>
        </ul>
        <div class="button-row">
          <button type="button" class="action-button" @click="applyImport">取り込む</button>
          <button type="button" class="chip-button" @click="cancelImport">キャンセル</button>
        </div>
      </div>
    </div>
  </div>
</template>
