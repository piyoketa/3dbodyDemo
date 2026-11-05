import { describe, expect, it, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  PREVIEW_DETAIL_TARGET,
  compareBounds,
  findDetailTargetPart,
  isDetailTargetPart,
  loadDetailMesh,
  measureMeshBounds,
  parseObjMesh,
  transformSourceToScene,
} from '../src/lib/previewDetail'
import { parsePreviewManifest } from '../src/lib/lightweightParts'
import type { PreviewPart } from '../src/lib/lightweightParts'

const root = process.cwd()
const objPath = path.join(root, 'public', ...PREVIEW_DETAIL_TARGET.url.split('/'))
const partsPath = path.join(root, 'public', 'models', 'preview-rsu', 'parts.json')

function manifestParts(): PreviewPart[] {
  return parsePreviewManifest(JSON.parse(readFileSync(partsPath, 'utf8'))).layers.muscles.parts
}

describe('詳細対象の特定', () => {
  it('配布 parts.json に左小胸筋（FMA13376）が1件だけあり、対象判定は id と FMA の両方を要求する', () => {
    const parts = manifestParts()
    const matches = parts.filter((part) => part.fma === PREVIEW_DETAIL_TARGET.fma)
    expect(matches).toHaveLength(1)
    expect(matches[0].id).toBe(PREVIEW_DETAIL_TARGET.partId)

    const target = findDetailTargetPart(parts)
    expect(target?.label).toBeGreaterThanOrEqual(0)
    expect(isDetailTargetPart(target)).toBe(true)
  })

  it('id だけ一致して FMA が違う部位は対象にしない', () => {
    const parts = manifestParts()
    const fake = parts.find((part) => part.id === PREVIEW_DETAIL_TARGET.partId)
    expect(fake).toBeDefined()
    expect(isDetailTargetPart({ ...fake!, fma: 'FMA99999' })).toBe(false)
    expect(findDetailTargetPart([{ ...fake!, fma: 'FMA99999' }])).toBeNull()
  })
})

describe('OBJ の解析と frame 変換', () => {
  it('実 ELEMENT（FJ1456M）を読み、GLB の宣言 bounds と 5 mm 以内で一致する', () => {
    const text = readFileSync(objPath, 'utf8')
    const mesh = transformSourceToScene(parseObjMesh(text))
    expect(mesh.vertexCount).toBe(6746)
    expect(mesh.triangleCount).toBe(9468)
    expect(mesh.normals).not.toBeNull()

    const bounds = measureMeshBounds(mesh)
    expect(bounds).not.toBeNull()
    const part = findDetailTargetPart(manifestParts())
    expect(part).not.toBeNull()
    const comparison = compareBounds(bounds!, { min: part!.min, max: part!.max })
    expect(comparison.maxBoundDiffMm).toBeLessThan(5)
    // 左右・前後の向きが逆転していないこと（scene frame で左小胸筋は -X 側）。
    expect(bounds!.min[0]).toBeLessThan(0)
    expect(bounds!.max[0]).toBeLessThan(0)
  })

  it('元座標 (x=左, y=後, z=上) を scene frame (右, 上, 後) へ回転する', () => {
    const mesh = parseObjMesh(['v 10 20 30', 'v 0 0 0', 'v 1 0 0', 'f 1 2 3'].join('\n'))
    transformSourceToScene(mesh)
    expect(Array.from(mesh.positions)).toEqual([-10, 30, 20, 0, 0, 0, -1, 0, 0])
  })

  it('v/vt/vn と負の index を処理する', () => {
    const mesh = parseObjMesh(
      [
        'v 0 0 0',
        'v 1 0 0',
        'v 0 1 0',
        'vt 0 0',
        'vn 0 0 1',
        'vn 0 0 1',
        'vn 0 0 1',
        'f -3/1/1 -2/1/2 -1/1/3',
      ].join('\n'),
    )
    expect(mesh.triangleCount).toBe(1)
    expect(Array.from(mesh.index)).toEqual([0, 1, 2])
    expect(Array.from(mesh.normals ?? [])).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1])
  })

  it('空・HTML・面なし・範囲外 index をエラーにする', () => {
    expect(() => parseObjMesh('   ')).toThrow()
    expect(() => parseObjMesh('<!doctype html><html></html>')).toThrow()
    expect(() => parseObjMesh('v 0 0 0\nv 1 0 0')).toThrow()
    expect(() => parseObjMesh(['v 0 0 0', 'v 1 0 0', 'f 1 2 9'].join('\n'))).toThrow()
  })

  it('面の頂点数が4以上なら三角形へ分割する', () => {
    const mesh = parseObjMesh(
      [
        'v 0 0 0',
        'v 1 0 0',
        'v 1 1 0',
        'v 0 1 0',
        'f 1 2 3 4',
      ].join('\n'),
    )
    expect(mesh.triangleCount).toBe(2)
    expect(Array.from(mesh.index)).toEqual([0, 1, 2, 0, 2, 3])
  })
})

describe('bounds 比較', () => {
  it('中心・寸法・最大差を返す', () => {
    const comparison = compareBounds(
      { min: [0, 0, 0], max: [2, 4, 6] },
      { min: [1, 1, 1], max: [2, 3, 5] },
    )
    expect(comparison.centerOffset).toEqual([-0.5, 0, 0])
    expect(comparison.sizeDelta).toEqual([1, 2, 2])
    expect(comparison.maxBoundDiffMm).toBe(1)
  })
})

describe('詳細モデルの取得', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const objText = ['v 69.7 -173 -80.3', 'v 130 -80 -173', 'v 100 -100 -100', 'f 1 2 3'].join('\n')
  const content = readFileSync(objPath, 'utf8')

  it('取得成功時は共通 frame の bounds を返す', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(content, { status: 200 })),
    )
    const loaded = await loadDetailMesh('models/atlas/FJ1456M.obj', new AbortController().signal)
    expect(loaded.mesh.triangleCount).toBe(9468)
    expect(loaded.bounds.max[1]).toBeGreaterThan(loaded.bounds.min[1])
  })

  it('HTTP 失敗・HTML 応答・空応答をエラーにする', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    )
    await expect(
      loadDetailMesh('x.obj', new AbortController().signal),
    ).rejects.toThrow(/HTTP 404/)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html><html></html>', { status: 200 })),
    )
    await expect(loadDetailMesh('x.obj', new AbortController().signal)).rejects.toThrow()

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 200 })),
    )
    await expect(loadDetailMesh('x.obj', new AbortController().signal)).rejects.toThrow()
  })

  it('中断されたシグナルでは取得を完了しない', async () => {
    const controller = new AbortController()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')))
          }),
      ),
    )
    const pending = loadDetailMesh('x.obj', controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow(/Aborted/)
  })
})
