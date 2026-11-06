<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AtlasCatalog, ConceptRecord } from '../lib/anatomyModels'
import {
  RELATION_KINDS,
  cloneMemo,
  resolveMemoRelationship,
  type ConnectionMemo,
  type MemoRelationKind,
  type MemoRelationshipKind,
  type PainAnchor,
  type Vec3Tuple,
} from '../lib/connectionMemos'
import {
  addFlowStage,
  addGroup,
  addPainPoint,
  addRelatedConcept,
  assignConceptToFlow,
  assignConceptToGroup,
  conceptStateOf,
  createLocalId,
  moveFlowStage,
  removeConceptFromFlow,
  removeConceptFromGroup,
  removeFlowStage,
  removeGroup,
  removePainPoint,
  removeRelatedConcept,
  setConceptState,
  setMemoCamera,
  setPainAnchor,
  type ConceptState,
} from '../lib/connectionMemoState'
import { connectionConceptName } from '../data/connectionMemoDefaults'
import { SIDE_LABELS } from '../lib/anatomyModels'

const props = defineProps<{
  memo: ConnectionMemo
  catalog: AtlasCatalog
}>()

const emit = defineEmits<{
  (event: 'save', memo: ConnectionMemo): void
  (event: 'cancel'): void
  (event: 'dirty-change', dirty: boolean): void
  (event: 'draft-change', memo: ConnectionMemo): void
  (event: 'pick-pain', painId: string): void
  (event: 'capture-camera'): void
  (event: 'focus-concept', conceptId: string): void
}>()

const draft = ref<ConnectionMemo>(cloneMemo(props.memo))
const baseline = JSON.stringify(props.memo)
const dirty = computed(() => JSON.stringify(draft.value) !== baseline)
watch(dirty, (value) => emit('dirty-change', value), { immediate: true })
watch(
  draft,
  () => emit('draft-change', cloneMemo(draft.value)),
  { deep: true, immediate: true },
)

const query = ref('')
const relationKindLabels: Record<MemoRelationKind, string> = {
  association: '対比・関連',
  hypothesis: '仮説',
  contrast: '対比',
}

const kindOptions = [
  { value: 'sequence', label: '順路（sequence）' },
  { value: 'pattern', label: '関係グループ（pattern）' },
  { value: 'free', label: '自由メモ（free）' },
] as const

const relationship = computed(() => resolveMemoRelationship(draft.value))

const searchResults = computed<ConceptRecord[]>(() => {
  const needle = query.value.trim().toLowerCase()
  if (!needle) return []
  const results: ConceptRecord[] = []
  for (const concept of Object.values(props.catalog.concepts)) {
    if (!concept.systemIds.includes('muscle')) continue
    const haystack = [
      concept.id,
      concept.englishName,
      concept.japaneseName ?? '',
      ...concept.aliases,
    ]
    if (!haystack.some((value) => value.toLowerCase().includes(needle))) continue
    results.push(concept)
    if (results.length >= 20) break
  }
  return results
})

const relatedConcepts = computed<ConceptRecord[]>(() =>
  draft.value.relatedConceptIds
    .map((id) => props.catalog.concepts[id])
    .filter((concept): concept is ConceptRecord => Boolean(concept)),
)

const stateOptions: { value: ConceptState; label: string }[] = [
  { value: 'none', label: '関連のみ' },
  { value: 'tight', label: '硬い' },
  { value: 'weak', label: '弱い' },
  { value: 'both', label: '硬い＋弱い' },
]

function conceptName(conceptId: string): string {
  return connectionConceptName(conceptId, props.catalog.concepts[conceptId])
}

function conceptLabel(concept: ConceptRecord): string {
  return `${connectionConceptName(concept.id, concept)}（${SIDE_LABELS[concept.side]} / ${concept.id}）`
}

function setKind(kind: string): void {
  const relationshipValue = resolveMemoRelationship(draft.value)
  draft.value = {
    ...cloneMemo(draft.value),
    relationship: {
      ...relationshipValue,
      kind: kind as MemoRelationshipKind,
    },
  }
}

function addConcept(concept: ConceptRecord): void {
  draft.value = addRelatedConcept(draft.value, concept.id)
  query.value = ''
}

function changeState(conceptId: string, value: string): void {
  draft.value = setConceptState(draft.value, conceptId, value as ConceptState)
}

function removeConcept(conceptId: string): void {
  const references = draft.value.flow.some((stage) => stage.conceptIds.includes(conceptId))
    || resolveMemoRelationship(draft.value).groups.some((group) => group.conceptIds.includes(conceptId))
    || draft.value.tightConceptIds.includes(conceptId)
    || draft.value.weakConceptIds.includes(conceptId)
  const message = references
    ? `${conceptName(conceptId)} を関連から外します。flow・group・硬い/弱いの参照も外れます。よろしいですか？`
    : `${conceptName(conceptId)} を関連から外します。よろしいですか？`
  if (typeof window !== 'undefined' && !window.confirm(message)) return
  const removedElements = new Set(props.catalog.concepts[conceptId]?.elementIds ?? [])
  draft.value = removeRelatedConcept(draft.value, conceptId, { removedElementIds: removedElements })
}

function addStage(): void {
  const id = createLocalId('stage', draft.value.flow.map((stage) => stage.id))
  draft.value = addFlowStage(draft.value, { id, label: '新しい段階' })
}

function removeStage(flowId: string): void {
  draft.value = removeFlowStage(draft.value, flowId)
}

function moveStage(flowId: string, delta: -1 | 1): void {
  draft.value = moveFlowStage(draft.value, flowId, delta)
}

function addConceptToStage(flowId: string, conceptId: string): void {
  if (!conceptId) return
  draft.value = assignConceptToFlow(draft.value, flowId, conceptId)
}

function removeStageConcept(flowId: string, conceptId: string): void {
  draft.value = removeConceptFromFlow(draft.value, flowId, conceptId)
}

function addGroupCard(): void {
  const groups = resolveMemoRelationship(draft.value).groups.map((group) => group.id)
  const id = createLocalId('group', groups)
  draft.value = addGroup(draft.value, { id, label: '新しいグループ' })
}

function removeGroupCard(groupId: string): void {
  if (typeof window !== 'undefined' && !window.confirm('グループを削除します。接続している関係も削除されます。')) return
  draft.value = removeGroup(draft.value, groupId)
}

function addConceptToGroupCard(groupId: string, conceptId: string): void {
  if (!conceptId) return
  draft.value = assignConceptToGroup(draft.value, groupId, conceptId)
}

function removeGroupConcept(groupId: string, conceptId: string): void {
  draft.value = removeConceptFromGroup(draft.value, groupId, conceptId)
}

function addRelation(): void {
  const relationshipValue = resolveMemoRelationship(draft.value)
  if (relationshipValue.groups.length < 1) return
  const first = relationshipValue.groups[0]
  const second = relationshipValue.groups[1] ?? first
  const id = createLocalId('relation', relationshipValue.relations.map((relation) => relation.id))
  relationshipValue.relations = [
    ...relationshipValue.relations,
    {
      id,
      fromGroupId: first.id,
      toGroupId: second.id,
      kind: 'association',
      directed: false,
      note: '',
    },
  ]
  draft.value = { ...cloneMemo(draft.value), relationship: relationshipValue }
}

function removeRelation(relationId: string): void {
  const relationshipValue = resolveMemoRelationship(draft.value)
  relationshipValue.relations = relationshipValue.relations.filter(
    (relation) => relation.id !== relationId,
  )
  draft.value = { ...cloneMemo(draft.value), relationship: relationshipValue }
}

function groupLabel(groupId: string): string {
  return relationship.value.groups.find((group) => group.id === groupId)?.label ?? groupId
}

function addPain(): void {
  const id = createLocalId('pain', draft.value.painPoints.map((pain) => pain.id))
  draft.value = addPainPoint(draft.value, {
    id,
    symptom: '',
    regionLabel: '新しい痛み',
  })
}

function deletePain(painId: string): void {
  draft.value = removePainPoint(draft.value, painId)
}

function clearAnchor(painId: string): void {
  draft.value = setPainAnchor(draft.value, painId, null)
}

function requestCamera(): void {
  emit('capture-camera')
}

function save(): void {
  emit('save', cloneMemo(draft.value))
}

function applyCamera(pose: { position: Vec3Tuple; target: Vec3Tuple }): void {
  draft.value = setMemoCamera(draft.value, pose)
}

function applyAnchor(painId: string, anchor: PainAnchor): void {
  draft.value = setPainAnchor(draft.value, painId, anchor)
}

defineExpose({ applyCamera, applyAnchor })
</script>

<template>
  <div class="memo-editor">
    <header class="memo-details-header">
      <h2>メモを編集</h2>
      <div class="button-row">
        <button type="button" class="action-button" @click="save">保存</button>
        <button type="button" class="chip-button" @click="emit('cancel')">取消</button>
      </div>
    </header>

    <section class="memo-block">
      <h3>基本情報</h3>
      <label class="field">
        <span>タイトル</span>
        <input v-model="draft.title" type="text" />
      </label>
      <label class="field">
        <span>種類</span>
        <select :value="relationship.kind" @change="setKind(($event.target as HTMLSelectElement).value)">
          <option v-for="option in kindOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <label class="field">
        <span>概念名</span>
        <input v-model="draft.pathwayTitle" type="text" />
      </label>
      <label class="field">
        <span>概念の解説</span>
        <textarea v-model="draft.pathwayExplanation" rows="3"></textarea>
      </label>
      <label class="field">
        <span>全体メモ</span>
        <textarea v-model="draft.overallNote" rows="4"></textarea>
      </label>
      <label class="field">
        <span>出典</span>
        <textarea v-model="draft.provenance" rows="2"></textarea>
      </label>
    </section>

    <section class="memo-block">
      <h3>関連筋</h3>
      <label class="field">
        <span>筋を検索（日本語・英語・ID・FMA）</span>
        <input v-model="query" type="search" placeholder="例：前鋸筋 / serratus / FMA13399" />
      </label>
      <ul v-if="searchResults.length > 0" class="memo-search-results">
        <li v-for="concept in searchResults" :key="concept.id">
          <span>{{ conceptLabel(concept) }}</span>
          <button
            type="button"
            class="chip-button"
            :disabled="draft.relatedConceptIds.includes(concept.id)"
            @click="addConcept(concept)"
          >
            {{ draft.relatedConceptIds.includes(concept.id) ? '追加済み' : '追加' }}
          </button>
        </li>
      </ul>
      <p v-else-if="query" class="note">一致する筋肉がありません。</p>

      <ul class="memo-edit-concepts">
        <li v-for="concept in relatedConcepts" :key="concept.id">
          <div class="memo-edit-concept-head">
            <button type="button" class="link-button" @click="emit('focus-concept', concept.id)">
              {{ conceptLabel(concept) }}
            </button>
            <button type="button" class="chip-button" @click="removeConcept(concept.id)">外す</button>
          </div>
          <label class="field field--inline">
            <span>状態</span>
            <select
              :value="conceptStateOf(draft, concept.id)"
              @change="changeState(concept.id, ($event.target as HTMLSelectElement).value)"
            >
              <option v-for="option in stateOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
        </li>
      </ul>
    </section>

    <section class="memo-block">
      <h3>順路（flow）</h3>
      <ol class="memo-edit-flow">
        <li v-for="(stage, index) in draft.flow" :key="stage.id">
          <label class="field">
            <span>段階 {{ index + 1 }} の名前</span>
            <input v-model="stage.label" type="text" />
          </label>
          <label class="field">
            <span>note</span>
            <textarea v-model="stage.note" rows="3"></textarea>
          </label>
          <ul class="memo-chip-list">
            <li v-for="conceptId in stage.conceptIds" :key="conceptId">
              <span class="badge">{{ conceptName(conceptId) }}</span>
              <button type="button" class="chip-button" @click="removeStageConcept(stage.id, conceptId)">
                外す
              </button>
            </li>
          </ul>
          <label class="field field--inline">
            <span>筋を割当</span>
            <select value="" @change="addConceptToStage(stage.id, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
              <option value="">選択…</option>
              <option v-for="concept in relatedConcepts" :key="concept.id" :value="concept.id">
                {{ conceptName(concept.id) }}
              </option>
            </select>
          </label>
          <div class="button-row">
            <button type="button" class="chip-button" :disabled="index === 0" @click="moveStage(stage.id, -1)">上へ</button>
            <button type="button" class="chip-button" :disabled="index === draft.flow.length - 1" @click="moveStage(stage.id, 1)">下へ</button>
            <button type="button" class="chip-button" @click="removeStage(stage.id)">段階を削除</button>
          </div>
        </li>
      </ol>
      <button type="button" class="chip-button" @click="addStage">段階を追加</button>
    </section>

    <section class="memo-block">
      <h3>関係グループ</h3>
      <ul class="memo-edit-groups">
        <li v-for="group in relationship.groups" :key="group.id">
          <label class="field">
            <span>グループ名</span>
            <input v-model="group.label" type="text" />
          </label>
          <label class="field">
            <span>note</span>
            <textarea v-model="group.note" rows="3"></textarea>
          </label>
          <ul class="memo-chip-list">
            <li v-for="conceptId in group.conceptIds" :key="conceptId">
              <span class="badge">{{ conceptName(conceptId) }}</span>
              <button type="button" class="chip-button" @click="removeGroupConcept(group.id, conceptId)">外す</button>
            </li>
          </ul>
          <label class="field field--inline">
            <span>筋を割当</span>
            <select value="" @change="addConceptToGroupCard(group.id, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
              <option value="">選択…</option>
              <option v-for="concept in relatedConcepts" :key="concept.id" :value="concept.id">
                {{ conceptName(concept.id) }}
              </option>
            </select>
          </label>
          <button type="button" class="chip-button" @click="removeGroupCard(group.id)">グループを削除</button>
        </li>
      </ul>
      <button type="button" class="chip-button" @click="addGroupCard">グループを追加</button>
    </section>

    <section class="memo-block">
      <h3>関係</h3>
      <ul class="memo-edit-relations">
        <li v-for="relation in relationship.relations" :key="relation.id">
          <div class="memo-relation-grid">
            <label class="field">
              <span>始点</span>
              <select v-model="relation.fromGroupId">
                <option v-for="group in relationship.groups" :key="group.id" :value="group.id">{{ groupLabel(group.id) }}</option>
              </select>
            </label>
            <label class="field">
              <span>終点</span>
              <select v-model="relation.toGroupId">
                <option v-for="group in relationship.groups" :key="group.id" :value="group.id">{{ groupLabel(group.id) }}</option>
              </select>
            </label>
            <label class="field">
              <span>種類</span>
              <select v-model="relation.kind">
                <option v-for="kind in RELATION_KINDS" :key="kind" :value="kind">{{ relationKindLabels[kind] }}</option>
              </select>
            </label>
          </div>
          <label class="field field--inline">
            <span>方向</span>
            <input v-model="relation.directed" type="checkbox" /> 矢印で方向を示す
          </label>
          <label class="field">
            <span>note</span>
            <textarea v-model="relation.note" rows="2"></textarea>
          </label>
          <button type="button" class="chip-button" @click="removeRelation(relation.id)">関係を削除</button>
        </li>
      </ul>
      <button type="button" class="chip-button" :disabled="relationship.groups.length === 0" @click="addRelation">
        関係を追加
      </button>
    </section>

    <section class="memo-block">
      <h3>痛み</h3>
      <ul class="memo-edit-pains">
        <li v-for="(pain, index) in draft.painPoints" :key="pain.id">
          <label class="field">
            <span>症状 {{ index + 1 }}</span>
            <textarea v-model="pain.symptom" rows="3"></textarea>
          </label>
          <label class="field">
            <span>部位</span>
            <input v-model="pain.regionLabel" type="text" />
          </label>
          <p class="note">
            {{ pain.anchor ? `位置: ${pain.anchor.elementId}` : '位置未設定（星は表示しません）' }}
          </p>
          <div class="button-row">
            <button type="button" class="action-button" @click="emit('pick-pain', pain.id)">
              痛み位置を指定
            </button>
            <button type="button" class="chip-button" :disabled="!pain.anchor" @click="clearAnchor(pain.id)">
              位置を解除
            </button>
            <button type="button" class="chip-button" @click="deletePain(pain.id)">削除</button>
          </div>
        </li>
      </ul>
      <button type="button" class="chip-button" @click="addPain">痛みを追加</button>
    </section>

    <section class="memo-block">
      <h3>視点</h3>
      <p class="note">
        現在: position {{ draft.camera.position.map((value) => Math.round(value)).join(', ') }} /
        target {{ draft.camera.target.map((value) => Math.round(value)).join(', ') }}
      </p>
      <button type="button" class="chip-button" @click="requestCamera">現在の視点を保存</button>
    </section>

    <footer class="memo-editor-footer">
      <button type="button" class="action-button" @click="save">保存</button>
      <button type="button" class="chip-button" @click="emit('cancel')">取消</button>
      <span v-if="dirty" class="badge badge--warning">未保存の変更</span>
    </footer>
  </div>
</template>
