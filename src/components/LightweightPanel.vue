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
import { findDetailTargetPart, isDetailTargetPart, PREVIEW_DETAIL_TARGET } from '../lib/previewDetail'
import type { PreviewDisplayState } from '../lib/previewDisplayState'
import { VIEW_DIRECTION_LABELS, type ViewDirection } from '../lib/anatomicalDirections'
import { IS_LOW_RES_ONLY } from '../lib/runtimeMode'

const props = defineProps<{
  manifest: PreviewManifest
  catalog: AtlasCatalog | null
  status: PreviewStatus | null
  selection: PreviewSelection | null
  display: PreviewDisplayState
  /** まだ戻せる非表示操作の件数。0 なら「1つ戻す」を無効にする。 */
  undoCount: number
}>()

const emit = defineEmits<{
  (event: 'update:skin-visible', value: boolean): void
  (event: 'update:skin-opacity', value: number): void
  (event: 'select-part', label: number | null): void
  (event: 'add-focus', label: number): void
  (event: 'remove-focus', label: number): void
  (event: 'toggle-hidden', label: number): void
  (event: 'fit-part', label: number): void
  (event: 'fit-focus'): void
  (event: 'fit-all'): void
  (event: 'set-focus-only', value: boolean): void
  (event: 'restore-hidden'): void
  (event: 'undo-hidden'): void
  (event: 'reset-display'): void
  (event: 'set-detail', value: boolean): void
  (event: 'retry-detail'): void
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

const selectedLabel = computed(() => props.display.selectedLabel)

const selectedPart = computed<PreviewPart | null>(() => {
  const label = selectedLabel.value
  if (label === null) return null
  return parts.value[label] ?? null
})

const focusParts = computed(() =>
  props.display.focusLabels
    .map((label) => parts.value[label])
    .filter((part): part is PreviewPart => part !== undefined),
)

const hiddenParts = computed(() =>
  props.display.hiddenLabels
    .map((label) => parts.value[label])
    .filter((part): part is PreviewPart => part !== undefined),
)

const quickParts = computed(() =>
  PREVIEW_FOCUS_PART_IDS.map((id) => parts.value.find((part) => part.id === id)).filter(
    (part): part is PreviewPart => part !== undefined,
  ),
)

const detailTargetPart = computed(() => findDetailTargetPart(parts.value))
const selectedIsDetailTarget = computed(() => isDetailTargetPart(selectedPart.value))
const detail = computed(() => props.status?.detail ?? null)

const hiddenSet = computed(() => new Set(props.display.hiddenLabels))
const focusSet = computed(() => new Set(props.display.focusLabels))

const detailHidden = computed(
  () =>
    detailTargetPart.value !== null &&
    hiddenSet.value.has(detailTargetPart.value.label) &&
    props.display.detailRequested,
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

const detailStateLabel = computed(() => {
  switch (detail.value?.state) {
    case 'loading':
      return '詳細モデルを取得中'
    case 'ready':
      return '詳細モデルを表示中'
    case 'error':
      return '詳細モデルを取得できませんでした'
    case 'deferred':
      return '詳細表示を待機中'
    default:
      return '低詳細モデルを表示中'
  }
})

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

function onFocusOnlyToggle(event: Event): void {
  emit('set-focus-only', (event.target as HTMLInputElement).checked)
}

function onSideChange(event: Event): void {
  sideFilter.value = (event.target as HTMLSelectElement).value as 'all' | 'L' | 'R' | 'M'
}

function onDetailToggle(event: Event): void {
  emit('set-detail', (event.target as HTMLInputElement).checked)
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
        <li
          v-for="layer in (['muscles', 'skin'] as PreviewLayerId[])"
          :key="layer"
          class="system-row"
        >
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
    </section>

    <section class="panel-block">
      <h2>表示設定</h2>
      <label class="check-row">
        <input type="checkbox" :checked="display.skinVisible" @change="onSkinToggle" />
        <span>皮膚ガイドを表示</span>
      </label>
      <label class="opacity-row">
        <span>皮膚の不透明度</span>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          :value="Math.round(display.skinOpacity * 100)"
          :disabled="!display.skinVisible"
          @input="onSkinOpacity"
        />
        <span class="opacity-value">{{ Math.round(display.skinOpacity * 100) }}%</span>
      </label>
      <label class="check-row">
        <input
          type="checkbox"
          :checked="display.focusOnly && display.focusLabels.length > 0"
          :disabled="display.focusLabels.length === 0"
          @change="onFocusOnlyToggle"
        />
        <span>注目のみ表示（注目 {{ focusParts.length }} 部位）</span>
      </label>
      <p v-if="display.focusLabels.length === 0" class="note">
        注目のみ表示は、部位リストの「注目」で1件以上追加すると使えます。
      </p>
      <div class="button-row">
        <button
          type="button"
          class="chip-button"
          :disabled="focusParts.length === 0"
          @click="emit('fit-focus')"
        >
          注目へ寄る
        </button>
        <button type="button" class="chip-button" @click="emit('set-focus-only', false)">
          全体表示
        </button>
        <button
          type="button"
          class="chip-button"
          :disabled="undoCount === 0"
          @click="emit('undo-hidden')"
        >
          1つ戻す
        </button>
        <button
          type="button"
          class="chip-button"
          :disabled="hiddenParts.length === 0"
          @click="emit('restore-hidden')"
        >
          非表示をすべて戻す
        </button>
        <button type="button" class="chip-button" @click="emit('reset-display')">
          表示設定を初期化
        </button>
      </div>
      <p class="note">「表示設定を初期化」はこのモードの非表示設定も解除します。</p>
      <p class="note">皮膚は選択対象外です。筋肉だけをクリックで選べます。</p>
      <p v-if="bounds" class="note">
        配布 bounds: 幅 {{ (bounds.max[0] - bounds.min[0]).toFixed(0) }} mm / 高さ
        {{ (bounds.max[1] - bounds.min[1]).toFixed(0) }} mm
      </p>
    </section>

    <section class="panel-block">
      <h2>注目中の部位（{{ focusParts.length }}）</h2>
      <p v-if="focusParts.length === 0" class="muted">
        注目は空です。筋肉リストの「注目」で複数の筋肉を追加できます。
      </p>
      <ul v-else class="concept-list">
        <li v-for="part in focusParts" :key="part.id" class="concept-row">
          <button type="button" class="link-button" @click="emit('select-part', part.label)">
            {{ displayName(part) }}
          </button>
          <span class="concept-en">
            {{ part.name }}<template v-if="hiddenSet.has(part.label)">（非表示）</template>
          </span>
          <div class="concept-actions">
            <button type="button" class="chip-button" @click="emit('fit-part', part.label)">
              この部位へ寄る
            </button>
            <button type="button" class="chip-button" @click="emit('toggle-hidden', part.label)">
              {{ hiddenSet.has(part.label) ? '非表示を戻す' : '非表示にする' }}
            </button>
            <button type="button" class="chip-button" @click="emit('remove-focus', part.label)">
              注目解除
            </button>
          </div>
        </li>
      </ul>
      <p class="note">
        小胸筋と斜角筋を注目に追加し、手前の筋肉を非表示にすると深層の位置関係を確認できます。
      </p>
      <div class="button-grid">
        <button
          v-for="part in quickParts"
          :key="part.id"
          type="button"
          class="chip-button"
          :aria-pressed="focusSet.has(part.label)"
          @click="focusSet.has(part.label) ? emit('remove-focus', part.label) : emit('add-focus', part.label)"
        >
          {{ displayName(part) }}
        </button>
      </div>
    </section>

    <section class="panel-block">
      <h2>非表示の部位（{{ hiddenParts.length }}）</h2>
      <p v-if="hiddenParts.length === 0" class="muted">非表示の部位はありません。</p>
      <ul v-else class="concept-list">
        <li v-for="part in hiddenParts" :key="part.id" class="concept-row concept-row--hidden">
          <span class="concept-name">{{ displayName(part) }}</span>
          <span class="concept-en">{{ part.name }}</span>
          <div class="concept-actions">
            <span class="badge">{{ sideLabel(part.side) }}</span>
            <span class="badge badge--id">{{ part.id }}</span>
            <button type="button" class="chip-button" @click="emit('toggle-hidden', part.label)">
              復帰
            </button>
            <button type="button" class="chip-button" @click="emit('remove-focus', part.label)">
              注目解除
            </button>
          </div>
        </li>
      </ul>
      <p v-if="hiddenParts.length > 0" class="note">
        復帰しても「注目のみ表示」で隠れている場合は見えません。「全体表示」で解除してください。
      </p>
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
            :aria-pressed="focusSet.has(selectedPart.label)"
            @click="
              focusSet.has(selectedPart.label)
                ? emit('remove-focus', selectedPart.label)
                : emit('add-focus', selectedPart.label)
            "
          >
            {{ focusSet.has(selectedPart.label) ? '注目を解除' : '注目に追加' }}
          </button>
          <button
            type="button"
            class="chip-button"
            @click="emit('toggle-hidden', selectedPart.label)"
          >
            {{ hiddenSet.has(selectedPart.label) ? '非表示を戻す' : '非表示にする' }}
          </button>
          <button type="button" class="chip-button" @click="emit('select-part', null)">
            選択解除
          </button>
        </div>
        <p v-if="hiddenSet.has(selectedPart.label)" class="note note--warning">
          この部位は非表示です。「非表示を戻す」で表示されます。
        </p>
        <p v-if="!selectedIsDetailTarget" class="note">
          詳細モデルは左小胸筋のみ対応しています。この部位は低詳細のまま表示します。
        </p>
      </template>
      <p v-else class="muted">
        筋肉メッシュをクリックするか、下のリストから選びます。ドラッグでは選択されません。
      </p>
    </section>

    <section v-if="detailTargetPart && !IS_LOW_RES_ONLY" class="panel-block">
      <h2>左小胸筋の詳細モデル</h2>
      <label class="check-row">
        <input
          type="checkbox"
          :checked="display.detailRequested"
          @change="onDetailToggle"
        />
        <span>詳細表示（既存OBJ {{ detailTargetPart.fma }} / {{ PREVIEW_DETAIL_TARGET.elementId }}）</span>
      </label>
      <p class="note">{{ detailStateLabel }}</p>
      <p v-if="detail?.state === 'ready'" class="note">
        詳細三角形 {{ detail.triangles.toLocaleString() }}
        <template v-if="detail.boundsDiffMm !== null">
          / 低詳細との外形差 {{ detail.boundsDiffMm.toFixed(1) }} mm
        </template>
      </p>
      <p v-if="detail?.message" class="note note--warning">{{ detail.message }}</p>
      <p v-if="detailHidden" class="note note--warning">
        左小胸筋は非表示です。復帰させると詳細表示が戻ります。
      </p>
      <button
        v-if="detail?.state === 'error'"
        type="button"
        class="chip-button"
        @click="emit('retry-detail')"
      >
        詳細を再試行
      </button>
      <p class="note">
        詳細表示の操作は左小胸筋を注目へ追加しますが、非表示は解除しません。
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
        行の「注目」「非表示」で集合操作できます。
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
          :class="{
            'concept-row--focus': part.label === selectedLabel,
            'concept-row--hidden': hiddenSet.has(part.label),
          }"
        >
          <button type="button" class="link-button" @click="emit('select-part', part.label)">
            {{ displayName(part) }}
          </button>
          <span class="concept-en">{{ part.name }}</span>
          <div class="concept-actions">
            <span class="badge badge--id">{{ part.fma ?? part.id }}</span>
            <span v-if="focusSet.has(part.label)" class="badge">注目</span>
            <span v-if="hiddenSet.has(part.label)" class="badge">非表示</span>
            <button
              type="button"
              class="chip-button"
              :aria-pressed="focusSet.has(part.label)"
              @click="
                focusSet.has(part.label)
                  ? emit('remove-focus', part.label)
                  : emit('add-focus', part.label)
              "
            >
              注目
            </button>
            <button type="button" class="chip-button" @click="emit('toggle-hidden', part.label)">
              {{ hiddenSet.has(part.label) ? '復帰' : '非表示' }}
            </button>
          </div>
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
        <li><span>Shift＋クリック</span>筋肉を隠す</li>
      </ul>
      <p class="note">
        Shift＋クリックは隠すだけで、元に戻すときはこのパネルの「1つ戻す」または「復帰」を使います。
        タップ操作では選択後に「非表示にする」ボタンを使ってください。
      </p>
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
    </section>
  </div>
</template>
