<script setup lang="ts">
import { computed } from 'vue'
import type { DisplayState } from '../lib/displayState'
import type { SystemId } from '../lib/anatomyModels'
import { SYSTEM_LABELS } from '../lib/anatomyModels'
import type { ViewerStatus } from '../lib/createAnatomyViewer'
import { VIEW_DIRECTION_LABELS, type ViewDirection } from '../lib/anatomicalDirections'

const props = defineProps<{
  displayState: DisplayState
  status: ViewerStatus | null
  busy: boolean
}>()

const emit = defineEmits<{
  (event: 'toggle-system', id: SystemId, enabled: boolean): void
  (event: 'set-system-opacity', id: SystemId, value: number): void
  (event: 'set-option', key: 'dimOthers' | 'focusOnly' | 'surfaceTransparency', value: boolean): void
  (event: 'fit-focus'): void
  (event: 'reset-view'): void
  (event: 'reset-display'): void
  (event: 'view', direction: ViewDirection): void
  (event: 'retry-failed'): void
  (event: 'clear-focus'): void
}>()

const systems: SystemId[] = ['muscle', 'skeleton', 'nerve']
const directions: ViewDirection[] = ['front', 'back', 'left', 'right']

const focusCount = computed(() => props.displayState.focusConceptIds.length)
const failedTotal = computed(() =>
  props.status
    ? systems.reduce((sum, id) => sum + (props.status?.counts[id]?.failed ?? 0), 0)
    : 0,
)
const superficialInfo = computed(() => {
  const surface = props.displayState.surfaceTransparency
  return surface ? '表層と分類された筋のみを 0.15 にします。未分類は透過しません。' : ''
})

function opacityPercent(value: number): number {
  return Math.round(value * 100)
}

function onSystemToggle(id: SystemId, event: Event): void {
  emit('toggle-system', id, (event.target as HTMLInputElement).checked)
}

function onSystemOpacity(id: SystemId, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  emit('set-system-opacity', id, value / 100)
}

function onOption(key: 'dimOthers' | 'focusOnly' | 'surfaceTransparency', event: Event): void {
  emit('set-option', key, (event.target as HTMLInputElement).checked)
}
</script>

<template>
  <div class="controls">
    <section class="panel-block">
      <h2>系統</h2>
      <ul class="system-list">
        <li v-for="id in systems" :key="id" class="system-row">
          <label class="system-head">
            <input
              type="checkbox"
              :checked="displayState.systems[id].enabled"
              @change="onSystemToggle(id, $event)"
            />
            <span class="system-name">{{ SYSTEM_LABELS[id] }}</span>
            <span class="system-count">
              {{ status?.counts[id].loaded ?? 0 }} / {{ status?.counts[id].total ?? 0 }}
              <template v-if="(status?.counts[id].failed ?? 0) > 0">
                <span class="system-failed">失敗 {{ status?.counts[id].failed }}</span>
              </template>
            </span>
          </label>
          <label class="opacity-row">
            <span>透明度</span>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              :value="opacityPercent(displayState.systems[id].opacity)"
              :disabled="!displayState.systems[id].enabled"
              @input="onSystemOpacity(id, $event)"
            />
            <span class="opacity-value">{{ opacityPercent(displayState.systems[id].opacity) }}%</span>
          </label>
        </li>
      </ul>
      <p v-if="failedTotal > 0" class="note note--warning">
        読み込みに失敗した ELEMENT が {{ failedTotal }} 件あります。
        <button type="button" class="link-button" @click="emit('retry-failed')">再試行</button>
      </p>
      <p class="note">OFF にしても破棄せず非表示にするだけです。再表示は即時です。</p>
    </section>

    <section class="panel-block">
      <h2>注目と透過</h2>
      <label class="check-row">
        <input
          type="checkbox"
          :checked="displayState.surfaceTransparency"
          @change="onOption('surfaceTransparency', $event)"
        />
        <span>表層筋を透過</span>
      </label>
      <p v-if="superficialInfo" class="note">{{ superficialInfo }}</p>

      <label class="check-row">
        <input
          type="checkbox"
          :checked="displayState.dimOthers"
          @change="onOption('dimOthers', $event)"
        />
        <span>注目以外の筋肉を薄く（0.08）</span>
      </label>
      <label class="check-row">
        <input
          type="checkbox"
          :checked="displayState.focusOnly"
          @change="onOption('focusOnly', $event)"
        />
        <span>注目のみ表示</span>
      </label>
      <p class="note">
        注目 {{ focusCount }} 件。
        <button
          type="button"
          class="link-button"
          :disabled="focusCount === 0"
          @click="emit('clear-focus')"
        >
          注目を解除
        </button>
      </p>
      <div class="button-row">
        <button
          type="button"
          class="action-button"
          :disabled="focusCount === 0"
          @click="emit('fit-focus')"
        >
          注目部位を画面に収める
        </button>
        <button type="button" class="action-button" @click="emit('reset-view')">
          全身へ戻る
        </button>
      </div>
    </section>

    <section class="panel-block">
      <h2>視点</h2>
      <div class="button-grid">
        <button
          v-for="direction in directions"
          :key="direction"
          type="button"
          class="chip-button"
          @click="emit('view', direction)"
        >
          {{ VIEW_DIRECTION_LABELS[direction] }}
        </button>
      </div>
      <p class="note">「全身へ戻る」は表示設定を変えずに構図だけ戻します。</p>
      <button type="button" class="action-button action-button--wide" @click="emit('reset-display')">
        表示設定を初期化
      </button>
      <p class="note">初期化はこのモードの非表示設定も解除します。反対モードは変更しません。</p>
    </section>
  </div>
</template>
