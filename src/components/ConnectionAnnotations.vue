<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { PositionedAnnotation } from '../lib/connectionAnnotations'

defineProps<{
  items: PositionedAnnotation[]
}>()

const emit = defineEmits<{
  (event: 'focus-concept', conceptId: string): void
}>()

const root = ref<HTMLDivElement | null>(null)
const width = ref(1)
const height = ref(1)
const expanded = ref<Set<string>>(new Set())
let observer: ResizeObserver | null = null

onMounted(() => {
  const element = root.value
  if (!element) return
  const update = (): void => {
    width.value = element.clientWidth || 1
    height.value = element.clientHeight || 1
  }
  update()
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(update)
    observer.observe(element)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})

function lineEnd(item: PositionedAnnotation): number {
  return item.side === 'left' ? item.labelX + 6 : item.labelX - 6
}

function labelStyle(item: PositionedAnnotation): Record<string, string> {
  return {
    left: `${item.labelX}px`,
    top: `${item.labelY}px`,
    transform: item.side === 'left' ? 'translateY(-50%)' : 'translate(-100%, -50%)',
  }
}

function toggleGroup(item: PositionedAnnotation): void {
  if (!item.members || item.members.length === 0) return
  const next = new Set(expanded.value)
  if (next.has(item.id)) next.delete(item.id)
  else next.add(item.id)
  expanded.value = next
}

function activate(item: PositionedAnnotation): void {
  if (item.members && item.members.length > 0) toggleGroup(item)
  else if (item.conceptId) emit('focus-concept', item.conceptId)
}

function memberStyle(item: PositionedAnnotation): Record<string, string> {
  const maxWidth = 220
  const left =
    item.side === 'left'
      ? Math.min(item.labelX, Math.max(4, width.value - maxWidth - 4))
      : Math.max(4, item.labelX - maxWidth)
  return {
    left: `${left}px`,
    top: `${item.labelY + 16}px`,
    width: `${maxWidth}px`,
  }
}
</script>

<template>
  <div ref="root" class="connection-annotations">
    <svg
      class="annotation-lines"
      :viewBox="`0 0 ${width} ${height}`"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <line
        v-for="item in items.filter((entry) => entry.kind === 'label' && entry.visible)"
        :key="`line-${item.id}`"
        :x1="item.anchorX"
        :y1="item.anchorY"
        :x2="lineEnd(item)"
        :y2="item.labelY"
        :class="['annotation-line', `annotation-line--${item.state ?? 'none'}`]"
      />
    </svg>

    <button
      v-for="item in items.filter((entry) => entry.kind === 'label' && entry.visible)"
      :key="item.id"
      type="button"
      class="annotation-label"
      :class="[`annotation-label--${item.state ?? 'none'}`, { 'annotation-label--behind': item.behind }]"
      :style="labelStyle(item)"
      :title="`${item.text}${item.behind ? '（裏側）' : ''}`"
      @click="activate(item)"
    >
      <span class="annotation-name">{{ item.text }}</span>
      <span v-if="item.members && item.members.length > 0" class="annotation-count">
        {{ expanded.has(item.id) ? '閉じる' : '展開' }}
      </span>
      <span v-if="item.behind" class="annotation-behind">裏側</span>
    </button>

    <div
      v-for="item in items.filter((entry) => entry.kind === 'label' && entry.visible && entry.members && expanded.has(entry.id))"
      :key="`members-${item.id}`"
      class="annotation-members"
      :style="memberStyle(item)"
    >
      <button
        v-for="member in item.members"
        :key="member.conceptId"
        type="button"
        class="annotation-member"
        :class="`annotation-label--${member.state ?? 'none'}`"
        @click="emit('focus-concept', member.conceptId)"
      >
        {{ member.text }}
      </button>
    </div>

    <div
      v-for="item in items.filter((entry) => entry.kind === 'pain' && entry.visible)"
      :key="item.id"
      class="pain-marker"
      :class="{ 'pain-marker--behind': item.behind }"
      :style="{ left: `${item.anchorX}px`, top: `${item.anchorY}px` }"
      :title="item.behind ? '痛み位置（裏側）' : '痛み位置'"
    >
      <span class="pain-star" aria-hidden="true">★</span>
      <span class="pain-number">{{ item.text }}</span>
      <span v-if="item.behind" class="pain-behind">裏側</span>
    </div>
  </div>
</template>
