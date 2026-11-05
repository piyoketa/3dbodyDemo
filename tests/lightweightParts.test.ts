import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  PART_LABEL_SCALE,
  PREVIEW_FOCUS_PART_IDS,
  applyCatalogNames,
  buildPartIndexTable,
  buildTriangleLabels,
  countTrianglesByLabel,
  decodePartLabel,
  extractPartIndex,
  filterParts,
  inspectLabels,
  parsePreviewManifest,
  partLabelAt,
  unionPartBounds,
  type PartLabelAttribute,
  type PreviewPart,
} from '../src/lib/lightweightParts'

const root = process.cwd()
const partsPath = path.join(root, 'public', 'models', 'preview-rsu', 'parts.json')

function rawManifest() {
  return {
    source: {
      name: 'BodyParts3D 4.0',
      attribution: 'BodyParts3D, © The Database Center for Life Science',
      url: 'https://example.invalid',
      licence: 'CC BY 4.0',
    },
    frame: { name: 'frame', scene: 'scene', fromSource: 'from', note: 'note' },
    layers: {
      muscles: {
        parts: [
          { id: 'a', name: 'A', group: 'muscle', side: 'L', fma: 'FMA1', min: [0, 0, 0], max: [1, 1, 1] },
          { id: 'b', name: 'B', group: 'muscle', side: 'R', fma: 'FMA2', min: [-1, -1, -1], max: [0, 0, 0] },
        ],
      },
      skin: {
        parts: [{ id: 'skin', name: 'Skin', group: 'skin', side: 'M', min: [0, 0, 0], max: [2, 2, 2] }],
      },
    },
  }
}

function attribute(values: number[], normalized = true): PartLabelAttribute {
  return {
    count: values.length,
    normalized,
    getX: (index: number) => values[index],
  }
}

describe('parts.json の検証', () => {
  it('配列位置をラベルとして採用する', () => {
    const manifest = parsePreviewManifest(rawManifest())
    expect(manifest.layers.muscles.parts.map((part) => part.label)).toEqual([0, 1])
    expect(manifest.layers.muscles.parts[1].fma).toBe('FMA2')
    expect(manifest.layers.skin.parts).toHaveLength(1)
  })

  it('壊れた入力を拒否する', () => {
    const missing = rawManifest()
    expect(() => parsePreviewManifest({ ...missing, layers: { muscles: { parts: [] } } })).toThrow()

    const duplicate = rawManifest()
    duplicate.layers.muscles.parts[1].id = 'a'
    expect(() => parsePreviewManifest(duplicate)).toThrow(/重複/)

    const inverted = rawManifest()
    inverted.layers.muscles.parts[0].min = [2, 2, 2]
    inverted.layers.muscles.parts[0].max = [1, 1, 1]
    expect(() => parsePreviewManifest(inverted)).toThrow(/min\/max/)

    const broken = rawManifest()
    ;(broken.layers.muscles.parts[0] as Record<string, unknown>).min = [0, Number.NaN, 0]
    expect(() => parsePreviewManifest(broken)).toThrow()
  })
})

describe('部位ラベルの解決', () => {
  it('normalized ushort を配列位置へ戻す', () => {
    expect(PART_LABEL_SCALE).toBe(65535)
    expect(decodePartLabel(0)).toBe(0)
    expect(decodePartLabel(439 / 65535)).toBe(439)
    expect(decodePartLabel(1)).toBe(65535)
    expect(decodePartLabel(439, false)).toBe(439)
    expect(decodePartLabel(Number.NaN)).toBe(-1)
  })

  it('範囲外の頂点は -1 を返す', () => {
    const labels = attribute([0, 1 / 65535])
    expect(partLabelAt(labels, 1)).toBe(1)
    expect(partLabelAt(labels, 2)).toBe(-1)
    expect(partLabelAt(labels, -1)).toBe(-1)
  })

  it('三角形ごとのラベルを作り、不一致を数える', () => {
    const index = [0, 1, 2, 0, 1, 2, 3, 4, 5]
    const labels = attribute([0, 0, 0, 1, 1, 2].map((value) => value / 65535))
    const { triangleLabels, mismatchedTriangles } = buildTriangleLabels(index, labels)
    expect([...triangleLabels]).toEqual([0, 0, 1])
    expect(mismatchedTriangles).toBe(1)
    expect(inspectLabels(triangleLabels)).toEqual({ min: 0, max: 1, distinct: 2 })
    expect([...countTrianglesByLabel(triangleLabels)]).toEqual([
      [0, 2],
      [1, 1],
    ])
  })

  it('指定部位の三角形だけを取り出す', () => {
    const index = [0, 1, 2, 3, 4, 5, 6, 7, 8]
    const triangleLabels = [0, 1, 0]
    expect([...extractPartIndex(index, triangleLabels, 0)]).toEqual([0, 1, 2, 6, 7, 8])
    expect([...extractPartIndex(index, triangleLabels, 1)]).toEqual([3, 4, 5])
    expect(extractPartIndex(index, triangleLabels, 9)).toHaveLength(0)
  })

  it('ラベルごとの index 表を一度で作り、単一部位の抽出と一致する', () => {
    const index = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    const triangleLabels = [0, 1, 2, 0]
    const table = buildPartIndexTable(index, triangleLabels)
    expect([...table.keys()].sort()).toEqual([0, 1, 2])
    for (const label of [0, 1, 2]) {
      expect([...table.get(label)!]).toEqual([...extractPartIndex(index, triangleLabels, label)])
    }
    expect(table.get(0)!.length + table.get(1)!.length + table.get(2)!.length).toBe(index.length)
  })
})

describe('部位メタデータの補助', () => {
  const parts = parsePreviewManifest(rawManifest()).layers.muscles.parts

  it('FMA が一致した部位だけ日本語名を補完する', () => {
    const named = applyCatalogNames(parts, { FMA1: { japaneseName: 'A筋' } })
    expect(named[0].japaneseName).toBe('A筋')
    expect(named[0].catalogConceptId).toBe('FMA1')
    expect(named[1].japaneseName).toBeUndefined()
    expect(named[1].name).toBe('B')
  })

  it('英語名・FMA・日本語名で絞り込める', () => {
    const named = applyCatalogNames(parts, { FMA2: { japaneseName: 'B筋' } })
    expect(filterParts(named, 'b筋').map((part) => part.id)).toEqual(['b'])
    expect(filterParts(named, 'fma1').map((part) => part.id)).toEqual(['a'])
    expect(filterParts(named, '  ').map((part) => part.id)).toEqual(['a', 'b'])
  })

  it('bounds をまとめる', () => {
    expect(unionPartBounds(parts)).toEqual({ min: [-1, -1, -1], max: [1, 1, 1] })
    expect(unionPartBounds([])).toBeNull()
  })
})

describe('配布 parts.json の実データ', () => {
  const manifest = parsePreviewManifest(JSON.parse(readFileSync(partsPath, 'utf8')))
  const muscles = manifest.layers.muscles.parts

  it('440 部位が連続したラベルで並ぶ', () => {
    expect(muscles).toHaveLength(440)
    expect(muscles.every((part, index) => part.label === index)).toBe(true)
    expect(new Set(muscles.map((part) => part.id)).size).toBe(440)
    expect(muscles.every((part) => part.fma !== null)).toBe(true)
  })

  it('確認対象の小胸筋・斜角筋が id と FMA 付きで存在する', () => {
    for (const id of PREVIEW_FOCUS_PART_IDS) {
      const part = muscles.find((entry) => entry.id === id)
      expect(part, id).toBeDefined()
      expect(part?.fma).toMatch(/^FMA\d+$/)
    }
    expect(muscles.find((part) => part.id === 'left-pectoralis-minor')?.fma).toBe('FMA13376')
    expect(muscles.find((part) => part.id === 'left-scalenus-anterior')?.fma).toBe('FMA13393')
  })

  it('全身 bounds が人体スケールに収まる', () => {
    const bounds = unionPartBounds(muscles)
    expect(bounds).not.toBeNull()
    if (!bounds) return
    const height = bounds.max[1] - bounds.min[1]
    expect(height).toBeGreaterThan(1400)
    expect(height).toBeLessThan(1800)
  })
})

describe('配布 GLB の実体', () => {
  it('筋肉と皮膚が glTF 2.0 バイナリとして存在する', () => {
    for (const name of ['muscles.m.glb', 'skin.m.glb']) {
      const buffer = readFileSync(path.join(root, 'public', 'models', 'preview-rsu', name))
      expect(buffer.toString('ascii', 0, 4), name).toBe('glTF')
      expect(buffer.readUInt32LE(4), name).toBe(2)
      expect(buffer.readUInt32LE(8), name).toBe(buffer.length)
    }
  })
})
