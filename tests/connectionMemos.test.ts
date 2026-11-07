import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  ConnectionMemoError,
  cloneMemo,
  parseConnectionMemo,
  parseConnectionMemoFile,
  parseConnectionMemoJson,
  resolveMemoRelationship,
  serializeConnectionMemoFile,
  type ConnectionMemo,
  type ConnectionMemoFile,
} from '../src/lib/connectionMemos'

const memoDir = path.join(process.cwd(), 'public', 'memos')

function readMemo(name: string): ConnectionMemoFile {
  return parseConnectionMemoJson(readFileSync(path.join(memoDir, name), 'utf8'))
}

function firstMemo(name: string): ConnectionMemo {
  return readMemo(name).memos[0]
}

describe('関係性メモの構造検証', () => {
  it('同梱3件の割当済みID・状態・痛み位置未設定を維持する', () => {
    const symptom1 = firstMemo('symptom-1.json')
    const symptom2 = firstMemo('symptom-2.json')
    const upper = firstMemo('upper-crossed-syndrome.json')

    expect(symptom1.id).toBe('symptom-1-left-serratus-pain')
    expect(symptom1.relatedConceptIds).toHaveLength(11)
    expect(symptom1.painPoints).toHaveLength(1)
    expect(symptom1.painPoints[0].anchor).toBeNull()
    expect(symptom1.tightConceptIds).toEqual(['FMA22544', 'FMA22425'])
    expect(symptom1.weakConceptIds).toEqual(['FMA13337', 'FMA13382', 'FMA13384'])
    expect(resolveMemoRelationship(symptom1).kind).toBe('sequence')

    expect(symptom2.relatedConceptIds).toHaveLength(13)
    expect(symptom2.painPoints).toHaveLength(1)
    expect(symptom2.painPoints[0].anchor).toBeNull()
    expect(symptom2.tightConceptIds).toEqual(['FMA22552', 'FMA45888', 'FMA45891'])
    expect(symptom2.weakConceptIds).toEqual([])

    expect(upper.relatedConceptIds).toHaveLength(37)
    expect(upper.painPoints).toHaveLength(0)
    expect(resolveMemoRelationship(upper).kind).toBe('pattern')
    expect(resolveMemoRelationship(upper).groups.length).toBeGreaterThan(0)
  })

  it('relationship 省略を sequence として扱い、元データへは書き足さない', () => {
    const memo = cloneMemo(firstMemo('symptom-1.json')) as Record<string, unknown>
    delete memo.relationship
    const parsed = parseConnectionMemo(memo)
    expect(parsed.relationship).toBeUndefined()
    expect(resolveMemoRelationship(parsed).kind).toBe('sequence')
    expect(resolveMemoRelationship(parsed).groups).toEqual([])
    const roundTrip = JSON.parse(serializeConnectionMemoFile({ schemaVersion: 1, memos: [parsed] }))
    expect(roundTrip.memos[0].relationship).toBeUndefined()
    expect(roundTrip.memos[0].painPoints).toHaveLength(1)
  })

  it('未知フィールド・本文・順序を往復で保持し、note の FMA を自動割当しない', () => {
    const memo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo & {
      customField?: { keep: string }
    }
    memo.customField = { keep: '保持する値' }
    // 未確定の入力も扱えることは、同梱データの割当状態とは独立して検証する。
    memo.flow[0] = { ...memo.flow[0], conceptIds: [], note: '候補 FMA22729 は未割当', extraFlow: 42 }
    memo.tightConceptIds = []
    const text = serializeConnectionMemoFile({ schemaVersion: 1, memos: [memo] })
    const parsed = parseConnectionMemoJson(text).memos[0]
    expect((parsed as typeof memo).customField).toEqual({ keep: '保持する値' })
    expect((parsed.flow[0] as { extraFlow: number }).extraFlow).toBe(42)
    expect(parsed.flow.map((stage) => stage.label)).toEqual(memo.flow.map((stage) => stage.label))
    expect(parsed.flow[0].note).toBe(memo.flow[0].note)
    expect(parsed.flow[0].conceptIds).toEqual([])
    expect(parsed.tightConceptIds).toEqual([])
  })

  it('状態・flow・group が relatedConceptIds の部分集合でない場合は構造エラー', () => {
    const memo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    memo.tightConceptIds = ['FMA999999']
    expect(() => parseConnectionMemo(memo)).toThrow(ConnectionMemoError)
    expect(() => parseConnectionMemo(memo)).toThrow(/tightConceptIds.*relatedConceptIds/)

    const flowMemo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    flowMemo.flow[0].conceptIds = ['FMA123456']
    expect(() => parseConnectionMemo(flowMemo)).toThrow(/flow\[0\]\.conceptIds/)
  })

  it('ID の重複と存在しない関係端点を拒否する', () => {
    const memo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    memo.flow[1] = { ...memo.flow[1], id: memo.flow[0].id }
    expect(() => parseConnectionMemo(memo)).toThrow(/flow\[1\]\.id.*重複/)

    const relationMemo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    relationMemo.relationship!.relations[0] = {
      ...relationMemo.relationship!.relations[0],
      toGroupId: 'missing-group',
    }
    expect(() => parseConnectionMemo(relationMemo)).toThrow(
      /relations\[0\]\.toGroupId.*存在しないグループ/,
    )

    const fileMemo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    expect(() =>
      parseConnectionMemoFile({ schemaVersion: 1, memos: [fileMemo, cloneMemo(fileMemo)] }),
    ).toThrow(/メモ ID が重複/)
  })

  it('非有限座標・ゼロ長法線・同一視点を拒否する', () => {
    const memo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    memo.camera.position = [Number.NaN, 0, 0]
    expect(() => parseConnectionMemo(memo)).toThrow(/camera\.position\[0\]/)

    const anchorMemo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    anchorMemo.painPoints[0].anchor = {
      elementId: 'FJ1459M',
      localPosition: [0, 0, 0],
      localNormal: [0, 0, 0],
    }
    expect(() => parseConnectionMemo(anchorMemo)).toThrow(/ゼロ長の法線/)

    const cameraMemo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    cameraMemo.camera.target = [...cameraMemo.camera.position]
    expect(() => parseConnectionMemo(cameraMemo)).toThrow(/視点と注視点が一致/)
  })

  it('カタログにない FMA も原文のまま保持し、解析では拒否しない', () => {
    const memo = cloneMemo(firstMemo('symptom-1.json')) as ConnectionMemo
    memo.relatedConceptIds = [...memo.relatedConceptIds, 'FMA999999']
    const parsed = parseConnectionMemo(memo)
    expect(parsed.relatedConceptIds).toContain('FMA999999')
    expect(serializeConnectionMemoFile({ schemaVersion: 1, memos: [parsed] })).toContain('FMA999999')
  })

  it('未対応 schemaVersion を拒否する', () => {
    expect(() => parseConnectionMemoFile({ schemaVersion: 2, memos: [] })).toThrow(
      /schemaVersion/,
    )
  })
})
