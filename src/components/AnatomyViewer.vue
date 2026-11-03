<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import {
  createAnatomyViewer,
  type AnatomyViewerHandle,
  type ViewerSelection,
  type ViewerStatus,
} from '../lib/createAnatomyViewer'
import type { AnatomyModelDefinition } from '../lib/anatomyModels'

const props = defineProps<{ model: AnatomyModelDefinition }>()

const emit = defineEmits<{
  (event: 'status-change', status: ViewerStatus, message: string): void
  (event: 'selection-change', selection: ViewerSelection | null): void
}>()

const container = ref<HTMLDivElement | null>(null)
const viewer = shallowRef<AnatomyViewerHandle | null>(null)

onMounted(() => {
  const element = container.value
  if (!element) return
  try {
    viewer.value = createAnatomyViewer({
      container: element,
      model: props.model,
      onStatusChange: (status, message) => emit('status-change', status, message ?? ''),
      onSelectionChange: (selection) => emit('selection-change', selection),
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    emit(
      'status-change',
      'error',
      `WebGL の初期化に失敗しました。ブラウザのハードウェアアクセラレーション設定を確認してください。（${detail}）`,
    )
  }
})

onBeforeUnmount(() => {
  viewer.value?.dispose()
  viewer.value = null
})

defineExpose({
  reset: () => viewer.value?.reset(),
})
</script>

<template>
  <div ref="container" class="anatomy-viewer" role="application" aria-label="3D 人体モデルビューア"></div>
</template>
