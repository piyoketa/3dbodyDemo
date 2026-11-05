import { describe, expect, it } from 'vitest'
import { pushHideHistory, removeHideHistory, takeLastHide } from '../src/lib/hideHistory'

describe('非表示履歴', () => {
  it('同じ ID を二重に積まない', () => {
    const first = pushHideHistory<number>([], 3)
    expect(first).toEqual([3])
    const again = pushHideHistory(first, 3)
    expect(again).toEqual([3])
    expect(again).not.toBe(first)
  })

  it('追加順を保ち、末尾が最新になる', () => {
    expect(pushHideHistory(pushHideHistory(pushHideHistory<number>([], 2), 5), 1)).toEqual([
      2, 5, 1,
    ])
  })

  it('個別復帰した ID を履歴から除く', () => {
    expect(removeHideHistory([2, 5, 1], 5)).toEqual([2, 1])
    expect(removeHideHistory([2, 5, 1], 9)).toEqual([2, 5, 1])
  })
})

describe('1つ戻す', () => {
  it('最後の有効な ID だけを取り出す', () => {
    const result = takeLastHide(['A', 'B', 'C'], (id) => id !== 'C')
    expect(result.id).toBe('B')
    expect(result.history).toEqual(['A'])
    expect(result.dropped).toBe(1)
  })

  it('復帰済みの履歴だけが残っていれば null を返し履歴を空にする', () => {
    const result = takeLastHide(['A', 'B'], () => false)
    expect(result.id).toBeNull()
    expect(result.history).toEqual([])
    expect(result.dropped).toBe(2)
  })

  it('空の履歴では null を返す', () => {
    expect(takeLastHide<number>([], () => true)).toEqual({
      id: null,
      history: [],
      dropped: 0,
    })
  })
})
