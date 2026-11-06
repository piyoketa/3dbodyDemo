import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  MemoImportCancelledError,
  applyMemoImport,
  createMemoBlob,
  discardMemoCache,
  downloadMemoBlob,
  fetchBundledMemos,
  findMemoImportConflicts,
  mergeBundledMemos,
  readMemoCache,
  writeMemoCache,
  type StorageLike,
} from '../src/lib/connectionMemoStorage'
import { parseConnectionMemoJson, type ConnectionMemo } from '../src/lib/connectionMemos'

const memoDir = path.join(process.cwd(), 'public', 'memos')
const symptom1 = readFileSync(path.join(memoDir, 'symptom-1.json'), 'utf8')
const symptom2 = readFileSync(path.join(memoDir, 'symptom-2.json'), 'utf8')

function createStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

function jsonResponse(text: string): Response {
  return new Response(text, { status: 200, headers: { 'content-type': 'application/json' } })
}

describe('同梱メモの取得', () => {
  it('BASE_URL を付けた URL で取得し、1件失敗しても成功分を返す', async () => {
    const urls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.endsWith('symptom-2.json')) throw new Error('network down')
      return jsonResponse(symptom1)
    }) as typeof fetch

    const result = await fetchBundledMemos({
      fetchImpl,
      baseUrl: '/app/',
      paths: ['memos/symptom-1.json', 'memos/symptom-2.json'],
    })
    expect(urls).toEqual(['/app/memos/symptom-1.json', '/app/memos/symptom-2.json'])
    expect(result.memos).toHaveLength(1)
    expect(result.failures).toHaveLength(1)
    expect(result.failures[0].path).toBe('memos/symptom-2.json')
    expect(result.failures[0].message).toContain('network down')
  })

  it('同梱ファイル間でメモ ID が重複したら失敗として扱う', async () => {
    const fetchImpl = (async () => jsonResponse(symptom1)) as typeof fetch
    const result = await fetchBundledMemos({
      fetchImpl,
      baseUrl: '/',
      paths: ['memos/a.json', 'memos/b.json'],
    })
    expect(result.memos).toHaveLength(1)
    expect(result.failures.some((failure) => failure.message.includes('重複'))).toBe(true)
  })
})

describe('復元キャッシュ', () => {
  it('正しい空キャッシュを全削除済みとして尊重する', () => {
    const storage = createStorage()
    storage.data.set(
      'atlas.connectionMemos.v1',
      JSON.stringify({ schemaVersion: 1, memos: [], selectedMemoId: null }),
    )
    const cache = readMemoCache(storage)
    expect(cache.state).toBe('valid')
    if (cache.state === 'valid') {
      expect(cache.memos).toEqual([])
      expect(cache.selectedMemoId).toBeNull()
    }
  })

  it('破損キャッシュを検出し、読み出しでは上書きしない', () => {
    const storage = createStorage()
    storage.data.set('atlas.connectionMemos.v1', '{ broken json')
    const cache = readMemoCache(storage)
    expect(cache.state).toBe('corrupt')
    expect(storage.data.get('atlas.connectionMemos.v1')).toBe('{ broken json')
  })

  it('選択中 ID が不正なら先頭へ補正する', () => {
    const storage = createStorage()
    const memo = parseConnectionMemoJson(symptom1).memos[0]
    const result = writeMemoCache(storage, [memo], 'missing-id')
    expect(result.ok).toBe(true)
    const cache = readMemoCache(storage)
    if (cache.state !== 'valid') throw new Error('valid cache expected')
    expect(cache.selectedMemoId).toBe(memo.id)
  })

  it('容量超過を失敗として返し、破棄操作でキーを消す', () => {
    const storage = createStorage()
    storage.setItem = () => {
      const error = new Error('quota exceeded')
      error.name = 'QuotaExceededError'
      throw error
    }
    const memo = parseConnectionMemoJson(symptom1).memos[0]
    const result = writeMemoCache(storage, [memo], memo.id)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('容量が不足')
    storage.data.set('atlas.connectionMemos.v1', 'x')
    expect(discardMemoCache(storage)).toBe(true)
    expect(storage.data.has('atlas.connectionMemos.v1')).toBe(false)
  })

  it('読み出しアクセス拒否を unavailable として返す', () => {
    const storage = createStorage()
    storage.getItem = () => {
      throw new Error('denied')
    }
    const cache = readMemoCache(storage)
    expect(cache.state).toBe('unavailable')
  })
})

describe('取り込みの衝突解決', () => {
  const existing = [parseConnectionMemoJson(symptom1).memos[0]]
  const incoming = [parseConnectionMemoJson(symptom1).memos[0]]

  it('衝突を検出する', () => {
    const conflicts = findMemoImportConflicts(existing, incoming)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].memoId).toBe(existing[0].id)
  })

  it('置換は ID を維持し、別追加は新しい ID を生成する', () => {
    const replaced = applyMemoImport(existing, incoming, { [incoming[0].id]: 'replace' })
    expect(replaced.memos).toHaveLength(1)
    expect(replaced.replacedIds).toEqual([incoming[0].id])
    expect(replaced.memos[0].title).toBe(incoming[0].title)

    const added = applyMemoImport(existing, incoming, { [incoming[0].id]: 'add' }, {
      createId: () => 'new-memo-id',
    })
    expect(added.memos).toHaveLength(2)
    expect(added.addedIds).toEqual(['new-memo-id'])
    expect(added.memos[1].id).toBe('new-memo-id')
    expect(added.memos[1].title).toBe(incoming[0].title)
  })

  it('取消・未決定では既存を変更せず例外にする（原子的）', () => {
    const before = JSON.stringify(existing)
    expect(() => applyMemoImport(existing, incoming, {})).toThrow(MemoImportCancelledError)
    expect(() =>
      applyMemoImport(existing, incoming, { [incoming[0].id]: 'cancel' }),
    ).toThrow(MemoImportCancelledError)
    expect(JSON.stringify(existing)).toBe(before)
  })

  it('衝突のないメモは意思決定なしで追加できる', () => {
    const other = parseConnectionMemoJson(symptom2).memos[0]
    const result = applyMemoImport(existing, [other], {})
    expect(result.addedIds).toEqual([other.id])
    expect(result.selectedMemoId).toBe(other.id)
  })
})

describe('JSON 書き出し', () => {
  it('2桁インデントの UTF-8 JSON を作る', async () => {
    const memo = parseConnectionMemoJson(symptom1).memos[0]
    const text = await createMemoBlob([memo]).text()
    expect(text).toContain('\n  "schemaVersion": 1')
    const parsed = parseConnectionMemoJson(text)
    expect(parsed.memos[0].id).toBe(memo.id)
    expect(parsed.memos[0].flow.map((stage) => stage.id)).toEqual(
      memo.flow.map((stage) => stage.id),
    )
  })

  it('ダウンロード後に object URL を解放する', () => {
    const revoked: string[] = []
    const anchor = {
      href: '',
      download: '',
      rel: '',
      click: () => {},
      remove: () => {},
    }
    const doc = {
      createElement: () => anchor,
      body: { appendChild: () => {}, removeChild: () => {} },
    } as unknown as Document
    const memo = parseConnectionMemoJson(symptom1).memos[0]
    const ok = downloadMemoBlob(createMemoBlob([memo]), 'memo.json', {
      document: doc,
      createObjectURL: () => 'blob:test',
      revokeObjectURL: (url) => revoked.push(url),
    })
    expect(ok).toBe(true)
    expect(anchor.download).toBe('memo.json')
    expect(revoked).toEqual(['blob:test'])
  })

  it('同梱マージでは既存 ID を重複追加しない', () => {
    const a: ConnectionMemo = parseConnectionMemoJson(symptom1).memos[0]
    const b: ConnectionMemo = parseConnectionMemoJson(symptom2).memos[0]
    const merged = mergeBundledMemos([a], [a, b])
    expect(merged.addedIds).toEqual([b.id])
    expect(merged.skippedIds).toEqual([a.id])
    expect(merged.memos).toHaveLength(2)
  })
})
