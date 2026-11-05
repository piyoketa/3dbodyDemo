<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AtlasCatalog } from '../lib/anatomyModels'
import type { PreviewLayerId } from '../lib/lightweightParts'
import {
  PREVIEW_FOCUS_PART_IDS,
  applyCatalogNames,
  filterParts,
  unionPartBounds,
  type PreviewManifest,
  type PreviewPart,
} from '../lib/lightweightParts'
import type { PreviewSelection, PreviewStatus } from '../lib/createLightweightPreview'
import { VIEW_DIRECTION_LABELS, type ViewDirection } from '../lib/anatomicalDirections'

const props = defineProps<{
  manifest: PreviewManifest
  catalog: AtlasCatalog | null
  status: PreviewStatus | null
  selection: PreviewSelection | null
  skinVisible: boolean
  skinOpacity: number
}>()

const emit = defineEmits<{
  (event: 'update:skin-visible', value: boolean): void
  (event: 'update:skin-opacity', value: number): void
  (event: 'select-part', label: number | null): void
  (event: 'isolate-part', label: number | null): void
  (event: 'fit-part', label: number): void
  (event: 'fit-all'): void
  (event: 'view', direction: ViewDirection): void
  (event: 'retry-layer', layer: PreviewLayerId): void
  (event: 'switch-mode', mode: 'obj'): void
}>()

const PAGE_SIZE = 40
const directions: ViewDirection[] = ['front', 'back', 'left', 'right']

const query = ref('')
const sideFilter = ref<'all' | 'L' | 'R' | 'M'>('all')
const page = ref(0)

/**
 * 既存カタログは FMA が一致する場合だけ日本語名を補完するために使う。
 * 一致しない部位は配布英語名のまま。
 */
const parts = computed<PreviewPart[]>(() => {
  const base = props.manifest.layers.muscles.parts
  return props.catalog ? applyCatalogNames(base, props.catalog.concepts) : base
})

const matchedCount = computed(() => parts.value.filter((part) => part.japaneseName).length)

const bounds = computed(() => unionPartBounds(parts.value))

const filtered = computed(() => {
  const matched = filterParts(parts.value, query.value)
  const bySide =
    sideFilter.value === 'all' ? matched : matched.filter((part) => part.side === sideFilter.value)
  return bySide
})

const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)))
const visibleParts = computed(() =>
  filtered.value.slice(page.value * PAGE_SIZE, page.value * PAGE_SIZE + PAGE_SIZE),
)

watch([query, sideFilter], () => {
  page.value = 0
})

watch(pageCount, (count) => {
  if (page.value >= count) page.value = Math.max(0, count - 1)
})

const selectedLabel = computed(() => props.selection?.part.label ?? null)

const selectedPart = computed<PreviewPart | null>(() => {
  const label = props.selection?.part.label
  if (label === undefined) return null
  return parts.value[label] ?? props.selection?.part ?? null
})

const focusParts = computed(() =>
  PREVIEW_FOCUS_PART_IDS.map((id) => parts.value.find((part) => part.id === id)).filter(
    (part): part is PreviewPart => part !== undefined,
  ),
)

const phaseLabel = computed(() => {
  switch (props.status?.phase) {
    case 'ready':
      return '表示可能'
    case 'partial':
      return '筋肉のみ表示（皮膚の読み込みに失敗）'
    case 'error':
      return '筋肉を読み込めませんでした'
    default:
      return '読み込み中'
  }
})

const phase = computed(() => props.status?.phase ?? 'loading')

const layerLabels: Record<PreviewLayerId, string> = { muscles: '筋肉', skin: '皮膚' }

function displayName(part: PreviewPart): string {
  return part.japaneseName ?? part.name
}

function onSkinToggle(event: Event): void {
  emit('update:skin-visible', (event.target as HTMLInputElement).checked)
}

function onSkinOpacity(event: Event): void {
  emit('update:skin-opacity', Number((event.target as HTMLInputElement).value) / 100)
}

function onSideChange(event: Event): void {
  sideFilter.value = (event.target as HTMLSelectElement).value as 'all' | 'L' | 'R' | 'M'
}

function toggleIsolation(): void {
  if (selectedLabel.value === null) return
  emit('isolate-part', props.selection?.isolated ? null : selectedLabel.value)
}

function sideLabel(side: PreviewPart['side']): string {
  return side === 'L' ? '左' : side === 'R' ? '右' : '正中'
}
</script>

<template>
  <div class="controls">
    <section class="panel-block">
      <h2>試用モード（軽量GLB）</h2>
      <p class="status-line" :data-status="phase">
        <span class="status-dot" aria-hidden="true"></span>{{ phaseLabel }}
      </p>
      <ul class="system-list">
        <li v-for="layer in (['muscles', 'skin'] as PreviewLayerId[])" :key="layer" class="system-row">
          <div class="system-head">
            <span class="system-name">{{ layerLabels[layer] }}</span>
            <span class="system-count">
              <template v-if="status?.layers[layer].state === 'ready'">
                {{ status.layers[layer].triangles.toLocaleString() }} 三角形
              </template>
              <template v-else-if="status?.layers[layer].state === 'error'">
                <span class="system-failed">失敗</span>
              </template>
              <template v-else>読み込み中</template>
            </span>
          </div>
          <p v-if="status?.layers[layer].message" class="note note--warning">
            {{ status.layers[layer].message }}
            <button type="button" class="link-button" @click="emit('retry-layer', layer)">
              再試行
            </button>
          </p>
        </li>
      </ul>
      <p v-if="status" class="note">
        draw call {{ status.drawCalls }} / 描画三角形 {{ status.renderedTriangles.toLocaleString() }}
      </p>
      <p v-if="status?.phase === 'error'" class="note note--warning">
        表示できない場合は既存OBJの全身アトラスへ切り替えられます。
        <button type="button" class="link-button" @click="emit('switch-mode', 'obj')">
          既存OBJで表示
        </button>
      </p>

      <label class="check-row">
        <input type="checkbox" :checked="skinVisible" @change="onSkinToggle" />
        <span>皮膚ガイドを表示</span>
      </label>
      <label class="opacity-row">
        <span>皮膚の不透明度</span>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          :value="Math.round(skinOpacity * 100)"
          :disabled="!skinVisible"
          @input="onSkinOpacity"
        />
        <span class="opacity-value">{{ Math.round(skinOpacity * 100) }}%</span>
      </label>
      <p class="note">皮膚は選択対象外です。筋肉だけをクリックで選べます。</p>
    </section>

    <section class="panel-block">
      <h2>確認したい部位</h2>
      <div class="button-grid">
        <button
          v-for="part in focusParts"
          :key="part.id"
          type="button"
          class="chip-button"
          :aria-pressed="selectedLabel === part.label"
          @click="emit('select-part', part.label); emit('fit-part', part.label)"
        >
          {{ part.japaneseName ?? part.name }}
        </button>
      </div>
      <p class="note">小胸筋と斜角筋は単独表示で厚みと走行を確認します。</p>
    </section>

    <section class="panel-block">
      <h2>選択中の部位</h2>
      <template v-if="selection && selectedPart">
        <p class="selection-title">{{ displayName(selectedPart) }}</p>
        <p class="selection-en">{{ selectedPart.name }}</p>
        <dl class="kv">
          <dt>配布ID</dt>
          <dd>{{ selectedPart.id }}</dd>
          <dt>FMA</dt>
          <dd>{{ selectedPart.fma ?? 'なし' }}</dd>
          <dt>左右</dt>
          <dd>{{ sideLabel(selectedPart.side) }}</dd>
          <dt>三角形 / ラベル</dt>
          <dd>{{ selection.triangleCount.toLocaleString() }} / {{ selectedPart.label }}</dd>
          <dt>日本語名</dt>
          <dd>{{ selectedPart.japaneseName ? '既存カタログと一致' : '一致なし（英語名を使用）' }}</dd>
        </dl>
        <div class="button-row">
          <button type="button" class="chip-button" @click="emit('fit-part', selectedPart.label)">
            対象へ寄る
          </button>
          <button
            type="button"
            class="chip-button chip-button--focus"
            :aria-pressed="selection.isolated"
            @click="toggleIsolation"
          >
            {{ selection.isolated ? '全体に戻す' : '対象のみ表示' }}
          </button>
          <button type="button" class="chip-button" @click="emit('select-part', null)">
            選択解除
          </button>
        </div>
      </template>
      <p v-else class="muted">
        筋肉メッシュをクリックするか、下のリストから選びます。ドラッグでは選択されません。
      </p>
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
      <button type="button" class="action-button action-button--wide" @click="emit('fit-all')">
        全身へ戻る
      </button>
    </section>

    <section class="panel-block">
      <h2>筋肉リスト（{{ parts.length }} 部位）</h2>
      <p class="note">
        FMA が既存カタログと一致した {{ matchedCount }} 部位だけ日本語名を補完しています。
      </p>
      <div class="filter-grid">
        <label class="field">
          <span>検索</span>
          <input v-model="query" type="search" placeholder="英語名・日本語名・FMA" />
        </label>
        <label class="field">
          <span>左右</span>
          <select :value="sideFilter" @change="onSideChange">
            <option value="all">すべて</option>
            <option value="L">左</option>
            <option value="R">右</option>
            <option value="M">正中</option>
          </select>
        </label>
      </div>
      <p class="browser-summary">{{ filtered.length }} 件中 {{ visibleParts.length }} 件を表示</p>
      <ul class="concept-list">
        <li
          v-for="part in visibleParts"
          :key="part.id"
          class="concept-row"
          :class="{ 'concept-row--focus': part.label === selectedLabel }"
        >
          <button type="button" class="link-button" @click="emit('select-part', part.label)">
            {{ displayName(part) }}
          </button>
          <span class="concept-en">{{ part.name }}</span>
          <span class="badge badge--id">{{ part.fma ?? part.id }}</span>
        </li>
      </ul>
      <div class="pager">
        <button
          type="button"
          class="chip-button"
          :disabled="page === 0"
          @click="page = Math.max(0, page - 1)"
        >
          前へ
        </button>
        <span class="opacity-value">{{ page + 1 }} / {{ pageCount }}</span>
        <button
          type="button"
          class="chip-button"
          :disabled="page >= pageCount - 1"
          @click="page = Math.min(pageCount - 1, page + 1)"
        >
          次へ
        </button>
      </div>
    </section>

    <section class="panel-block">
      <h2>操作</h2>
      <ul class="controls-list">
        <li><span>左ドラッグ</span>回転</li>
        <li><span>ホイール / ピンチ</span>拡大・縮小</li>
        <li><span>右ドラッグ</span>平行移動</li>
        <li><span>クリック</span>筋肉の部位を選択</li>
      </ul>
    </section>

    <section class="panel-block panel-block--credit">
      <h2>クレジット</h2>
      <p>{{ manifest.source.attribution }}</p>
      <p class="muted">
        配布: Robotic Spine Universe の Body tab（BodyParts3D 4.0 の各パーツを簡略化・結合）。
        取得日・ハッシュ・仕様と制限は
        <a href="Documents/SPEC/lightweight-preview.md">Documents/SPEC/lightweight-preview.md</a>
        を参照。
      </p>
      <p v-if="bounds" class="muted">
        宣言 bounds: {{ bounds.min.map((v) => v.toFixed(1)).join(' / ') }} 〜
        {{ bounds.max.map((v) => v.toFixed(1)).join(' / ') }} mm
      </p>
    </section>
  </div>
</template>
