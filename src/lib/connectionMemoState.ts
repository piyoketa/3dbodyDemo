/**
 * 関係性メモ編集の純粋関数。
 *
 * 入力のメモを変更せず、新しいメモを返す。ID の整合（relatedConceptIds と
 * flow / group / tight / weak の参照）を保ち、筋やグループの削除時に参照を整理する。
 * 文章・note・未知フィールドは変更しない。
 */
import {
  cloneMemo,
  resolveMemoRelationship,
  type ConnectionMemo,
  type MemoCamera,
  type PainAnchor,
  type Vec3Tuple,
} from './connectionMemos'

export type ConceptState = 'none' | 'tight' | 'weak' | 'both'

export function setMemoCamera(memo: ConnectionMemo, camera: MemoCamera): ConnectionMemo {
  return {
    ...cloneMemo(memo),
    camera: { ...camera, position: [...camera.position] as Vec3Tuple, target: [...camera.target] as Vec3Tuple },
  }
}

export function touchMemo(memo: ConnectionMemo, isoNow: string): ConnectionMemo {
  return { ...cloneMemo(memo), updatedAt: isoNow }
}

export function conceptStateOf(memo: ConnectionMemo, conceptId: string): ConceptState {
  const tight = memo.tightConceptIds.includes(conceptId)
  const weak = memo.weakConceptIds.includes(conceptId)
  if (tight && weak) return 'both'
  if (tight) return 'tight'
  if (weak) return 'weak'
  return 'none'
}

export function setConceptState(
  memo: ConnectionMemo,
  conceptId: string,
  state: ConceptState,
): ConnectionMemo {
  const next = cloneMemo(memo)
  if (!next.relatedConceptIds.includes(conceptId)) next.relatedConceptIds = [...next.relatedConceptIds, conceptId]
  next.tightConceptIds = next.tightConceptIds.filter((id) => id !== conceptId)
  next.weakConceptIds = next.weakConceptIds.filter((id) => id !== conceptId)
  if (state === 'tight' || state === 'both') next.tightConceptIds.push(conceptId)
  if (state === 'weak' || state === 'both') next.weakConceptIds.push(conceptId)
  return next
}

export function addRelatedConcept(memo: ConnectionMemo, conceptId: string): ConnectionMemo {
  if (memo.relatedConceptIds.includes(conceptId)) return memo
  const next = cloneMemo(memo)
  next.relatedConceptIds = [...next.relatedConceptIds, conceptId]
  return next
}

/** 筋を関連から外し、flow / group / 状態 / 痛み anchor の参照も整理する。 */
export function removeRelatedConcept(
  memo: ConnectionMemo,
  conceptId: string,
  options?: { removedElementIds?: ReadonlySet<string> },
): ConnectionMemo {
  if (!memo.relatedConceptIds.includes(conceptId)) return memo
  const next = cloneMemo(memo)
  next.relatedConceptIds = next.relatedConceptIds.filter((id) => id !== conceptId)
  next.tightConceptIds = next.tightConceptIds.filter((id) => id !== conceptId)
  next.weakConceptIds = next.weakConceptIds.filter((id) => id !== conceptId)
  next.flow = next.flow.map((stage) => ({
    ...stage,
    conceptIds: stage.conceptIds.filter((id) => id !== conceptId),
  }))
  const relationship = resolveMemoRelationship(next)
  relationship.groups = relationship.groups.map((group) => ({
    ...group,
    conceptIds: group.conceptIds.filter((id) => id !== conceptId),
  }))
  next.relationship = relationship
  const removedElementIds = options?.removedElementIds
  if (removedElementIds && removedElementIds.size > 0) {
    next.painPoints = next.painPoints.map((pain) =>
      pain.anchor && removedElementIds.has(pain.anchor.elementId)
        ? { ...pain, anchor: null }
        : pain,
    )
  }
  return next
}

export function addGroup(memo: ConnectionMemo, group: { id: string; label: string }): ConnectionMemo {
  const next = cloneMemo(memo)
  const relationship = resolveMemoRelationship(next)
  relationship.groups = [
    ...relationship.groups,
    { id: group.id, label: group.label, conceptIds: [], note: '' },
  ]
  next.relationship = relationship
  return next
}

/** グループ削除時はその端点を持つ関係も削除する。 */
export function removeGroup(memo: ConnectionMemo, groupId: string): ConnectionMemo {
  const next = cloneMemo(memo)
  const relationship = resolveMemoRelationship(next)
  const groups = relationship.groups.filter((group) => group.id !== groupId)
  if (groups.length === relationship.groups.length) return memo
  relationship.groups = groups
  relationship.relations = relationship.relations.filter(
    (relation) => relation.fromGroupId !== groupId && relation.toGroupId !== groupId,
  )
  next.relationship = relationship
  return next
}

export function assignConceptToGroup(
  memo: ConnectionMemo,
  groupId: string,
  conceptId: string,
): ConnectionMemo {
  const next = addRelatedConcept(memo, conceptId)
  const relationship = resolveMemoRelationship(next)
  const group = relationship.groups.find((entry) => entry.id === groupId)
  if (!group) return next
  if (!group.conceptIds.includes(conceptId)) group.conceptIds = [...group.conceptIds, conceptId]
  next.relationship = relationship
  return next
}

export function removeConceptFromGroup(
  memo: ConnectionMemo,
  groupId: string,
  conceptId: string,
): ConnectionMemo {
  const next = cloneMemo(memo)
  const relationship = resolveMemoRelationship(next)
  const group = relationship.groups.find((entry) => entry.id === groupId)
  if (!group) return memo
  group.conceptIds = group.conceptIds.filter((id) => id !== conceptId)
  next.relationship = relationship
  return next
}

export function assignConceptToFlow(
  memo: ConnectionMemo,
  flowId: string,
  conceptId: string,
): ConnectionMemo {
  const next = addRelatedConcept(memo, conceptId)
  const stage = next.flow.find((entry) => entry.id === flowId)
  if (!stage) return next
  if (!stage.conceptIds.includes(conceptId)) stage.conceptIds = [...stage.conceptIds, conceptId]
  return next
}

export function removeConceptFromFlow(
  memo: ConnectionMemo,
  flowId: string,
  conceptId: string,
): ConnectionMemo {
  const next = cloneMemo(memo)
  const stage = next.flow.find((entry) => entry.id === flowId)
  if (!stage) return memo
  stage.conceptIds = stage.conceptIds.filter((id) => id !== conceptId)
  return next
}

export function addFlowStage(memo: ConnectionMemo, stage: { id: string; label: string }): ConnectionMemo {
  const next = cloneMemo(memo)
  next.flow = [...next.flow, { id: stage.id, label: stage.label, conceptIds: [], note: '' }]
  return next
}

export function removeFlowStage(memo: ConnectionMemo, flowId: string): ConnectionMemo {
  const next = cloneMemo(memo)
  const flow = next.flow.filter((stage) => stage.id !== flowId)
  if (flow.length === next.flow.length) return memo
  next.flow = flow
  return next
}

export function moveFlowStage(memo: ConnectionMemo, flowId: string, delta: -1 | 1): ConnectionMemo {
  const index = memo.flow.findIndex((stage) => stage.id === flowId)
  if (index < 0) return memo
  const target = index + delta
  if (target < 0 || target >= memo.flow.length) return memo
  const next = cloneMemo(memo)
  const [stage] = next.flow.splice(index, 1)
  next.flow.splice(target, 0, stage)
  return next
}

export function addPainPoint(
  memo: ConnectionMemo,
  pain: { id: string; symptom: string; regionLabel: string },
): ConnectionMemo {
  const next = cloneMemo(memo)
  next.painPoints = [...next.painPoints, { ...pain, anchor: null }]
  return next
}

export function removePainPoint(memo: ConnectionMemo, painId: string): ConnectionMemo {
  const next = cloneMemo(memo)
  const painPoints = next.painPoints.filter((pain) => pain.id !== painId)
  if (painPoints.length === next.painPoints.length) return memo
  next.painPoints = painPoints
  return next
}

export function setPainAnchor(
  memo: ConnectionMemo,
  painId: string,
  anchor: PainAnchor | null,
): ConnectionMemo {
  const next = cloneMemo(memo)
  const pain = next.painPoints.find((entry) => entry.id === painId)
  if (!pain) return memo
  pain.anchor = anchor
    ? {
        elementId: anchor.elementId,
        localPosition: [...anchor.localPosition],
        localNormal: [...anchor.localNormal],
      }
    : null
  return next
}

export function replaceMemoInList(
  memos: readonly ConnectionMemo[],
  memo: ConnectionMemo,
): ConnectionMemo[] {
  const index = memos.findIndex((entry) => entry.id === memo.id)
  if (index < 0) return [...memos, memo]
  const next = [...memos]
  next[index] = memo
  return next
}

/** 削除後の選択遷移。末尾を消した場合は直前、それ以外は同じ位置の次を選ぶ。 */
export function selectedIdAfterDelete(
  memos: readonly ConnectionMemo[],
  deletedId: string,
  selectedId: string | null,
): string | null {
  if (selectedId !== deletedId) {
    return selectedId && memos.some((memo) => memo.id === selectedId) ? selectedId : memos[0]?.id ?? null
  }
  const index = memos.findIndex((memo) => memo.id === deletedId)
  const remaining = memos.filter((memo) => memo.id !== deletedId)
  if (remaining.length === 0) return null
  return remaining[Math.min(Math.max(index, 0), remaining.length - 1)]?.id ?? remaining[0].id
}

export function createLocalId(prefix: string, existing: Iterable<string>): string {
  const taken = new Set(existing)
  let counter = 1
  let id = `${prefix}-${counter}`
  while (taken.has(id)) {
    counter += 1
    id = `${prefix}-${counter}`
  }
  return id
}
