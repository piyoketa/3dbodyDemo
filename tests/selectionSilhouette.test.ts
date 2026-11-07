import { describe, expect, it } from 'vitest'
import { buildSelectionOutlineMask, maskBounds } from '../src/lib/selectionSilhouette'

function makeMask(width: number, height: number, inside: (x: number, y: number) => boolean): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) if (inside(x, y)) mask[y * width + x] = 1
  }
  return mask
}

function count(mask: Uint8Array): number {
  let total = 0
  for (const value of mask) if (value) total += 1
  return total
}

describe('選択部位の外周マスク', () => {
  it('空マスクでは何も描かない', () => {
    const mask = new Uint8Array(16 * 16)
    const band = buildSelectionOutlineMask(mask, 16, 16, { radiusPx: 2 })
    expect(count(band)).toBe(0)
    expect(maskBounds(band, 16, 16)).toBeNull()
  })

  it('塗りつぶし矩形では外側だけが帯になり、内側は塗られない', () => {
    const size = 40
    const mask = makeMask(size, size, (x, y) => x >= 8 && x < 32 && y >= 8 && y < 32)
    const band = buildSelectionOutlineMask(mask, size, size, { radiusPx: 2 })
    expect(band[20 * size + 20]).toBe(0)
    expect(band[8 * size + 20]).toBe(255)
    expect(band[20 * size + 8]).toBe(255)
  })

  it('内部穴の縁には帯を作らない', () => {
    const size = 60
    // 太いリング（穴は外側とつながっていない）
    const mask = makeMask(size, size, (x, y) => {
      const outer = x >= 6 && x < 54 && y >= 6 && y < 54
      const hole = x >= 24 && x < 36 && y >= 24 && y < 36
      return outer && !hole
    })
    const band = buildSelectionOutlineMask(mask, size, size, { radiusPx: 2 })
    // 穴のすぐ外側（リング内側の縁）は、外側背景から遠いので線にしない。
    expect(band[25 * size + 23]).toBe(0)
    expect(band[24 * size + 30]).toBe(0)
    // 外形には線が付く。
    expect(band[6 * size + 30]).toBe(255)
    expect(band[30 * size + 6]).toBe(255)
  })

  it('離れた島はそれぞれの外周だけを持ち、間を結ばない', () => {
    const size = 60
    const mask = makeMask(size, size, (x, y) => {
      const left = x >= 4 && x < 18 && y >= 20 && y < 40
      const right = x >= 40 && x < 54 && y >= 20 && y < 40
      return left || right
    })
    const band = buildSelectionOutlineMask(mask, size, size, { radiusPx: 2 })
    for (let x = 20; x < 38; x += 1) {
      for (let y = 24; y < 36; y += 1) expect(band[y * size + x]).toBe(0)
    }
    expect(band[30 * size + 4]).toBe(255)
    expect(band[30 * size + 53]).toBe(255)
  })

  it('重なったパーツの内部境界には線を付けない（入力は union 済み）', () => {
    const size = 60
    // 2 つの矩形の union。x=30 の境界は選択内部。
    const mask = makeMask(size, size, (x, y) => {
      const a = x >= 10 && x < 30 && y >= 10 && y < 50
      const b = x >= 28 && x < 50 && y >= 10 && y < 50
      return a || b
    })
    const band = buildSelectionOutlineMask(mask, size, size, { radiusPx: 2 })
    for (let y = 14; y < 46; y += 1) expect(band[y * size + 30]).toBe(0)
    expect(band[30 * size + 10]).toBe(255)
    expect(band[30 * size + 49]).toBe(255)
  })

  it('外へ開いた大きな凹みは形状として残す', () => {
    const size = 80
    const mask = makeMask(size, size, (x, y) => {
      const outer = x >= 10 && x < 70 && y >= 10 && y < 70
      const notch = x >= 34 && x < 46
      return outer && !notch
    })
    const band = buildSelectionOutlineMask(mask, size, size, { radiusPx: 2 })
    // 凹みの内側の壁にも帯が付く（外側背景と接しているため）。
    expect(band[40 * size + 33]).toBe(255)
    expect(band[40 * size + 46]).toBe(255)
    // 凹みの中央（背景）には描かない。
    expect(band[40 * size + 40]).toBe(0)
  })

  it('画面端まで届く選択でも例外なく外周を返す', () => {
    const size = 32
    const mask = makeMask(size, size, (x, y) => x < 20 && y < 20)
    const band = buildSelectionOutlineMask(mask, size, size, { radiusPx: 1 })
    expect(count(band)).toBeGreaterThan(0)
    // crop は常に余白付きで切り出すため、端に接する辺は外側背景とみなさない。
    expect(band[0]).toBe(0)
    expect(band[19]).toBe(255)
    expect(band[size * size - 1]).toBe(0)
    const bounds = maskBounds(band, size, size)
    expect(bounds).not.toBeNull()
    expect(bounds!.maxX).toBe(19)
    expect(bounds!.maxY).toBe(19)
  })

  it('1 ピクセル幅の帯は外側だけに立ち、半径を広げても内側へ広がらない', () => {
    const size = 40
    const mask = makeMask(size, size, (x, y) => x >= 10 && x < 30 && y >= 10 && y < 30)
    const thin = buildSelectionOutlineMask(mask, size, size, { radiusPx: 1 })
    const thick = buildSelectionOutlineMask(mask, size, size, { radiusPx: 3 })
    expect(count(thick)).toBeGreaterThan(count(thin))
    expect(thin[15 * size + 15]).toBe(0)
    expect(thick[15 * size + 15]).toBe(0)
  })
})
