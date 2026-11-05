<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  DEPTH_LABELS,
  SIDE_LABELS,
  SYSTEM_LABELS,
  type AtlasCatalog,
  type BodyRegionId,
  type ConceptRecord,
  type ConceptSide,
  type SystemId,
} from '../lib/anatomyModels'
import type { DisplayState } from '../lib/displayState'

const props = defineProps<{ catalog: AtlasCatalog; displayState: DisplayState }>()

const emit = defineEmits<{
  (event: 'toggle-hidden', conceptId: string): void
  (event: 'set-opacity', conceptId: string, opacity: number | null): void
  (event: 'toggle-focus', conceptId: string): void
}>()

const PAGE_SIZE = 40
const query = ref('')
const systemFilter = ref<'all' | SystemId>('all')
const regionFilter = ref<'all' | BodyRegionId>('all')
const sideFilter = ref<'all' | ConceptSide>('all')
const page = ref(0)

const regionLabels = computed(() =>
  Object.fromEntries(props.catalog.regions.map((region) => [region.id, region.labelJa])),
)

const sharedCounts = computed(() => {
  const counts = new Map<string, number>()
  const byElement = new Map<string, string[]>()
  for (const conceptId of props.catalog.conceptIndex) {
    for (const elementId of props.catalog.concepts[conceptId].elementIds) {
      if (!byElement.has(elementId)) byElement.set(elementId, [])
      byElement.get(elementId)?.push(conceptId)
    }
  }
  for (const conceptIds of byElement.values()) {
    if (conceptIds.length < 2) continue
    for (const conceptId of conceptIds) {
      counts.set(conceptId, Math.max(counts.get(conceptId) ?? 0, conceptIds.length - 1))
    }
  }
  return counts
})

const focusSet = computed(() => new Set(props.displayState.focusConceptIds))

const filtered = computed<ConceptRecord[]>(() => {
  const needle = query.value.trim().toLowerCase()
  const result: ConceptRecord[] = []
  for (const conceptId of props.catalog.conceptIndex) {
    const concept = props.catalog.concepts[conceptId]
    if (systemFilter.value !== 'all' && !concept.systemIds.includes(systemFilter.value)) continue
    if (regionFilter.value !== 'all' && !concept.regions.includes(regionFilter.value)) continue
    if (sideFilter.value !== 'all' && concept.side !== sideFilter.value) continue
    if (needle && !matches(concept, needle)) continue
    result.push(concept)
  }
  return result.sort((a, b) => displayName(a).localeCompare(displayName(b), 'ja'))
})

const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)))
const visibleRows = computed(() =>
  filtered.value.slice(page.value * PAGE_SIZE, page.value * PAGE_SIZE + PAGE_SIZE),
)

watch([query, systemFilter, regionFilter, sideFilter], () => {
  page.value = 0
})

watch(pageCount, (count) => {
  if (page.value >= count) page.value = Math.max(0, count - 1)
})

function matches(concept: ConceptRecord, needle: string): boolean {
  if (concept.id.toLowerCase().includes(needle)) return true
  if (concept.englishName.toLowerCase().includes(needle)) return true
  if (concept.japaneseName?.toLowerCase().includes(needle)) return true
  return concept.aliases.some((alias) => alias.toLowerCase().includes(needle))
}

function displayName(concept: ConceptRecord): string {
  return concept.japaneseName ?? concept.englishName
}

function overrideOf(conceptId: string) {
  return props.displayState.conceptOverrides[conceptId]
}

function isHidden(conceptId: string): boolean {
  return overrideOf(conceptId)?.hidden === true
}

function opacityOf(conceptId: string): string {
  const value = overrideOf(conceptId)?.opacity
  return typeof value === 'number' ? String(Math.round(value * 100)) : ''
}

function onOpacityChange(conceptId: string, event: Event): void {
  const raw = (event.target as HTMLSelectElement).value
  emit('set-opacity', conceptId, raw === '' ? null : Number(raw) / 100)
}

function clearFilters(): void {
  query.value = ''
  systemFilter.value = 'all'
  regionFilter.value = 'all'
  sideFilter.value = 'all'
}

const sideOptions: { value: 'all' | ConceptSide; label: string }[] = [
  { value: 'all', label: '左右すべて' },
  { value: 'left', label: '左' },
  { value: 'right', label: '右' },
  { value: 'midline', label: '正中' },
  { value: 'bilateral', label: '左右（対）' },
]

const systemOptions: { value: 'all' | SystemId; label: string }[] = [
  { value: 'all', label: '全系統' },
  { value: 'muscle', label: '筋肉' },
  { value: 'skeleton', label: '骨格' },
  { value: 'nerve', label: '神経' },
]
</script>

<template>
  <section class="panel-block structure-browser">
    <h2>部位リスト</h2>
    <div class="filter-grid">
      <label class="field">
        <span>検索（日本語・英語・ID）</span>
        <input v-model="query" type="search" placeholder="例: 大殿筋 / gluteus / FMA22329" />
      </label>
      <label class="field">
        <span>系統</span>
        <select v-model="systemFilter">
          <option v-for="option in systemOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <label class="field">
        <span>身体領域</span>
        <select v-model="regionFilter">
          <option value="all">全領域</option>
          <option v-for="region in catalog.regions" :key="region.id" :value="region.id">
            {{ region.labelJa }}
          </option>
        </select>
      </label>
      <label class="field">
        <span>左右</span>
        <select v-model="sideFilter">
          <option v-for="option in sideOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
    </div>

    <p class="browser-summary">
      {{ filtered.length }} 件中
      {{ filtered.length === 0 ? 0 : page * PAGE_SIZE + 1 }}–{{
        Math.min(filtered.length, (page + 1) * PAGE_SIZE)
      }}
      件を表示
      <button type="button" class="link-button" @click="clearFilters">絞り込みを解除</button>
    </p>

    <ul v-if="visibleRows.length > 0" class="concept-list">
      <li
        v-for="concept in visibleRows"
        :key="concept.id"
        class="concept-row"
        :class="{ 'concept-row--hidden': isHidden(concept.id), 'concept-row--focus': focusSet.has(concept.id) }"
      >
        <div class="concept-main">
          <p class="concept-name">{{ displayName(concept) }}</p>
          <p class="concept-en">{{ concept.englishName }}</p>
          <div class="badge-row">
            <span class="badge badge--system">{{ SYSTEM_LABELS[concept.systemIds[0]] }}</span>
            <span class="badge">{{ SIDE_LABELS[concept.side] }}</span>
            <span v-for="region in concept.regions" :key="region" class="badge">
              {{ regionLabels[region] }}
            </span>
            <span v-if="concept.systemIds.includes('muscle')" class="badge badge--depth">
              筋層: {{ DEPTH_LABELS[concept.depth] }}
            </span>
            <span class="badge badge--id">{{ concept.id }}</span>
            <span v-if="(sharedCounts.get(concept.id) ?? 0) > 0" class="badge badge--shared">
              他 {{ sharedCounts.get(concept.id) }} 概念と共有
            </span>
          </div>
        </div>
        <div class="concept-actions">
          <button
            type="button"
            class="chip-button"
            :aria-pressed="!isHidden(concept.id)"
            @click="emit('toggle-hidden', concept.id)"
          >
            {{ isHidden(concept.id) ? '非表示中' : '表示中' }}
          </button>
          <label class="inline-select">
            <span>不透明度</span>
            <select :value="opacityOf(concept.id)" @change="onOpacityChange(concept.id, $event)">
              <option value="">系統に従う</option>
              <option value="100">100%</option>
              <option value="60">60%</option>
              <option value="30">30%</option>
              <option value="15">15%</option>
            </select>
          </label>
          <button
            type="button"
            class="chip-button chip-button--focus"
            :aria-pressed="focusSet.has(concept.id)"
            @click="emit('toggle-focus', concept.id)"
          >
            {{ focusSet.has(concept.id) ? '注目中' : '注目' }}
          </button>
        </div>
      </li>
    </ul>
    <p v-else class="note">条件に一致する部位がありません。</p>

    <div v-if="pageCount > 1" class="pager">
      <button type="button" class="chip-button" :disabled="page === 0" @click="page -= 1">
        前へ
      </button>
      <span>{{ page + 1 }} / {{ pageCount }}</span>
      <button
        type="button"
        class="chip-button"
        :disabled="page >= pageCount - 1"
        @click="page += 1"
      >
        次へ
      </button>
    </div>
  </section>
</template>
