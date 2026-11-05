<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  createLightweightPreview,
  type LightweightPreviewHandle,
  type PreviewSelection,
  type PreviewStatus,
} from '../lib/createLightweightPreview'
import type { PreviewManifest } from '../lib/lightweightParts'
import type { ViewDirection } from '../lib/anatomicalDirections'

const props = defineProps<{
  manifest: PreviewManifest
  skinVisible: boolean
  skinOpacity: number
}>()

const emit = defineEmits<{
  (event: 'status-change', status: PreviewStatus): void
  (event: 'selection-change', selection: PreviewSelection | null): void
  (event: 'notice', message: string): void
}>()

const container = ref<HTMLDivElement | null>(null)
const viewer = shallowRef<LightweightPreviewHandle | null>(null)

onMounted(() => {
  const element = container.value
  if (!element) return
  try {
    viewer.value = createLightweightPreview({
      container: element,
      manifest: props.manifest,
      onStatusChange: (status) => emit('status-change', status),
      onSelectionChange: (selection) => emit('selection-change', selection),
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
  () => props.skinVisible,
  (visible) => viewer.value?.setSkinVisible(visible),
)

watch(
  () => props.skinOpacity,
  (opacity) => viewer.value?.setSkinOpacity(opacity),
)

onBeforeUnmount(() => {
  viewer.value?.dispose()
  viewer.value = null
})

defineExpose({
  selectPart: (label: number | null) => viewer.value?.selectPart(label),
  setIsolated: (label: number | null) => viewer.value?.setIsolated(label),
  fitPart: (label: number) => viewer.value?.fitPart(label),
  fitAll: (options?: { direction?: ViewDirection; animate?: boolean }) =>
    viewer.value?.fitAll(options),
  setViewDirection: (direction: ViewDirection) => viewer.value?.setViewDirection(direction),
  retryLayer: (layer: 'muscles' | 'skin') => viewer.value?.retryLayer(layer),
})
</script>

<template>
  <div
    ref="container"
    class="anatomy-viewer"
    role="application"
    aria-label="既存軽量GLBの試用ビューア"
  ></div>
</template>
