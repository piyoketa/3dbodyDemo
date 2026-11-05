import { describe, expect, it } from 'vitest'
import { createRenderScheduler } from '../src/lib/renderScheduler'

interface PendingFrame {
  id: number
  callback: (time: number) => void
  cancelled: boolean
}

function createHarness(canRender = true) {
  let nextId = 1
  let nextResult = false
  const pending = new Map<number, PendingFrame>()
  const all: PendingFrame[] = []

  const scheduler = createRenderScheduler({
    raf: (callback) => {
      const entry: PendingFrame = { id: nextId++, callback, cancelled: false }
      pending.set(entry.id, entry)
      all.push(entry)
      return entry.id
    },
    cancelRaf: (id) => {
      const entry = pending.get(id)
      if (entry) entry.cancelled = true
      pending.delete(id)
    },
    canRender: () => canRender,
    onFrame: () => nextResult,
  })

  return {
    scheduler,
    all,
    scheduled: () => pending.size,
    setNextResult(value: boolean) {
      nextResult = value
    },
    /** 予約中のフレームを1回実行する。 */
    flush(time = 16): number {
      const entries = [...pending.values()]
      pending.clear()
      for (const entry of entries) entry.callback(time)
      return entries.length
    },
  }
}

describe('描画予約', () => {
  it('多重 request でも RAF は1つだけ予約する', () => {
    const harness = createHarness()
    harness.scheduler.request()
    harness.scheduler.request()
    harness.scheduler.request()
    expect(harness.all).toHaveLength(1)
    expect(harness.scheduler.stats()).toEqual({ requests: 3, frames: 0 })
  })

  it('収束したフレームでは次を予約しない（静止で停止）', () => {
    const harness = createHarness()
    harness.scheduler.request()
    harness.flush()
    expect(harness.all).toHaveLength(1)
    expect(harness.scheduled()).toBe(0)
    expect(harness.scheduler.stats()).toEqual({ requests: 1, frames: 1 })
  })

  it('補間中は継続し、状態変更で再開する', () => {
    const harness = createHarness()
    harness.setNextResult(true)
    harness.scheduler.request()
    harness.flush(16)
    expect(harness.all).toHaveLength(2)

    harness.setNextResult(false)
    harness.flush(32)
    expect(harness.all).toHaveLength(2)
    expect(harness.scheduled()).toBe(0)

    harness.scheduler.request()
    expect(harness.scheduled()).toBe(1)
  })

  it('描画不可（背景タブ）の間は予約しない', () => {
    const harness = createHarness(false)
    harness.scheduler.request()
    expect(harness.all).toHaveLength(0)
    expect(harness.scheduler.stats()).toEqual({ requests: 1, frames: 0 })
  })

  it('cancel と dispose は予約を取り消し、以後フレームを実行しない', () => {
    const harness = createHarness()
    harness.scheduler.request()
    harness.scheduler.cancel()
    expect(harness.all[0].cancelled).toBe(true)
    expect(harness.scheduled()).toBe(0)

    harness.scheduler.request()
    harness.scheduler.dispose()
    expect(harness.all[1].cancelled).toBe(true)
    expect(harness.flush(48)).toBe(0)
    expect(harness.scheduler.stats().frames).toBe(0)
  })
})
