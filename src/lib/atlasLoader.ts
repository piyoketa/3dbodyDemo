/**
 * 重複排除つきの並列ロードキュー。
 * 同じ ELEMENT を複数回パースせず、1 ELEMENT = 1 実体を保証する。
 * Three.js に依存しないため単体テストできる。
 */

export interface LoadQueueOptions<T> {
  concurrency?: number
  load: (id: string, signal: AbortSignal) => Promise<T>
  onLoaded?: (id: string, value: T) => void | Promise<void>
  onError?: (id: string, error: Error) => void
  onProgress?: () => void
  /** パース間で描画へ制御を戻すためのフック */
  yieldBetweenLoads?: () => Promise<void>
}

export interface LoadQueueStats {
  pending: number
  running: number
  loaded: number
  failed: number
}

export interface LoadQueue {
  request(ids: string[], priority?: number): void
  cancel(ids: string[]): void
  retry(ids?: string[]): void
  isLoaded(id: string): boolean
  isFailed(id: string): boolean
  failedIds(): string[]
  stats(): LoadQueueStats
  /** 進行中と待機中の処理が空になるまで待つ */
  idle(): Promise<void>
  dispose(): void
}

interface PendingEntry {
  priority: number
  order: number
}

export function createLoadQueue<T>(options: LoadQueueOptions<T>): LoadQueue {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 4))
  const pending = new Map<string, PendingEntry>()
  const running = new Map<string, AbortController>()
  const loaded = new Set<string>()
  const failed = new Map<string, string>()
  const idleWaiters: (() => void)[] = []
  let order = 0
  let disposed = false
  let yieldScheduled = false

  function notifyProgress(): void {
    options.onProgress?.()
  }

  function resolveIdleIfDone(): void {
    if (pending.size > 0 || running.size > 0) return
    while (idleWaiters.length > 0) idleWaiters.shift()?.()
  }

  function nextPendingId(): string | null {
    let bestId: string | null = null
    let best: PendingEntry | null = null
    for (const [id, entry] of pending) {
      if (!best || entry.priority < best.priority || (entry.priority === best.priority && entry.order < best.order)) {
        best = entry
        bestId = id
      }
    }
    return bestId
  }

  function pump(): void {
    if (disposed) return
    while (running.size < concurrency) {
      const id = nextPendingId()
      if (!id) break
      pending.delete(id)
      start(id)
    }
    resolveIdleIfDone()
  }

  function start(id: string): void {
    const controller = new AbortController()
    running.set(id, controller)
    void (async () => {
      try {
        const value = await options.load(id, controller.signal)
        if (disposed || controller.signal.aborted) return
        await options.onLoaded?.(id, value)
        if (disposed) return
        loaded.add(id)
        failed.delete(id)
      } catch (error) {
        if (!disposed && !controller.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error)
          failed.set(id, message)
          options.onError?.(id, error instanceof Error ? error : new Error(message))
        }
      } finally {
        running.delete(id)
        if (!disposed) {
          notifyProgress()
          scheduleYield()
        }
        pump()
      }
    })()
  }

  function scheduleYield(): void {
    if (!options.yieldBetweenLoads || yieldScheduled) return
    yieldScheduled = true
    void options
      .yieldBetweenLoads()
      .catch(() => undefined)
      .finally(() => {
        yieldScheduled = false
      })
  }

  function request(ids: string[], priority = 5): void {
    if (disposed) return
    let changed = false
    for (const id of ids) {
      if (loaded.has(id) || running.has(id) || failed.has(id)) continue
      const existing = pending.get(id)
      if (existing) {
        if (priority < existing.priority) {
          existing.priority = priority
          changed = true
        }
        continue
      }
      pending.set(id, { priority, order: order++ })
      changed = true
    }
    if (changed) {
      notifyProgress()
      pump()
    }
  }

  function cancel(ids: string[]): void {
    let changed = false
    for (const id of ids) {
      if (pending.delete(id)) changed = true
    }
    if (changed) {
      notifyProgress()
      resolveIdleIfDone()
    }
  }

  function retry(ids?: string[]): void {
    if (disposed) return
    const targets = ids ?? [...failed.keys()]
    let changed = false
    for (const id of targets) {
      if (failed.delete(id)) changed = true
    }
    if (changed) {
      notifyProgress()
      request(targets, 0)
    }
  }

  return {
    request,
    cancel,
    retry,
    isLoaded: (id: string) => loaded.has(id),
    isFailed: (id: string) => failed.has(id),
    failedIds: () => [...failed.keys()].sort(),
    stats: () => ({
      pending: pending.size,
      running: running.size,
      loaded: loaded.size,
      failed: failed.size,
    }),
    idle: () => {
      if (pending.size === 0 && running.size === 0) return Promise.resolve()
      return new Promise<void>((resolve) => idleWaiters.push(resolve))
    },
    dispose: () => {
      disposed = true
      pending.clear()
      for (const controller of running.values()) controller.abort()
      running.clear()
      while (idleWaiters.length > 0) idleWaiters.shift()?.()
    },
  }
}
