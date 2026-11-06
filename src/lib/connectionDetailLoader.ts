/**
 * 関係性メモ用の高精細 OBJ ローダー。
 *
 * - ELEMENT 単位で 1 回だけ読み込み、複数メモで再利用する。
 * - 並列数は既定 2。必要な ELEMENT が変わったら不要な fetch を中断する。
 * - 現在必要な ELEMENT は pin し、非活性分だけ LRU で 64MiB まで解放する。
 * - A→B→A の切替では、完了済みキャッシュを再取得せずに使う。
 */
import type { ObjMeshData } from './previewDetail'

export interface DetailRequirement {
  elementId: string
  url: string
}

export interface DetailLoadFailure {
  elementId: string
  message: string
}

export interface DetailLoadResult {
  generation: number
  loaded: Map<string, ObjMeshData>
  failed: DetailLoadFailure[]
}

export interface ConnectionDetailLoaderOptions {
  load: (requirement: DetailRequirement, signal: AbortSignal) => Promise<ObjMeshData>
  maxInactiveBytes?: number
  concurrency?: number
  now?: () => number
}

interface CacheEntry {
  mesh: ObjMeshData
  bytes: number
  lastUsed: number
}

interface InFlight {
  requirement: DetailRequirement
  controller: AbortController
  promise: Promise<void>
}

export const DEFAULT_INACTIVE_BYTES = 64 * 1024 * 1024

export function meshByteSize(mesh: ObjMeshData): number {
  return mesh.positions.byteLength + (mesh.normals?.byteLength ?? 0) + mesh.index.byteLength
}

export interface ConnectionDetailLoader {
  request(requirements: readonly DetailRequirement[]): Promise<DetailLoadResult>
  getLoaded: (elementId: string) => ObjMeshData | undefined
  getFailure: (elementId: string) => string | undefined
  retry: (requirement: DetailRequirement) => Promise<DetailLoadResult>
  setActive: (elementIds: readonly string[]) => void
  stats: () => { cachedBytes: number; cachedElements: number; activeElements: number }
  dispose: () => void
}

export function createConnectionDetailLoader(
  options: ConnectionDetailLoaderOptions,
): ConnectionDetailLoader {
  const maxInactiveBytes = options.maxInactiveBytes ?? DEFAULT_INACTIVE_BYTES
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 2))
  const now = options.now ?? (() => Date.now())

  const cache = new Map<string, CacheEntry>()
  const failures = new Map<string, string>()
  const inFlight = new Map<string, InFlight>()
  let active = new Set<string>()
  let generation = 0
  let disposed = false

  function enforceBudget(): void {
    let total = 0
    for (const entry of cache.values()) total += entry.bytes
    if (total <= maxInactiveBytes) return
    const inactive = [...cache.entries()]
      .filter(([elementId]) => !active.has(elementId))
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    for (const [elementId, entry] of inactive) {
      if (total <= maxInactiveBytes) break
      cache.delete(elementId)
      total -= entry.bytes
    }
  }

  function loadedMap(requirements: readonly DetailRequirement[]): Map<string, ObjMeshData> {
    const loaded = new Map<string, ObjMeshData>()
    for (const requirement of requirements) {
      const entry = cache.get(requirement.elementId)
      if (entry) {
        entry.lastUsed = now()
        loaded.set(requirement.elementId, entry.mesh)
      }
    }
    return loaded
  }

  async function runTask(requirement: DetailRequirement): Promise<void> {
    if (disposed) return
    const controller = new AbortController()
    let settle: () => void = () => {}
    const promise = new Promise<void>((resolve) => {
      settle = resolve
    })
    inFlight.set(requirement.elementId, { requirement, controller, promise })
    void (async () => {
      try {
        const mesh = await options.load(requirement, controller.signal)
        if (disposed) return
        cache.set(requirement.elementId, {
          mesh,
          bytes: meshByteSize(mesh),
          lastUsed: now(),
        })
        failures.delete(requirement.elementId)
      } catch (error) {
        if (disposed || controller.signal.aborted) return
        failures.set(
          requirement.elementId,
          error instanceof Error ? error.message : String(error),
        )
      } finally {
        if (inFlight.get(requirement.elementId)?.controller === controller) {
          inFlight.delete(requirement.elementId)
        }
        enforceBudget()
        settle()
      }
    })()
    await promise
  }

  async function request(requirements: readonly DetailRequirement[]): Promise<DetailLoadResult> {
    if (disposed) return { generation, loaded: new Map(), failed: [] }
    generation += 1
    const currentGeneration = generation
    const unique = new Map<string, DetailRequirement>()
    for (const requirement of requirements) {
      if (!unique.has(requirement.elementId)) unique.set(requirement.elementId, requirement)
    }
    const required = [...unique.values()]
    const requiredIds = new Set(required.map((requirement) => requirement.elementId))
    active = requiredIds

    // 必要なくなった実行中 fetch だけを中断する。共有中の ELEMENT は継続する。
    for (const [elementId, entry] of [...inFlight.entries()]) {
      if (requiredIds.has(elementId)) continue
      entry.controller.abort()
      inFlight.delete(elementId)
    }

    const queue = required.filter(
      (requirement) => !cache.has(requirement.elementId) && !inFlight.has(requirement.elementId),
    )
    const running = required
      .filter((requirement) => inFlight.has(requirement.elementId))
      .map((requirement) => inFlight.get(requirement.elementId)!.promise)

    const workerCount = Math.min(concurrency, queue.length)
    const workers = Array.from({ length: workerCount }, async () => {
      while (queue.length > 0 && !disposed) {
        const next = queue.shift()
        if (!next) break
        await runTask(next)
      }
    })
    await Promise.all([...running, ...workers])
    enforceBudget()

    if (disposed || currentGeneration !== generation) {
      return { generation: currentGeneration, loaded: loadedMap(required), failed: [] }
    }
    const failed: DetailLoadFailure[] = required.flatMap((requirement) => {
      const message = failures.get(requirement.elementId)
      return message ? [{ elementId: requirement.elementId, message }] : []
    })
    return { generation: currentGeneration, loaded: loadedMap(required), failed }
  }

  return {
    request,
    getLoaded: (elementId) => cache.get(elementId)?.mesh,
    getFailure: (elementId) => failures.get(elementId),
    async retry(requirement) {
      failures.delete(requirement.elementId)
      cache.delete(requirement.elementId)
      return request([requirement])
    },
    setActive(elementIds) {
      active = new Set(elementIds)
      enforceBudget()
    },
    stats() {
      let cachedBytes = 0
      for (const entry of cache.values()) cachedBytes += entry.bytes
      return { cachedBytes, cachedElements: cache.size, activeElements: active.size }
    },
    dispose() {
      disposed = true
      for (const entry of inFlight.values()) entry.controller.abort()
      inFlight.clear()
      cache.clear()
      failures.clear()
      active.clear()
    },
  }
}
