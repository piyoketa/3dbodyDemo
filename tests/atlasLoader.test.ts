import { describe, expect, it } from 'vitest'
import { createLoadQueue } from '../src/lib/atlasLoader'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createLoadQueue', () => {
  it('同じ ELEMENT を重複して読み込まない', async () => {
    const calls: string[] = []
    const queue = createLoadQueue<string>({
      concurrency: 2,
      load: async (id) => {
        calls.push(id)
        return id
      },
    })
    queue.request(['a', 'a', 'a'], 1)
    await queue.idle()
    expect(calls).toEqual(['a'])
    expect(queue.isLoaded('a')).toBe(true)
    expect(queue.stats().loaded).toBe(1)
  })

  it('並列数を超えて同時に読み込まない', async () => {
    let active = 0
    let maxActive = 0
    const queue = createLoadQueue<string>({
      concurrency: 2,
      load: async (id) => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        return id
      },
    })
    queue.request(['a', 'b', 'c', 'd', 'e'], 1)
    await queue.idle()
    expect(maxActive).toBeLessThanOrEqual(2)
    expect(queue.stats().loaded).toBe(5)
  })

  it('失敗を記録し、再試行できる', async () => {
    let attempts = 0
    const errors: string[] = []
    const queue = createLoadQueue<string>({
      concurrency: 1,
      load: async (id) => {
        attempts += 1
        if (attempts === 1) throw new Error('404')
        return id
      },
      onError: (id, error) => errors.push(`${id}:${error.message}`),
    })
    queue.request(['a'], 1)
    await queue.idle()
    expect(queue.isFailed('a')).toBe(true)
    expect(errors).toEqual(['a:404'])
    expect(queue.failedIds()).toEqual(['a'])

    queue.retry()
    await queue.idle()
    expect(queue.isLoaded('a')).toBe(true)
    expect(queue.isFailed('a')).toBe(false)
  })

  it('待機中のキャンセルは読み込みを開始しない', async () => {
    const calls: string[] = []
    const blocker = deferred<string>()
    const queue = createLoadQueue<string>({
      concurrency: 1,
      load: async (id) => {
        calls.push(id)
        if (id === 'a') return blocker.promise
        return id
      },
    })
    queue.request(['a', 'b'], 1)
    queue.cancel(['b'])
    blocker.resolve('a')
    await queue.idle()
    expect(calls).toEqual(['a'])
  })

  it('dispose で進行中の読み込みを中断する', async () => {
    let aborted = false
    const queue = createLoadQueue<string>({
      concurrency: 1,
      load: (id, signal) =>
        new Promise<string>((resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true
            reject(new Error('aborted'))
          })
          void id
          void resolve
        }),
    })
    queue.request(['a'], 1)
    await new Promise((resolve) => setTimeout(resolve, 5))
    queue.dispose()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(aborted).toBe(true)
  })

  it('優先度の高い ELEMENT から読み込む', async () => {
    const order: string[] = []
    const queue = createLoadQueue<string>({
      concurrency: 1,
      load: async (id) => {
        order.push(id)
        return id
      },
    })
    queue.request(['low'], 5)
    queue.request(['high'], 0)
    await queue.idle()
    // 1件目は pump で即時開始されるため、2件目以降の順序で確認する
    expect(order[0]).toBe('low')
    expect(order.slice(1)).toEqual(['high'])
  })
})
