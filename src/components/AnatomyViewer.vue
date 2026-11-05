<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  createAnatomyViewer,
  type AnatomyViewerHandle,
  type FitOptions,
  type ViewerHideRequest,
  type ViewerSelection,
  type ViewerStatus,
} from '../lib/createAnatomyViewer'
import type { AtlasCatalog } from '../lib/anatomyModels'
import type { DisplayState } from '../lib/displayState'
import type { ViewDirection } from '../lib/anatomicalDirections'

const props = defineProps<{ catalog: AtlasCatalog; displayState: DisplayState }>()

const emit = defineEmits<{
  (event: 'status-change', status: ViewerStatus): void
  (event: 'selection-change', selection: ViewerSelection | null): void
  (event: 'hide-request', request: ViewerHideRequest): void
  (event: 'notice', message: string): void
}>()

const container = ref<HTMLDivElement | null>(null)
const viewer = shallowRef<AnatomyViewerHandle | null>(null)

onMounted(() => {
  const element = container.value
  if (!element) return
  try {
    viewer.value = createAnatomyViewer({
      container: element,
      catalog: props.catalog,
      displayState: props.displayState,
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
  () => props.displayState,
  (state) => viewer.value?.setDisplayState(state),
  { deep: true },
)

onBeforeUnmount(() => {
  viewer.value?.dispose()
  viewer.value = null
})

defineExpose({
  fitToConcepts: (conceptIds: string[], options?: FitOptions) =>
    viewer.value?.fitToConcepts(conceptIds, options),
  fitAllVisible: (options?: FitOptions) => viewer.value?.fitAllVisible(options),
  resetView: () => viewer.value?.resetView(),
  setViewDirection: (direction: ViewDirection) => viewer.value?.setViewDirection(direction),
  retryFailed: () => viewer.value?.retryFailed(),
})
</script>

<template>
  <div
    ref="container"
    class="anatomy-viewer"
    role="application"
    aria-label="3D 人体モデルビューア"
  ></div>
</template>
