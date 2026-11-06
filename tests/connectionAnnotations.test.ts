import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  annotationSignature,
  layoutAnnotations,
  projectWorldPoint,
  sourceNormalToWorld,
  sourceToWorld,
  worldNormalToSource,
  worldToSource,
  type AnnotationEntry,
} from '../src/lib/connectionAnnotations'

function makeCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(40, 800 / 600, 1, 10000)
  camera.position.set(0, 0, 100)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  return camera
}

function entry(id: string, x: number, y: number): AnnotationEntry & {
  projected: ReturnType<typeof projectWorldPoint>
} {
  return {
    id,
    kind: 'label',
    text: id,
    anchor: { x, y },
    projected: { x, y, visible: true, behind: false },
  }
}

describe('関係性メモの座標・ラベル配置', () => {
  it('元OBJ座標とworldを往復し、左右を反転しない', () => {
    const source: [number, number, number] = [120, -30, 80]
    const world = sourceToWorld(source)
    expect(world).toEqual([120, 80, 30])
    expect(worldToSource(world)).toEqual(source)
    expect(sourceToWorld([-50, 0, 0])[0]).toBe(-50)

    const normal = sourceNormalToWorld([0, 1, 0])
    expect(normal).toEqual([0, 0, -1])
    expect(worldNormalToSource(normal)).toEqual([0, 1, 0])
  })

  it('カメラ前方は中央へ投影し、カメラ後方は behind とする', () => {
    const camera = makeCamera()
    const center = projectWorldPoint([0, 0, 0], camera, 800, 600)
    expect(center.behind).toBe(false)
    expect(center.x).toBeCloseTo(400, 3)
    expect(center.y).toBeCloseTo(300, 3)

    const behind = projectWorldPoint([0, 0, 200], camera, 800, 600)
    expect(behind.behind).toBe(true)
    expect(behind.visible).toBe(false)
  })

  it('同じ側のラベルを縦にずらし、画面外は非表示にする', () => {
    const items = layoutAnnotations(
      [entry('a', 100, 300), entry('b', 110, 302), entry('c', 700, 300), entry('d', 900, 300)],
      { width: 800, height: 600 },
    )
    const left = items.filter((item) => item.side === 'left' && item.visible)
    const right = items.filter((item) => item.side === 'right' && item.visible)
    expect(left.map((item) => item.id)).toEqual(['a', 'b'])
    expect(right.map((item) => item.id)).toEqual(['c'])
    expect(left[1].labelY - left[0].labelY).toBeGreaterThanOrEqual(28)
    const outside = items.find((item) => item.id === 'd')
    expect(outside?.visible).toBe(false)
  })

  it('同一配置のシグネチャは同じで、移動すると変わる', () => {
    const first = layoutAnnotations([entry('a', 100, 300)], { width: 800, height: 600 })
    const second = layoutAnnotations([entry('a', 100, 300)], { width: 800, height: 600 })
    expect(annotationSignature(first)).toBe(annotationSignature(second))
    const moved = layoutAnnotations([entry('a', 120, 330)], { width: 800, height: 600 })
    expect(annotationSignature(moved)).not.toBe(annotationSignature(first))
  })
})
