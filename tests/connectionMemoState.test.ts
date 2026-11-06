import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseConnectionMemoJson, type ConnectionMemo } from '../src/lib/connectionMemos'
import {
  addGroup,
  assignConceptToFlow,
  assignConceptToGroup,
  conceptStateOf,
  removeGroup,
  removeRelatedConcept,
  selectedIdAfterDelete,
  setConceptState,
  setPainAnchor,
  touchMemo,
} from '../src/lib/connectionMemoState'

const memoDir = path.join(process.cwd(), 'public', 'memos')

function memo(name: string): ConnectionMemo {
  return parseConnectionMemoJson(readFileSync(path.join(memoDir, name), 'utf8')).memos[0]
}

describe('編集状態の整合', () => {
  it('筋の削除で flow / group / tight / weak の参照を整理し、note は保持する', () => {
    const source = memo('symptom-1.json')
    const before = JSON.stringify(source)
    const next = removeRelatedConcept(source, 'FMA13399', { removedElementIds: new Set(['FJ1459M']) })
    expect(JSON.stringify(source)).toBe(before)
    expect(next.relatedConceptIds).not.toContain('FMA13399')
    expect(next.flow.find((stage) => stage.id === 'serratus-anterior')?.conceptIds).toEqual([])
    expect(next.relationship!.groups.find((group) => group.id === 'pain-region')?.conceptIds).toEqual([])
    expect(next.tightConceptIds).not.toContain('FMA13399')
    expect(next.weakConceptIds).not.toContain('FMA13399')
    expect(next.flow.find((stage) => stage.id === 'serratus-anterior')?.note).toBe(
      source.flow.find((stage) => stage.id === 'serratus-anterior')?.note,
    )
    expect(next.painPoints[0].symptom).toBe(source.painPoints[0].symptom)
  })

  it('痛み anchor の ELEMENT が消えたら anchor を null にし、症状文は維持する', () => {
    const source = memo('symptom-1.json')
    source.painPoints[0].anchor = {
      elementId: 'FJ1459M',
      localPosition: [10, 20, 30],
      localNormal: [0, 0, 1],
    }
    const next = removeRelatedConcept(source, 'FMA13399', { removedElementIds: new Set(['FJ1459M']) })
    expect(next.painPoints[0].anchor).toBeNull()
    expect(next.painPoints[0].symptom).toBe(source.painPoints[0].symptom)
  })

  it('group 削除で接続する relation だけを削除する', () => {
    const source = memo('symptom-1.json')
    const next = removeGroup(source, 'tight-shin')
    expect(next.relationship!.groups.some((group) => group.id === 'tight-shin')).toBe(false)
    expect(next.relationship!.relations.some((relation) => relation.fromGroupId === 'tight-shin')).toBe(
      false,
    )
    expect(next.relationship!.relations.length).toBe(source.relationship!.relations.length - 1)
    expect(next.relationship!.groups.length).toBe(source.relationship!.groups.length - 1)
  })

  it('状態指定は relatedConceptIds を補完し、両状態を保持する', () => {
    const source = memo('symptom-1.json')
    const tight = setConceptState(source, 'FMA13399', 'both')
    expect(conceptStateOf(tight, 'FMA13399')).toBe('both')
    expect(tight.relatedConceptIds).toContain('FMA13399')
    expect(tight.tightConceptIds).toContain('FMA13399')
    expect(tight.weakConceptIds).toContain('FMA13399')
    expect(conceptStateOf(source, 'FMA13399')).toBe('none')
  })

  it('flow / group へ筋を割り当てると relatedConceptIds にも追加する', () => {
    const source = memo('symptom-1.json')
    const flow = assignConceptToFlow(source, 'rhomboids', 'FMA13382')
    expect(flow.relatedConceptIds).toContain('FMA13382')
    expect(flow.flow.find((stage) => stage.id === 'rhomboids')?.conceptIds).toContain('FMA13382')

    const withGroup = addGroup(source, { id: 'new-group', label: '新しいグループ' })
    const grouped = assignConceptToGroup(withGroup, 'new-group', 'FMA13382')
    expect(grouped.relationship!.groups.find((group) => group.id === 'new-group')?.conceptIds).toContain(
      'FMA13382',
    )
  })

  it('痛み anchor の設定はコピーを作り、元メモを変更しない', () => {
    const source = memo('symptom-1.json')
    const next = setPainAnchor(source, 'left-serratus-region', {
      elementId: 'FJ1459M',
      localPosition: [1, 2, 3],
      localNormal: [0, 1, 0],
    })
    expect(source.painPoints[0].anchor).toBeNull()
    expect(next.painPoints[0].anchor?.elementId).toBe('FJ1459M')
  })

  it('updatedAt は編集関数で自動変更せず、明示 touch のみ変更する', () => {
    const source = memo('symptom-1.json')
    const edited = setConceptState(source, 'FMA13399', 'tight')
    expect(edited.updatedAt).toBe(source.updatedAt)
    const touched = touchMemo(edited, '2026-11-08T00:00:00+09:00')
    expect(touched.updatedAt).toBe('2026-11-08T00:00:00+09:00')
  })

  it('削除後の選択は次のメモ、末尾なら直前、全削除なら null', () => {
    const a = { ...memo('symptom-1.json'), id: 'a' }
    const b = { ...memo('symptom-2.json'), id: 'b' }
    expect(selectedIdAfterDelete([a, b], 'a', 'a')).toBe('b')
    expect(selectedIdAfterDelete([a, b], 'b', 'b')).toBe('a')
    expect(selectedIdAfterDelete([a], 'a', 'a')).toBeNull()
  })
})
