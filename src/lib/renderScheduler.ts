/**
 * 必要なときだけ描画するための予約器。多重 request でも RAF は 1 つだけ予約する。
 * テストで RAF を差し替えられるよう、三.js に依存させない。
 */

export interface RenderSchedulerOptions {
  raf: (callback: (time: number) => void) => number
  cancelRaf: (handle: number) => void
  /** false の間は予約しない（背景タブなど）。 */
  canRender: () => boolean
  /** 1 フレーム分の処理。true を返すとアニメーション継続として次フレームを予約する。 */
  onFrame: (now: number) => boolean
}

export interface RenderScheduler {
  /** 状態変更・入力時に描画を要求する。予約済みなら何もしない。 */
  request: () => void
  /** 予約だけを取り消す（dispose はしない）。 */
  cancel: () => void
  stats: () => { requests: number; frames: number }
  dispose: () => void
}

export function createRenderScheduler(options: RenderSchedulerOptions): RenderScheduler {
  let handle: number | null = null
  let disposed = false
  let requests = 0
  let frames = 0

  function schedule(): void {
    if (disposed || handle !== null || !options.canRender()) return
    handle = options.raf(frame)
  }

  function frame(now: number): void {
    handle = null
    if (disposed) return
    frames += 1
    if (options.onFrame(now)) schedule()
  }

  return {
    request(): void {
      requests += 1
      schedule()
    },
    cancel(): void {
      if (handle === null) return
      options.cancelRaf(handle)
      handle = null
    },
    stats: () => ({ requests, frames }),
    dispose(): void {
      disposed = true
      if (handle !== null) options.cancelRaf(handle)
      handle = null
    },
  }
}
