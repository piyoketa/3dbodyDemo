<script setup lang="ts">
import {
  STRUCTURE_DESCRIPTION_MISSING,
  type SelectedStructure,
} from '../lib/connectionStructureDetails'

defineProps<{
  items: SelectedStructure[]
}>()

const emit = defineEmits<{
  (event: 'clear'): void
}>()
</script>

<template>
  <section class="selected-structure" aria-label="選択中の部位">
    <header class="selected-structure-header">
      <h2>選択中の部位</h2>
      <button v-if="items.length > 0" type="button" class="chip-button" @click="emit('clear')">
        選択解除
      </button>
    </header>

    <p v-if="items.length === 0" class="note">
      3Dの部位を選ぶと、ここに解説を表示します。
    </p>

    <article v-for="item in items" :key="item.conceptId" class="selected-structure-item">
      <header>
        <h3>{{ item.name }}</h3>
        <p class="selected-structure-meta">
          <span>{{ item.englishName }}</span>
          <span class="badge">{{ item.sideLabel }}</span>
          <span class="badge">{{ item.tissueLabel }}</span>
          <span
            class="badge"
            :class="{
              'badge--tight': item.state === 'tight' || item.state === 'both',
              'badge--weak': item.state === 'weak' || item.state === 'both',
            }"
          >{{ item.stateLabel }}</span>
        </p>
      </header>

      <section class="selected-structure-block">
        <h4>基本解説</h4>
        <template v-if="item.description">
          <p class="memo-text">{{ item.description.summary }}</p>
          <dl v-if="item.description.attachments" class="selected-structure-attachments">
            <template v-if="item.description.attachments.origin">
              <dt>起始</dt>
              <dd>{{ item.description.attachments.origin }}</dd>
            </template>
            <template v-if="item.description.attachments.insertion">
              <dt>停止</dt>
              <dd>{{ item.description.attachments.insertion }}</dd>
            </template>
            <template v-if="item.description.attachments.note">
              <dt>注記</dt>
              <dd>{{ item.description.attachments.note }}</dd>
            </template>
          </dl>
          <template v-if="item.description.actions && item.description.actions.length > 0">
            <p class="selected-structure-subhead">主な作用</p>
            <ul class="selected-structure-actions">
              <li v-for="action in item.description.actions" :key="action">{{ action }}</li>
            </ul>
          </template>
          <p v-if="item.description.references.length > 0" class="selected-structure-references note">
            出典:
            <a
              v-for="reference in item.description.references"
              :key="reference.url"
              :href="reference.url"
              target="_blank"
              rel="noopener noreferrer"
            >{{ reference.title }}</a>
          </p>
        </template>
        <p v-else class="note">{{ STRUCTURE_DESCRIPTION_MISSING }}</p>
      </section>

      <section
        v-if="item.memo.flow || item.memo.group"
        class="selected-structure-block"
      >
        <h4>このメモでの位置づけ</h4>
        <p v-if="item.memo.flow" class="memo-note">
          順路「{{ item.memo.flow.label }}」
          <template v-if="item.memo.flow.note">：{{ item.memo.flow.note }}</template>
        </p>
        <p
          v-if="item.memo.group && item.memo.group.label !== item.memo.flow?.label"
          class="memo-note"
        >
          グループ「{{ item.memo.group.label }}」
          <template v-if="item.memo.group.note">：{{ item.memo.group.note }}</template>
        </p>
      </section>

      <details class="selected-structure-details">
        <summary>ID と詳細</summary>
        <p class="note">概念 ID: {{ item.conceptId }}</p>
      </details>
    </article>
  </section>
</template>
