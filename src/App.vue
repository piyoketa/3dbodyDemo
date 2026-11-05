<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import AnatomyViewer from './components/AnatomyViewer.vue'
import AtlasControls from './components/AtlasControls.vue'
import StructureBrowser from './components/StructureBrowser.vue'
import LightweightPreview from './components/LightweightPreview.vue'
import LightweightPanel from './components/LightweightPanel.vue'
import {
  DATA_SOURCE,
  SYSTEM_LABELS,
  loadAtlasCatalog,
  type AtlasCatalog,
  type SystemId,
} from './lib/anatomyModels'
import { createDefaultDisplayState, type DisplayState } from './lib/displayState'
import type { ViewerSelection, ViewerStatus } from './lib/createAnatomyViewer'
import type { PreviewSelection, PreviewStatus } from './lib/createLightweightPreview'
import { PREVIEW_PARTS_URL, parsePreviewManifest, type PreviewManifest } from './lib/lightweightParts'
import { findDetailTargetPart } from './lib/previewDetail'
import {
  addFocusLabel,
  createDefaultPreviewDisplayState,
  removeFocusLabel,
  resetPreviewDisplayState,
  restoreHiddenLabels,
  setDetailRequested,
  setFocusOnly,
  toggleHiddenLabel,
  type PreviewDisplayState,
} from './lib/previewDisplayState'
import type { ViewDirection } from './lib/anatomicalDirections'
import { EXPLANATION_PRESET, type PresetStage } from './data/explanationPresets'

type ViewMode = 'glb' | 'obj'

const viewMode = ref<ViewMode>('glb')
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

function setViewMode(mode: ViewMode): void {
  if (viewMode.value === mode) return
  viewMode.value = mode
  // v-if でビューアを破棄するため、選択・注目・非表示・詳細要求は初期値へ戻す。
  // 皮膚設定だけは App の現在値を保持して再適用する。
  if (mode === 'glb') {
    previewSelection.value = null
    previewStatus.value = null
    Object.assign(previewDisplay, resetPreviewDisplayState(previewDisplay))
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

function togglePreviewHidden(label: number): void {
  Object.assign(previewDisplay, toggleHiddenLabel(previewDisplay, label))
}

function setPreviewFocusOnly(value: boolean): void {
  Object.assign(previewDisplay, setFocusOnly(previewDisplay, value))
}

function restorePreviewHidden(): void {
  Object.assign(previewDisplay, restoreHiddenLabels(previewDisplay))
}

function resetPreviewDisplay(): void {
  const next = resetPreviewDisplayState(previewDisplay)
  Object.assign(previewDisplay, {
    ...createDefaultPreviewDisplayState(),
    skinVisible: next.skinVisible,
    skinOpacity: next.skinOpacity,
  })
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

function toggleHidden(conceptId: string): void {
  const current = displayState.conceptOverrides[conceptId]
  if (current?.hidden) {
    const next = { ...current }
    delete next.hidden
    if (Object.keys(next).length === 0) delete displayState.conceptOverrides[conceptId]
    else displayState.conceptOverrides[conceptId] = next
    return
  }
  displayState.conceptOverrides[conceptId] = { ...current, hidden: true }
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
  viewerRef.value?.resetView()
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
  for (const conceptId of conceptIds) delete displayState.conceptOverrides[conceptId]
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
    <header class="app-header">
      <div>
        <h1>BodyParts3D 全身アトラス</h1>
        <p class="app-subtitle">
          Vue 3 + Three.js による筋肉・骨格・神経の閲覧（MVP-1 / 説明用表示）
        </p>
      </div>
      <div class="header-actions">
        <div class="mode-switch" role="group" aria-label="表示方式">
          <button
            type="button"
            class="chip-button"
            :aria-pressed="viewMode === 'glb'"
            @click="setViewMode('glb')"
          >
            軽量GLB（試用）
          </button>
          <button
            type="button"
            class="chip-button"
            :aria-pressed="viewMode === 'obj'"
            @click="setViewMode('obj')"
          >
            既存OBJ（全身アトラス）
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

    <main class="app-main">
      <section class="viewer-pane">
        <template v-if="viewMode === 'glb'">
          <LightweightPreview
            v-if="previewManifest"
            ref="previewRef"
            :manifest="previewManifest"
            :display="previewDisplay"
            @status-change="handlePreviewStatus"
            @selection-change="handlePreviewSelection"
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
      </section>

      <aside class="panel">
        <LightweightPanel
          v-if="viewMode === 'glb' && previewManifest"
          :manifest="previewManifest"
          :catalog="catalog"
          :status="previewStatus"
          :selection="previewSelection"
          :display="previewDisplay"
          @update:skin-visible="previewDisplay.skinVisible = $event"
          @update:skin-opacity="previewDisplay.skinOpacity = $event"
          @select-part="selectPreviewPart"
          @add-focus="addPreviewFocus"
          @remove-focus="removePreviewFocus"
          @toggle-hidden="togglePreviewHidden"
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
          </template>
          <p v-else class="muted">
            3D のメッシュをクリックすると選択されます。ドラッグでは選択されません。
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
            <li><span>空白クリック</span>選択解除</li>
          </ul>
          <p class="note">
            薄く表示した筋肉より、不透明な筋肉・注目部位を優先して選択します。薄い部位は部位リストから選べます。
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
  </div>
</template>
