<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  createLightweightPreview,
  type ConnectionViewStatus,
  type LightweightPreviewHandle,
  type PreviewHideRequest,
  type PreviewSelection,
  type PreviewStatus,
  type SurfacePick,
} from '../lib/createLightweightPreview'
import type { PreviewManifest } from '../lib/lightweightParts'
import type { PreviewDisplayState } from '../lib/previewDisplayState'
import type { ViewDirection } from '../lib/anatomicalDirections'
import type { AtlasCatalog } from '../lib/anatomyModels'
import type { ConnectionViewRequest } from '../lib/connectionRenderPlan'
import type { ConnectionAppearance } from '../lib/connectionAppearance'
import type { PositionedAnnotation } from '../lib/connectionAnnotations'

const props = defineProps<{
  manifest: PreviewManifest
  display: PreviewDisplayState
  catalog?: AtlasCatalog
  connectionView?: ConnectionViewRequest | null
  connectionAppearance?: ConnectionAppearance
}>()

const emit = defineEmits<{
  (event: 'status-change', status: PreviewStatus): void
  (event: 'selection-change', selection: PreviewSelection | null): void
  (event: 'hide-request', request: PreviewHideRequest): void
  (event: 'notice', message: string): void
  (event: 'connection-status', status: ConnectionViewStatus): void
  (event: 'annotations-change', items: PositionedAnnotation[]): void
  (event: 'surface-pick', pick: SurfacePick): void
  (event: 'concept-select', conceptIds: string[]): void
}>()

const container = ref<HTMLDivElement | null>(null)
const viewer = shallowRef<LightweightPreviewHandle | null>(null)

onMounted(() => {
  const element = container.value
  if (!element) return
  try {
    // 初期状態を渡して作成する。皮膚設定と初期表示を watch の初回発火に頼らない。
    viewer.value = createLightweightPreview({
      container: element,
      manifest: props.manifest,
      catalog: props.catalog,
      display: props.display,
      connectionView: props.connectionView ?? null,
      connectionAppearance: props.connectionAppearance,
      onStatusChange: (status) => emit('status-change', status),
      onSelectionChange: (selection) => emit('selection-change', selection),
      onHideRequest: (request) => emit('hide-request', request),
      onNotice: (message) => emit('notice', message),
      onConnectionStatusChange: (status) => emit('connection-status', status),
      onAnnotationsChange: (items) => emit('annotations-change', items),
      onSurfacePick: (pick) => emit('surface-pick', pick),
      onConceptSelect: (conceptIds) => emit('concept-select', conceptIds),
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    emit(
      'notice',
      `WebGL の初期化に失敗しました。ハードウェアアクセラレーションを確認してください。（${detail}）`,
    )
  }
})

watch(
  () => props.display,
  (next) => viewer.value?.applyDisplayState(next),
  { deep: true },
)

watch(
  () => props.connectionView,
  (next) => viewer.value?.applyConnectionView(next ?? null),
)

watch(
  // スイッチだけの変更は色と描画予約に留め、計画やカメラを触らない。
  () => [props.connectionAppearance?.showTightTint, props.connectionAppearance?.showWeakTint],
  () => viewer.value?.applyConnectionAppearance(props.connectionAppearance ?? null),
)

onBeforeUnmount(() => {
  viewer.value?.dispose()
  viewer.value = null
})

defineExpose({
  applyConnectionView: (view: ConnectionViewRequest | null) =>
    viewer.value?.applyConnectionView(view),
  applyConnectionAppearance: (appearance: ConnectionAppearance | null) =>
    viewer.value?.applyConnectionAppearance(appearance),
  selectConnectionConcepts: (conceptIds: readonly string[]) =>
    viewer.value?.selectConnectionConcepts(conceptIds),
  setPainPickMode: (active: boolean) => viewer.value?.setPainPickMode(active),
  getCameraPose: () =>
    viewer.value?.getCameraPose() ?? { position: [0, 900, -2400], target: [0, 900, 0] },
  setCameraPose: (pose: { position: [number, number, number]; target: [number, number, number] }) =>
    viewer.value?.setCameraPose(pose),
  fitConnectionElements: (elementIds: readonly string[]) =>
    viewer.value?.fitConnectionElements(elementIds),
  retryConnectionDetails: () => viewer.value?.retryConnectionDetails(),
  getConnectionStats: () =>
    viewer.value?.getConnectionStats() ?? { cachedBytes: 0, cachedElements: 0, detailElements: 0 },
  fitFocus: () => viewer.value?.fitFocus(),
  fitPart: (label: number) => viewer.value?.fitPart(label),
  fitAll: (options?: { direction?: ViewDirection; animate?: boolean }) =>
    viewer.value?.fitAll(options),
  setViewDirection: (direction: ViewDirection) => viewer.value?.setViewDirection(direction),
  retryLayer: (layer: 'muscles' | 'skin') => viewer.value?.retryLayer(layer),
  retryDetail: () => viewer.value?.retryDetail(),
  getRenderStats: () => viewer.value?.getRenderStats() ?? { requests: 0, frames: 0 },
  getResourceInfo: () =>
    viewer.value?.getResourceInfo() ?? { geometries: 0, textures: 0, meshes: 0 },
})

// 開発時の計測用（静止時に描画予約が増えないことの確認）。
if (import.meta.env.DEV) {
  ;(window as unknown as Record<string, unknown>).__lightweightPreview = viewer
}
</script>

<template>
  <div
    ref="container"
    class="anatomy-viewer"
    role="application"
    aria-label="既存軽量GLBの試用ビューア"
  ></div>
</template>
