<script setup lang="ts">
import { computed, ref } from 'vue'
import AnatomyViewer from './components/AnatomyViewer.vue'
import { DATA_SOURCE, SAMPLE_MODEL } from './lib/anatomyModels'
import type { ViewerSelection, ViewerStatus } from './lib/createAnatomyViewer'

const viewerRef = ref<InstanceType<typeof AnatomyViewer> | null>(null)
const status = ref<ViewerStatus>('loading')
const errorMessage = ref('')
const selection = ref<ViewerSelection | null>(null)

const statusLabel = computed(() => {
  if (status.value === 'loading') return '読み込み中'
  if (status.value === 'ready') return '表示可能'
  return 'エラー'
})

function handleStatusChange(next: ViewerStatus, message: string): void {
  status.value = next
  errorMessage.value = next === 'error' ? message : ''
  if (next !== 'ready') selection.value = null
}

function handleSelectionChange(next: ViewerSelection | null): void {
  selection.value = next
}

function handleReset(): void {
  viewerRef.value?.reset()
}
</script>

<template>
  <div class="app">
    <header class="app-header">
      <div>
        <h1>BodyParts3D Anatomy Viewer</h1>
        <p class="app-subtitle">Vue 3 + Three.js による人体3Dモデルの閲覧（MVP-0）</p>
      </div>
      <a class="source-link" :href="DATA_SOURCE.downloadUrl" target="_blank" rel="noopener noreferrer">
        データ提供: BodyParts3D
      </a>
    </header>

    <main class="app-main">
      <section class="viewer-pane">
        <AnatomyViewer
          ref="viewerRef"
          :model="SAMPLE_MODEL"
          @status-change="handleStatusChange"
          @selection-change="handleSelectionChange"
        />
        <p v-if="status === 'loading'" class="viewer-overlay viewer-overlay--loading" role="status">
          モデルを読み込み中…
        </p>
        <p v-else-if="status === 'error'" class="viewer-overlay viewer-overlay--error" role="alert">
          {{ errorMessage }}
        </p>
      </section>

      <aside class="panel">
        <section class="panel-block">
          <h2>読み込み状態</h2>
          <p class="status-line" :data-status="status">
            <span class="status-dot" aria-hidden="true"></span>{{ statusLabel }}
          </p>
          <p v-if="status === 'error'" class="status-detail">{{ errorMessage }}</p>
        </section>

        <section class="panel-block">
          <h2>読み込みモデル</h2>
          <dl class="kv">
            <dt>名称</dt>
            <dd>{{ SAMPLE_MODEL.label }}</dd>
            <template v-if="SAMPLE_MODEL.japaneseLabel">
              <dt>和名（参考）</dt>
              <dd>
                {{ SAMPLE_MODEL.japaneseLabel }}
                <span class="note-inline">{{ SAMPLE_MODEL.japaneseLabelSource }}</span>
              </dd>
            </template>
            <dt>FMA ID</dt>
            <dd>{{ SAMPLE_MODEL.conceptId }}</dd>
            <dt>3D表現ID</dt>
            <dd>{{ SAMPLE_MODEL.representationId }}</dd>
            <dt>OBJ ID</dt>
            <dd>{{ SAMPLE_MODEL.elementFileId }}</dd>
            <dt>ファイル</dt>
            <dd>public/models/sample.obj</dd>
          </dl>
          <p v-if="SAMPLE_MODEL.note" class="note">{{ SAMPLE_MODEL.note }}</p>
        </section>

        <section class="panel-block">
          <h2>選択中のメッシュ</h2>
          <template v-if="selection">
            <dl class="kv">
              <dt>名称</dt>
              <dd>{{ selection.label }}</dd>
              <dt>メッシュ名</dt>
              <dd>{{ selection.meshName }}</dd>
              <dt>FMA ID</dt>
              <dd>{{ selection.conceptId }}</dd>
              <dt>3D表現ID</dt>
              <dd>{{ selection.representationId }}</dd>
              <dt>OBJ ID</dt>
              <dd>{{ selection.elementFileId }}</dd>
            </dl>
          </template>
          <p v-else class="muted">モデルをクリックすると選択されます。</p>
        </section>

        <section class="panel-block">
          <button class="reset-button" type="button" :disabled="status !== 'ready'" @click="handleReset">
            視点と選択をリセット
          </button>
        </section>

        <section class="panel-block">
          <h2>操作</h2>
          <ul class="controls-list">
            <li><span>左ドラッグ</span>回転</li>
            <li><span>ホイール / ピンチ</span>拡大・縮小</li>
            <li><span>右ドラッグ</span>平行移動</li>
            <li><span>クリック</span>メッシュ選択</li>
            <li><span>空白クリック</span>選択解除</li>
          </ul>
        </section>

        <section class="panel-block panel-block--credit">
          <h2>クレジット</h2>
          <p>{{ DATA_SOURCE.credit }}</p>
          <p class="muted">
            使用データ: {{ DATA_SOURCE.archive }} / 加工なし（配布OBJをそのままコピー）
          </p>
          <p>
            <a :href="DATA_SOURCE.licenseUrl" target="_blank" rel="noopener noreferrer">
              {{ DATA_SOURCE.licenseName }}
            </a>
            <span class="sep">/</span>
            <a :href="DATA_SOURCE.readmeUrl" target="_blank" rel="noopener noreferrer">公式README</a>
          </p>
        </section>
      </aside>
    </main>
  </div>
</template>
