<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  createLightweightPreview,
  type LightweightPreviewHandle,
  type PreviewHideRequest,
  type PreviewSelection,
  type PreviewStatus,
} from '../lib/createLightweightPreview'
import type { PreviewManifest } from '../lib/lightweightParts'
import type { PreviewDisplayState } from '../lib/previewDisplayState'
import type { ViewDirection } from '../lib/anatomicalDirections'

const props = defineProps<{
  manifest: PreviewManifest
  display: PreviewDisplayState
}>()

const emit = defineEmits<{
  (event: 'status-change', status: PreviewStatus): void
  (event: 'selection-change', selection: PreviewSelection | null): void
  (event: 'hide-request', request: PreviewHideRequest): void
  (event: 'notice', message: string): void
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
      display: props.display,
      onStatusChange: (status) => emit('status-change', status),
      onSelectionChange: (selection) => emit('selection-change', selection),
      onHideRequest: (request) => emit('hide-request', request),
      onNotice: (message) => emit('notice', message),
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

onBeforeUnmount(() => {
  viewer.value?.dispose()
  viewer.value = null
})

defineExpose({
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
