<script setup lang="ts">
import { computed } from 'vue'
import { resolveMemoRelationship, type ConnectionMemo } from '../lib/connectionMemos'
import type { BundledMemoFailure } from '../lib/connectionMemoStorage'
import { IS_LOW_RES_ONLY } from '../lib/runtimeMode'

const props = defineProps<{
  memos: ConnectionMemo[]
  selectedId: string | null
  loading: boolean
  failures: BundledMemoFailure[]
  cacheError: string
  storageWarning: string
}>()

const emit = defineEmits<{
  (event: 'select', id: string): void
  (event: 'new'): void
  (event: 'import-json'): void
  (event: 'export-selected'): void
  (event: 'export-all'): void
  (event: 'retry-file', path: string): void
  (event: 'reload-defaults'): void
  (event: 'discard-cache'): void
}>()

const kindLabels: Record<string, string> = {
  sequence: '順路',
  pattern: '関係グループ',
  free: '自由メモ',
}

const canExportSelected = computed(() => Boolean(props.selectedId))

function kindLabel(memo: ConnectionMemo): string {
  return kindLabels[resolveMemoRelationship(memo).kind] ?? memo.relationship?.kind ?? '順路'
}

function relatedCount(memo: ConnectionMemo): number {
  return memo.relatedConceptIds.length
}

function dateLabel(memo: ConnectionMemo): string {
  const date = new Date(memo.updatedAt)
  if (Number.isNaN(date.getTime())) return memo.updatedAt
  return date.toLocaleDateString('ja-JP')
}
</script>

<template>
  <div class="memo-list">
    <template v-if="!IS_LOW_RES_ONLY">
      <div class="memo-list-actions">
        <button type="button" class="action-button" @click="emit('new')">新規メモ</button>
        <button type="button" class="chip-button" @click="emit('import-json')">JSONを開く</button>
      </div>
      <div class="button-row">
        <button
          type="button"
          class="chip-button"
          :disabled="!canExportSelected"
          @click="emit('export-selected')"
        >
          選択中を保存
        </button>
        <button
          type="button"
          class="chip-button"
          :disabled="memos.length === 0"
          @click="emit('export-all')"
        >
          全件を保存
        </button>
      </div>
    </template>

    <p v-if="cacheError" class="note note--warning" role="alert">
      {{ cacheError }} 同梱メモを表示しています。復元データを破棄するまで自動保存は行いません。
    </p>
    <button v-if="cacheError" type="button" class="chip-button" @click="emit('discard-cache')">
      復元データを破棄して保存する
    </button>
    <p v-if="storageWarning" class="note note--warning">{{ storageWarning }}</p>

    <p v-if="loading" class="note" role="status">同梱メモを読み込み中…</p>

    <div v-if="failures.length > 0" class="memo-failures">
      <p class="note note--warning">読み込めなかった同梱メモ:</p>
      <ul>
        <li v-for="failure in failures" :key="failure.path">
          <span>{{ failure.path }}</span>
          <button type="button" class="chip-button" @click="emit('retry-file', failure.path)">
            再試行
          </button>
          <span class="memo-failure-message">{{ failure.message }}</span>
        </li>
      </ul>
    </div>

    <p v-if="memos.length === 0 && !loading" class="note">
      メモがありません。「新規メモ」または「JSONを開く」から作成できます。
    </p>

    <ul class="memo-items">
      <li v-for="memo in memos" :key="memo.id">
        <button
          type="button"
          class="memo-item"
          :class="{ 'memo-item--selected': memo.id === selectedId }"
          :aria-pressed="memo.id === selectedId"
          @click="emit('select', memo.id)"
        >
          <span class="memo-item-title">{{ memo.title }}</span>
          <span class="memo-item-meta">
            <span class="badge">{{ kindLabel(memo) }}</span>
            <span>{{ relatedCount(memo) }} 部位</span>
            <span>{{ memo.painPoints.length }} 痛み</span>
            <span>{{ dateLabel(memo) }}</span>
          </span>
        </button>
      </li>
    </ul>

    <template v-if="!IS_LOW_RES_ONLY">
      <button type="button" class="chip-button" @click="emit('reload-defaults')">
        初期メモを読み直す
      </button>
      <p class="note">
        ダウンロードは元のファイルを自動で上書きしません。保存したJSONは「JSONを開く」で取り込めます。
      </p>
    </template>
  </div>
</template>
