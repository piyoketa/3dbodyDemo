import { describe, expect, it } from 'vitest'
import {
  createConnectionDetailLoader,
  type DetailRequirement,
} from '../src/lib/connectionDetailLoader'
import type { ObjMeshData } from '../src/lib/previewDetail'

function mesh(vertices = 3): ObjMeshData {
  return {
    positions: new Float32Array(vertices * 3),
    normals: new Float32Array(vertices * 3),
    index: new Uint32Array(vertices * 3),
    vertexCount: vertices,
    triangleCount: vertices,
  }
}

const a: DetailRequirement = { elementId: 'FJ1', url: 'models/FJ1.obj' }
const b: DetailRequirement = { elementId: 'FJ2', url: 'models/FJ2.obj' }
const c: DetailRequirement = { elementId: 'FJ3', url: 'models/FJ3.obj' }
const d: DetailRequirement = { elementId: 'FJ4', url: 'models/FJ4.obj' }

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('関係性メモ用の詳細ローダー', () => {
  it('同一 ELEMENT を重複排除し、並列数を2に制限する', async () => {
    let active = 0
    let maxActive = 0
    const pending: (() => void)[] = []
    const loader = createConnectionDetailLoader({
      load: (requirement) =>
        new Promise((resolve) => {
          active += 1
          maxActive = Math.max(maxActive, active)
          pending.push(() => {
            active -= 1
            resolve(mesh())
          })
        }),
    })
    const request = loader.request([a, a, b, c, d])
    await tick()
    expect(maxActive).toBe(2)
    while (pending.length > 0) {
      pending.shift()?.()
      await tick()
    }
    const result = await request
    expect(maxActive).toBe(2)
    expect([...result.loaded.keys()].sort()).toEqual(['FJ1', 'FJ2', 'FJ3', 'FJ4'])
  })

  it('必要なくなった実行中 fetch を中断し、再要求では再取得する', async () => {
    const calls: string[] = []
    const resolvers = new Map<string, () => void>()
    const loader = createConnectionDetailLoader({
      load: (requirement, signal) =>
        new Promise((resolve, reject) => {
          calls.push(requirement.elementId)
          if (signal.aborted) {
            reject(new Error('aborted'))
            return
          }
          signal.addEventListener('abort', () => reject(new Error('aborted')))
          resolvers.set(requirement.elementId, () => resolve(mesh()))
        }),
    })
    const first = loader.request([a])
    await tick()
    const second = loader.request([b])
    await tick()
    resolvers.get('FJ2')?.()
    const secondResult = await second
    expect(secondResult.loaded.has('FJ2')).toBe(true)
    expect(calls).toEqual(['FJ1', 'FJ2'])
    await first

    const third = loader.request([a])
    await tick()
    resolvers.get('FJ1')?.()
    await third
    expect(calls).toEqual(['FJ1', 'FJ2', 'FJ1'])
  })

  it('完了済みキャッシュを A→B→A で再利用する', async () => {
    const calls: string[] = []
    const loader = createConnectionDetailLoader({
      load: async (requirement) => {
        calls.push(requirement.elementId)
        return mesh()
      },
    })
    await loader.request([a])
    await loader.request([b])
    const again = await loader.request([a])
    expect(calls).toEqual(['FJ1', 'FJ2'])
    expect(again.loaded.get('FJ1')).toBeDefined()
  })

  it('dispose 後に完了した結果をキャッシュせず、リソースを残さない', async () => {
    let finish: (() => void) | null = null
    const loader = createConnectionDetailLoader({
      load: () =>
        new Promise((resolve) => {
          finish = () => resolve(mesh())
        }),
    })
    const request = loader.request([a])
    await tick()
    loader.dispose()
    finish?.()
    await request
    expect(loader.stats().cachedElements).toBe(0)
  })

  it('失敗を保持し、失敗 ELEMENT だけ再試行できる', async () => {
    let fail = true
    const calls: string[] = []
    const loader = createConnectionDetailLoader({
      load: async (requirement) => {
        calls.push(requirement.elementId)
        if (fail && requirement.elementId === 'FJ1') throw new Error('404')
        return mesh()
      },
    })
    const result = await loader.request([a, b])
    expect(result.failed).toEqual([{ elementId: 'FJ1', message: '404' }])
    expect(result.loaded.has('FJ2')).toBe(true)
    expect(loader.getFailure('FJ1')).toBe('404')

    fail = false
    const retried = await loader.retry(a)
    expect(retried.failed).toEqual([])
    expect(retried.loaded.has('FJ1')).toBe(true)
    expect(calls).toEqual(['FJ1', 'FJ2', 'FJ1'])
  })

  it('非活性分だけを LRU で解放し、再取得できる', async () => {
    const calls: string[] = []
    const loader = createConnectionDetailLoader({
      maxInactiveBytes: 300,
      load: async (requirement) => {
        calls.push(requirement.elementId)
        return mesh(30)
      },
    })
    await loader.request([a])
    await loader.request([b])
    expect(loader.getLoaded('FJ1')).toBeUndefined()
    expect(loader.getLoaded('FJ2')).toBeDefined()
    await loader.request([a])
    expect(calls).toEqual(['FJ1', 'FJ2', 'FJ1'])
  })
})
