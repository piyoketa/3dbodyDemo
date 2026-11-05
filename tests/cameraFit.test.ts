import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  computeFitTarget,
  fitDistance,
  isValidBox,
  unionBoxes,
  viewDirectionVector,
} from '../src/lib/cameraFit'

function box(min: [number, number, number], max: [number, number, number]): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max))
}

describe('unionBoxes', () => {
  it('複数の box を和集合にする', () => {
    const result = unionBoxes([box([0, 0, 0], [1, 1, 1]), box([2, 2, 2], [3, 3, 3])])
    expect(result).not.toBeNull()
    expect(result?.min.toArray()).toEqual([0, 0, 0])
    expect(result?.max.toArray()).toEqual([3, 3, 3])
  })

  it('空・非有限の box を無視する', () => {
    const empty = new THREE.Box3()
    const invalid = new THREE.Box3(
      new THREE.Vector3(Number.NaN, 0, 0),
      new THREE.Vector3(1, 1, 1),
    )
    expect(unionBoxes([empty, invalid])).toBeNull()
    const result = unionBoxes([empty, invalid, box([1, 1, 1], [2, 2, 2])])
    expect(result?.min.toArray()).toEqual([1, 1, 1])
  })

  it('有効な box が無ければ null', () => {
    expect(unionBoxes([])).toBeNull()
  })

  it('isValidBox は非有限値を拒否する', () => {
    expect(isValidBox(box([0, 0, 0], [1, 1, 1]))).toBe(true)
    expect(
      isValidBox(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Infinity, 1, 1))),
    ).toBe(false)
  })
})

describe('fitDistance', () => {
  it('半径と画角から正の距離を返す', () => {
    const distance = fitDistance(100, 40, 1.5)
    expect(Number.isFinite(distance)).toBe(true)
    expect(distance).toBeGreaterThan(200)
  })

  it('縦長（aspect 小）ほど距離が伸びる', () => {
    const wide = fitDistance(100, 40, 2)
    const narrow = fitDistance(100, 40, 0.4)
    expect(narrow).toBeGreaterThan(wide)
  })

  it('不正な入力では 0 を返す', () => {
    expect(fitDistance(0, 40, 1)).toBe(0)
    expect(fitDistance(Number.NaN, 40, 1)).toBe(0)
  })
})

describe('computeFitTarget', () => {
  it('中心と半径・距離を計算する', () => {
    const target = computeFitTarget(box([-10, -10, -10], [10, 10, 10]), 40, 1.5)
    expect(target?.center.toArray()).toEqual([0, 0, 0])
    expect(target?.radius).toBeCloseTo(Math.sqrt(300))
    expect(target?.distance).toBeGreaterThan(target?.radius ?? 0)
  })

  it('空の box では null', () => {
    expect(computeFitTarget(new THREE.Box3(), 40, 1.5)).toBeNull()
  })
})

describe('viewDirectionVector', () => {
  it('前後の向きと現在方向を返す', () => {
    expect(viewDirectionVector('front').toArray()).toEqual([0, 0, 1])
    expect(viewDirectionVector('back').toArray()).toEqual([0, 0, -1])
    expect(viewDirectionVector('left').toArray()).toEqual([1, 0, 0])
    expect(viewDirectionVector('right').toArray()).toEqual([-1, 0, 0])
    expect(viewDirectionVector('current', new THREE.Vector3(0, 0, 2)).toArray()).toEqual([0, 0, 1])
  })
})
