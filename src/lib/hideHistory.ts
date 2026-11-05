/**
 * モードごとの非表示操作の履歴。
 *
 * 履歴は「まだ非表示の対象 ID」を古い順に並べた配列（末尾が最新）。
 * 表示状態のスナップショットは持たず、復帰は ID 単位でだけ行う。
 * 軽量GLB（label）と既存OBJ（概念ID）で別々に保持し、相互に変換しない。
 */

/** 同じ ID を二重に積まない。 */
export function pushHideHistory<T>(history: readonly T[], id: T): T[] {
  if (history.includes(id)) return [...history]
  return [...history, id]
}

/** 個別復帰した ID を履歴から除く。 */
export function removeHideHistory<T>(history: readonly T[], id: T): T[] {
  if (!history.includes(id)) return [...history]
  return history.filter((entry) => entry !== id)
}

export interface TakeLastHideResult<T> {
  /** 復帰対象。履歴が空、またはすべて復帰済みなら null。 */
  id: T | null
  history: T[]
  /** すでに復帰済みで捨てた履歴の件数。 */
  dropped: number
}

/**
 * 最後の有効な ID を取り出す。個別復帰などで hidden でなくなった ID は捨てる。
 */
export function takeLastHide<T>(
  history: readonly T[],
  isHidden: (id: T) => boolean,
): TakeLastHideResult<T> {
  const next = [...history]
  let dropped = 0
  while (next.length > 0) {
    const id = next.pop() as T
    if (isHidden(id)) return { id, history: next, dropped }
    dropped += 1
  }
  return { id: null, history: next, dropped }
}
