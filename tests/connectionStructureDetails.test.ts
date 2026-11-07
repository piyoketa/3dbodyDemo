import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { AtlasCatalog } from '../src/lib/anatomyModels'
import { parseSupplementalCatalog, mergeSupplementalCatalog } from '../src/lib/supplementalAnatomy'
import { parseConnectionMemoJson, type ConnectionMemo } from '../src/lib/connectionMemos'
import {
  STRUCTURE_DESCRIPTION_MISSING,
  parseStructureDescriptions,
  resolveSelectedStructures,
  structureDescriptionFor,
} from '../src/lib/connectionStructureDetails'

const root = process.cwd()
const json = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))
const base = json('public/atlas/catalog.json') as AtlasCatalog
const catalog = mergeSupplementalCatalog(base, parseSupplementalCatalog(json('public/models/z-anatomy/catalog.json')))
const bundled = ['symptom-1.json', 'symptom-2.json', 'upper-crossed-syndrome.json'].map((file) =>
  parseConnectionMemoJson(readFileSync(path.join(root, 'public/memos', file), 'utf8')),
)
const memos: ConnectionMemo[] = bundled.flatMap((file) => file.memos)
const allConceptIds = [...new Set(memos.flatMap((memo) => memo.relatedConceptIds))]

describe('選択中部位の基本解説', () => {
  it('同梱メモの全 relatedConceptIds が実在 ID として基本解説へ対応する', () => {
    expect(allConceptIds.length).toBeGreaterThan(40)
    for (const conceptId of allConceptIds) {
      expect(catalog.concepts[conceptId], conceptId).toBeDefined()
      expect(structureDescriptionFor(conceptId), conceptId).not.toBeNull()
    }
  })

  it('すべての解説に要約と出典 URL があり、共有キーの参照先が存在する', () => {
    const raw = json('src/data/connectionStructureDescriptions.json')
    const file = parseStructureDescriptions(raw)
    for (const [key, entry] of Object.entries(file.entries)) {
      expect(entry.summary.length, key).toBeGreaterThan(10)
      expect(entry.references.length, key).toBeGreaterThan(0)
      for (const reference of entry.references) {
        expect(reference.url.startsWith('https://'), key).toBe(true)
      }
    }
    expect(() => parseStructureDescriptions({ schemaVersion: 2 })).toThrow()
    expect(() =>
      parseStructureDescriptions({
        schemaVersion: 1,
        entries: {},
        conceptToEntry: { FMA1: 'missing' },
      }),
    ).toThrow(/参照先/)
  })

  it('大腿二頭筋の長頭と短頭を区別し、短頭を坐骨起始と書かない', () => {
    const long = structureDescriptionFor('FMA45888')
    const short = structureDescriptionFor('FMA45891')
    expect(long).not.toBeNull()
    expect(short).not.toBeNull()
    expect(long!.attachments?.origin).toContain('坐骨結節')
    expect(short!.attachments?.origin ?? '').not.toContain('坐骨結節')
    expect(short!.attachments?.origin).toContain('大腿骨')
    expect(short!.summary).not.toBe(long!.summary)
  })

  it('僧帽筋の上部（下行部）と下部（上行部）を別の解説にする', () => {
    const descending = structureDescriptionFor('FMA33586')
    const ascending = structureDescriptionFor('FMA33581')
    expect(descending).not.toBeNull()
    expect(ascending).not.toBeNull()
    expect(descending!.summary).not.toBe(ascending!.summary)
  })

  it('脊柱起立筋の各部を別エントリに分ける', () => {
    const ids = ['FMA22741', 'FMA22743', 'FMA22745', 'FMA22753', 'FMA22756', 'FMA22758', 'FMA22780']
    const summaries = ids.map((id) => structureDescriptionFor(id)?.summary)
    expect(new Set(summaries).size).toBe(ids.length)
  })

  it('未登録 ID は未登録と明示し、別の筋の説明を流用しない', () => {
    const unknown = resolveSelectedStructures(['FMA_UNKNOWN'], catalog, memos[0])
    expect(unknown).toEqual([])
    expect(structureDescriptionFor('FMA_UNKNOWN')).toBeNull()
    expect(STRUCTURE_DESCRIPTION_MISSING).toContain('未登録')
  })

  it('カタログの名前・側・組織種別とメモ内の状態を統合する', () => {
    const memo = memos.find((entry) => entry.id === 'symptom-2-left-back-extension-pain')!
    const [structure] = resolveSelectedStructures(['ZA_SACROTUBEROUS_LIGAMENT_R'], catalog, memo)
    expect(structure.name).toContain('仙結節靭帯')
    expect(structure.sideLabel).toBe('右')
    expect(structure.tissueLabel).toBe('靭帯')
    expect(structure.description?.attachments?.insertion).toContain('坐骨結節')
    expect(['関連', '硬い', '弱い', '硬い＋弱い']).toContain(structure.stateLabel)
  })

  it('「このメモでの位置づけ」は基本解説と分離して返す', () => {
    const memo = memos.find((entry) => entry.id === 'upper-crossed-syndrome-reference')!
    const [structure] = resolveSelectedStructures(['FMA33586'], catalog, memo)
    expect(structure.description?.summary).not.toContain(memo.pathwayExplanation.slice(0, 12))
    expect(structure.memo.group || structure.memo.flow).not.toBeNull()
  })

  it('同じ部位を複数指定しても 1 件にまとめる', () => {
    const result = resolveSelectedStructures(['FMA33586', 'FMA33586'], catalog, memos[0])
    expect(result).toHaveLength(1)
  })
})
