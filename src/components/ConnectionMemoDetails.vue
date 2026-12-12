<script setup lang="ts">
import { computed } from 'vue'
import type { AtlasCatalog } from '../lib/anatomyModels'
import {
  resolveMemoRelationship,
  type ConnectionMemo,
  type MemoGroup,
  type MemoRelation,
} from '../lib/connectionMemos'
import { connectionConceptName } from '../data/connectionMemoDefaults'
import { IS_LOW_RES_ONLY } from '../lib/runtimeMode'

const props = defineProps<{
  memo: ConnectionMemo
  catalog: AtlasCatalog
  warnings: string[]
}>()

const emit = defineEmits<{
  (event: 'edit'): void
  (event: 'delete'): void
  (event: 'focus-concept', conceptId: string): void
}>()

const relationship = computed(() => resolveMemoRelationship(props.memo))
const kindLabel = computed(() => {
  switch (relationship.value.kind) {
    case 'sequence':
      return '順路（sequence）'
    case 'pattern':
      return '関係グループ（pattern）'
    default:
      return '自由メモ（free）'
  }
})

const relationKindLabels: Record<string, string> = {
  association: '関連',
  hypothesis: '仮説',
  contrast: '対比',
}

const stateLabel = (conceptId: string): string => {
  const tight = props.memo.tightConceptIds.includes(conceptId)
  const weak = props.memo.weakConceptIds.includes(conceptId)
  if (tight && weak) return '硬い＋弱い'
  if (tight) return '硬い'
  if (weak) return '弱い'
  return '関連'
}

function conceptName(conceptId: string): string {
  return connectionConceptName(conceptId, props.catalog.concepts[conceptId])
}

function groupName(groupId: string): string {
  return props.memo.relationship?.groups.find((group) => group.id === groupId)?.label ?? groupId
}

function relationSummary(relation: MemoRelation): string {
  const direction = relation.directed ? '→' : '—'
  return `${groupName(relation.fromGroupId)} ${direction} ${groupName(relation.toGroupId)}`
}

function groupConcepts(group: MemoGroup): string[] {
  return group.conceptIds
}
</script>

<template>
  <div class="memo-details">
    <header class="memo-details-header">
      <div>
        <p class="memo-eyebrow">{{ kindLabel }}</p>
        <h2>{{ memo.title }}</h2>
      </div>
      <div v-if="!IS_LOW_RES_ONLY" class="button-row">
        <button type="button" class="action-button" @click="emit('edit')">編集</button>
        <button type="button" class="chip-button" @click="emit('delete')">削除</button>
      </div>
    </header>

    <section v-if="memo.pathwayTitle || memo.pathwayExplanation" class="memo-block">
      <h3>概念名・解説</h3>
      <p v-if="memo.pathwayTitle" class="memo-strong">{{ memo.pathwayTitle }}</p>
      <p v-if="memo.pathwayExplanation" class="memo-text">{{ memo.pathwayExplanation }}</p>
    </section>

    <section class="memo-block">
      <h3>状態のまとめ</h3>
      <p v-if="memo.tightConceptIds.length === 0 && memo.weakConceptIds.length === 0" class="note">
        硬い／弱いの確定IDはまだありません。未確定の説明は下のgroup・本文に保持されています。
      </p>
      <ul class="memo-concept-list">
        <li v-for="conceptId in memo.relatedConceptIds" :key="conceptId">
          <button type="button" class="link-button" @click="emit('focus-concept', conceptId)">
            {{ conceptName(conceptId) }}
          </button>
          <span class="badge" :class="{
            'badge--tight': memo.tightConceptIds.includes(conceptId),
            'badge--weak': memo.weakConceptIds.includes(conceptId),
          }">{{ stateLabel(conceptId) }}</span>
        </li>
      </ul>
    </section>

    <section v-if="memo.flow.length > 0" class="memo-block">
      <h3>順路</h3>
      <ol class="memo-flow">
        <li v-for="(stage, index) in memo.flow" :key="stage.id">
          <span class="memo-flow-index">{{ index + 1 }}</span>
          <div>
            <p class="memo-strong">{{ stage.label }}</p>
            <p v-if="stage.conceptIds.length === 0" class="note">未割当</p>
            <ul v-else class="memo-concept-list">
              <li v-for="conceptId in stage.conceptIds" :key="conceptId">
                <button type="button" class="link-button" @click="emit('focus-concept', conceptId)">
                  {{ conceptName(conceptId) }}
                </button>
              </li>
            </ul>
            <p v-if="stage.note" class="memo-note">{{ stage.note }}</p>
          </div>
        </li>
      </ol>
    </section>

    <section v-if="relationship.groups.length > 0" class="memo-block">
      <h3>グループ</h3>
      <ul class="memo-groups">
        <li v-for="group in relationship.groups" :key="group.id">
          <p class="memo-strong">{{ group.label }}</p>
          <p v-if="groupConcepts(group).length === 0" class="note">対応する筋は未割当です。</p>
          <ul v-else class="memo-concept-list">
            <li v-for="conceptId in groupConcepts(group)" :key="conceptId">
              <button type="button" class="link-button" @click="emit('focus-concept', conceptId)">
                {{ conceptName(conceptId) }}
              </button>
            </li>
          </ul>
          <p v-if="group.note" class="memo-note">{{ group.note }}</p>
        </li>
      </ul>
    </section>

    <section v-if="relationship.relations.length > 0" class="memo-block">
      <h3>関係</h3>
      <ul class="memo-relations">
        <li v-for="relation in relationship.relations" :key="relation.id">
          <p class="memo-strong">
            {{ relationSummary(relation) }}
            <span class="badge">{{ relationKindLabels[relation.kind] ?? relation.kind }}</span>
          </p>
          <p v-if="relation.note" class="memo-note">{{ relation.note }}</p>
        </li>
      </ul>
    </section>

    <section v-if="memo.painPoints.length > 0" class="memo-block">
      <h3>痛み</h3>
      <ul class="memo-pains">
        <li v-for="(pain, index) in memo.painPoints" :key="pain.id">
          <p class="memo-strong">{{ index + 1 }}. {{ pain.regionLabel }}</p>
          <p class="memo-text">{{ pain.symptom }}</p>
          <template v-if="!IS_LOW_RES_ONLY">
            <p v-if="!pain.anchor" class="note">位置未設定（星は表示しません）</p>
            <p v-else class="note">位置設定済み: {{ pain.anchor.elementId }}</p>
          </template>
        </li>
      </ul>
    </section>

    <section v-if="memo.overallNote" class="memo-block">
      <h3>全体メモ</h3>
      <p class="memo-text memo-text--pre">{{ memo.overallNote }}</p>
    </section>

    <section v-if="memo.provenance" class="memo-block">
      <h3>出典</h3>
      <p class="memo-text">{{ memo.provenance }}</p>
    </section>

    <section v-if="!IS_LOW_RES_ONLY && warnings.length > 0" class="memo-block">
      <h3>表示上の注意</h3>
      <ul class="memo-warnings">
        <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
      </ul>
    </section>
  </div>
</template>
