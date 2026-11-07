/**
 * 関係性メモの保存・復元・JSON 入出力。
 *
 * 永続保存の基本は JSON ファイルで、localStorage は編集中の復元キャッシュ。
 * 破損キャッシュは自動上書きしない。DOM 依存はダウンロード関数だけに閉じ込める。
 */
import {
  CONNECTION_MEMO_SCHEMA_VERSION,
  cloneMemo,
  parseConnectionMemoFile,
  serializeConnectionMemoFile,
  type ConnectionMemo,
  type ConnectionMemoFile,
} from './connectionMemos'
import { CONNECTION_MEMO_FILES, resolveMemoAssetUrl, PRE_Z_ANATOMY_MEMO_FINGERPRINTS } from '../data/connectionMemoDefaults'

export const CONNECTION_MEMO_CACHE_KEY = 'atlas.connectionMemos.v1'

/** Stable key ordering, preserving arrays and every unknown saved field. */
function canonicalMemoValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalMemoValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, v]) => [key, canonicalMemoValue(v)]))
  }
  return value
}

export async function memoContentFingerprint(memo: ConnectionMemo): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonicalMemoValue(memo)))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
}

/** Upgrade only byte-equivalent known defaults; never infer "unedited" from IDs/dates alone. */
export async function upgradeUneditedBundledMemos(
  existing: readonly ConnectionMemo[],
  incoming: readonly ConnectionMemo[],
  knownFingerprints: Readonly<Record<string, string | readonly string[]>> = PRE_Z_ANATOMY_MEMO_FINGERPRINTS,
): Promise<{ memos: ConnectionMemo[]; updatedIds: string[] }> {
  const replacements = new Map(incoming.map((memo) => [memo.id, memo]))
  const updatedIds: string[] = []
  const memos: ConnectionMemo[] = []
  for (const memo of existing) {
    let next = memo
    const candidate = replacements.get(memo.id)
    if (knownFingerprints[memo.id] && candidate && globalThis.crypto?.subtle) {
      try {
        const known = knownFingerprints[memo.id]
        const hashes = typeof known === 'string' ? [known] : known
        if (hashes.includes(await memoContentFingerprint(memo))) {
          next = candidate
          updatedIds.push(memo.id)
        }
      } catch { /* No crypto support: retain the original and allow manual import. */ }
    }
    memos.push(cloneMemo(next))
  }
  return { memos, updatedIds }
}

export interface StorageLike {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export interface BundledMemoFailure {
  path: string
  message: string
}

export interface BundledMemoResult {
  memos: ConnectionMemo[]
  failures: BundledMemoFailure[]
  /** 中断された場合は true。成功分だけを返す。 */
  aborted: boolean
}

export async function fetchBundledMemos(options?: {
  fetchImpl?: typeof fetch
  baseUrl?: string
  signal?: AbortSignal
  paths?: readonly string[]
}): Promise<BundledMemoResult> {
  const fetchImpl = options?.fetchImpl ?? fetch
  const baseUrl = options?.baseUrl ?? import.meta.env.BASE_URL
  const paths = options?.paths ?? CONNECTION_MEMO_FILES
  const results = await Promise.allSettled(
    paths.map(async (path) => {
      const response = await fetchImpl(resolveMemoAssetUrl(path, baseUrl), {
        signal: options?.signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return parseConnectionMemoFile(await response.json())
    }),
  )

  const memos: ConnectionMemo[] = []
  const failures: BundledMemoFailure[] = []
  const seen = new Set<string>()
  results.forEach((result, index) => {
    const path = paths[index]
    if (result.status === 'rejected') {
      failures.push({
        path,
        message:
          result.reason instanceof Error ? result.reason.message : String(result.reason),
      })
      return
    }
    for (const memo of result.value.memos) {
      if (seen.has(memo.id)) {
        failures.push({ path, message: `メモ ID が他の同梱ファイルと重複しています: ${memo.id}` })
        continue
      }
      seen.add(memo.id)
      memos.push(memo)
    }
  })

  return {
    memos,
    failures,
    aborted: options?.signal?.aborted ?? false,
  }
}

export type MemoCacheState =
  | { state: 'empty' }
  | { state: 'valid'; memos: ConnectionMemo[]; selectedMemoId: string | null }
  | { state: 'corrupt'; error: string }
  | { state: 'unavailable'; error: string }

interface MemoCachePayload {
  schemaVersion: number
  memos: ConnectionMemo[]
  selectedMemoId: string | null
}

function parseMemoCache(text: string): MemoCacheState {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { state: 'corrupt', error: `復元データが JSON として読めません（${error instanceof Error ? error.message : String(error)}）` }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { state: 'corrupt', error: '復元データの形式が不正です' }
  }
  const payload = raw as Record<string, unknown>
  if (payload.schemaVersion !== CONNECTION_MEMO_SCHEMA_VERSION) {
    return { state: 'corrupt', error: '復元データの schemaVersion が対応外です' }
  }
  try {
    const file = parseConnectionMemoFile({ schemaVersion: CONNECTION_MEMO_SCHEMA_VERSION, memos: payload.memos })
    const requested = payload.selectedMemoId
    const selectedMemoId =
      typeof requested === 'string' && file.memos.some((memo) => memo.id === requested)
        ? requested
        : file.memos[0]?.id ?? null
    return { state: 'valid', memos: file.memos, selectedMemoId }
  } catch (error) {
    return {
      state: 'corrupt',
      error: error instanceof Error ? error.message : '復元データを検証できませんでした',
    }
  }
}

export function readMemoCache(storage: StorageLike | null | undefined): MemoCacheState {
  if (!storage) return { state: 'unavailable', error: 'この環境では復元キャッシュを利用できません' }
  let text: string | null
  try {
    text = storage.getItem(CONNECTION_MEMO_CACHE_KEY)
  } catch (error) {
    return {
      state: 'unavailable',
      error: `復元データへアクセスできません（${error instanceof Error ? error.message : String(error)}）`,
    }
  }
  if (text === null || text === '') return { state: 'empty' }
  return parseMemoCache(text)
}

export function writeMemoCache(
  storage: StorageLike | null | undefined,
  memos: readonly ConnectionMemo[],
  selectedMemoId: string | null,
): { ok: true } | { ok: false; error: string } {
  if (!storage) return { ok: false, error: 'この環境では復元キャッシュを利用できません' }
  const payload: MemoCachePayload = {
    schemaVersion: CONNECTION_MEMO_SCHEMA_VERSION,
    memos: cloneMemo(memos as ConnectionMemo[]),
    selectedMemoId,
  }
  try {
    storage.setItem(CONNECTION_MEMO_CACHE_KEY, JSON.stringify(payload))
    return { ok: true }
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    const prefix = name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED'
      ? '復元キャッシュの容量が不足しています'
      : '復元キャッシュを保存できませんでした'
    return {
      ok: false,
      error: `${prefix}。メモリ上の内容と JSON 保存は利用できます（${error instanceof Error ? error.message : String(error)}）`,
    }
  }
}

export function discardMemoCache(storage: StorageLike | null | undefined): boolean {
  if (!storage) return false
  try {
    storage.removeItem(CONNECTION_MEMO_CACHE_KEY)
    return true
  } catch {
    return false
  }
}

export interface MemoImportConflict {
  memoId: string
  incomingTitle: string
  existingTitle: string
}

export type MemoImportDecision = 'replace' | 'add' | 'cancel'

export class MemoImportCancelledError extends Error {
  constructor() {
    super('取り込みを取り消しました')
    this.name = 'MemoImportCancelledError'
  }
}

export function findMemoImportConflicts(
  existing: readonly ConnectionMemo[],
  incoming: readonly ConnectionMemo[],
): MemoImportConflict[] {
  const existingById = new Map(existing.map((memo) => [memo.id, memo]))
  return incoming.flatMap((memo) => {
    const current = existingById.get(memo.id)
    return current
      ? [{ memoId: memo.id, incomingTitle: memo.title, existingTitle: current.title }]
      : []
  })
}

export interface MemoImportResult {
  memos: ConnectionMemo[]
  selectedMemoId: string | null
  addedIds: string[]
  replacedIds: string[]
}

/**
 * すべての衝突に決定がある場合だけ一括反映する（原子的）。
 * 1件でも cancel や未決定があれば既存を変更せず例外にする。
 */
export function applyMemoImport(
  existing: readonly ConnectionMemo[],
  incoming: readonly ConnectionMemo[],
  decisions: Readonly<Record<string, MemoImportDecision>>,
  options?: { createId?: () => string },
): MemoImportResult {
  const conflicts = findMemoImportConflicts(existing, incoming)
  for (const conflict of conflicts) {
    const decision = decisions[conflict.memoId]
    if (decision !== 'replace' && decision !== 'add') throw new MemoImportCancelledError()
  }

  const memos = existing.map((memo) => cloneMemo(memo))
  const ids = new Set(memos.map((memo) => memo.id))
  const addedIds: string[] = []
  const replacedIds: string[] = []

  for (const source of incoming) {
    const decision = decisions[source.id]
    const memo = cloneMemo(source)
    if (!ids.has(memo.id)) {
      memos.push(memo)
      ids.add(memo.id)
      addedIds.push(memo.id)
      continue
    }
    if (decision === 'replace') {
      const index = memos.findIndex((entry) => entry.id === memo.id)
      memos[index] = memo
      replacedIds.push(memo.id)
      continue
    }
    // 別メモとして追加。メモ内の group / flow ID はメモ内で閉じているので維持する。
    let nextId = options?.createId?.() ?? createMemoId()
    while (ids.has(nextId)) nextId = options?.createId?.() ?? createMemoId()
    memos.push({ ...memo, id: nextId })
    ids.add(nextId)
    addedIds.push(nextId)
  }

  const selectedMemoId =
    addedIds[0] ?? replacedIds[0] ?? memos[0]?.id ?? null
  return { memos, selectedMemoId, addedIds, replacedIds }
}

let fallbackIdCounter = 0

export function createMemoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  fallbackIdCounter += 1
  return `memo-${Date.now().toString(36)}-${fallbackIdCounter}`
}

export function memoFileFromMemos(memos: readonly ConnectionMemo[]): ConnectionMemoFile {
  return { schemaVersion: CONNECTION_MEMO_SCHEMA_VERSION, memos: memos.map((memo) => cloneMemo(memo)) }
}

export function createMemoBlob(memos: readonly ConnectionMemo[]): Blob {
  return new Blob([serializeConnectionMemoFile(memoFileFromMemos(memos))], {
    type: 'application/json',
  })
}

export function suggestMemoFileName(memos: readonly ConnectionMemo[]): string {
  const base =
    memos.length === 1
      ? memos[0].id.replace(/[^\w.-]+/g, '-')
      : `connection-memos-${memos.length}`
  return `${base || 'connection-memos'}.json`
}

interface DownloadEnvironment {
  document?: Document
  createObjectURL?: (blob: Blob) => string
  revokeObjectURL?: (url: string) => void
}

/** object URL はダウンロード開始後に必ず解放する。 */
export function downloadMemoBlob(
  blob: Blob,
  fileName: string,
  environment?: DownloadEnvironment,
): boolean {
  const doc = environment?.document ?? (typeof document === 'undefined' ? null : document)
  if (!doc) return false
  const createUrl =
    environment?.createObjectURL ??
    (typeof URL !== 'undefined' ? URL.createObjectURL.bind(URL) : null)
  const revokeUrl =
    environment?.revokeObjectURL ??
    (typeof URL !== 'undefined' ? URL.revokeObjectURL.bind(URL) : null)
  if (!createUrl || !revokeUrl) return false
  const url = createUrl(blob)
  try {
    const anchor = doc.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.rel = 'noopener'
    doc.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    return true
  } finally {
    revokeUrl(url)
  }
}

export function mergeBundledMemos(
  existing: readonly ConnectionMemo[],
  incoming: readonly ConnectionMemo[],
): { memos: ConnectionMemo[]; addedIds: string[]; skippedIds: string[] } {
  const ids = new Set(existing.map((memo) => memo.id))
  const memos = existing.map((memo) => cloneMemo(memo))
  const addedIds: string[] = []
  const skippedIds: string[] = []
  for (const memo of incoming) {
    if (ids.has(memo.id)) {
      skippedIds.push(memo.id)
      continue
    }
    memos.push(cloneMemo(memo))
    ids.add(memo.id)
    addedIds.push(memo.id)
  }
  return { memos, addedIds, skippedIds }
}
