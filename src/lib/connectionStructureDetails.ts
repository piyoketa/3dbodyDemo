/**
 * 選択中の部位の基本解説と、現在のメモでの位置づけをまとめる resolver。
 *
 * - 一般解剖の説明は connectionStructureDescriptions.json の静的データだけを使い、
 *   実行時に外部 API や生成 AI を呼ばない。
 * - 未登録 ID は「未登録」と明示し、別の筋の説明を名前の部分一致で流用しない。
 * - メモ内の原因仮説は「このメモでの位置づけ」として分離し、基本解説と混ぜない。
 */
import rawDescriptions from '../data/connectionStructureDescriptions.json'
import type { AtlasCatalog, ConceptRecord } from './anatomyModels'
import { SIDE_LABELS } from './anatomyModels'
import { connectionConceptName } from '../data/connectionMemoDefaults'
import type { ConnectionMemo } from './connectionMemos'
import { resolveMemoRelationship } from './connectionMemos'
import type { ConceptState } from './connectionMemoState'
import { conceptStateOf } from './connectionMemoState'

export interface StructureAttachments {
  origin?: string
  insertion?: string
  note?: string
}

export interface StructureReference {
  title: string
  url: string
}

export interface StructureDescription {
  summary: string
  attachments?: StructureAttachments
  actions?: string[]
  references: StructureReference[]
}

export interface StructureDescriptionFile {
  schemaVersion: number
  entries: Record<string, StructureDescription>
  conceptToEntry: Record<string, string>
}

export interface SelectedStructureMemoContext {
  /** 所属 flow の見出しと補足。 */
  flow: { label: string; note?: string } | null
  /** 所属 group の見出しと補足。 */
  group: { label: string; note?: string } | null
}

export interface SelectedStructure {
  conceptId: string
  name: string
  englishName: string
  sideLabel: string
  tissueLabel: string
  state: ConceptState
  stateLabel: string
  /** 基本解説。未登録なら null。 */
  description: StructureDescription | null
  memo: SelectedStructureMemoContext
}

const TISSUE_LABELS: Record<string, string> = {
  muscle: '筋肉',
  fascia: '筋膜',
  ligament: '靭帯',
  aponeurosis: '腱膜',
}

export const STRUCTURE_DESCRIPTION_MISSING = 'この部位の基本解説は未登録です。'

export function parseStructureDescriptions(value: unknown): StructureDescriptionFile {
  const file = value as Partial<StructureDescriptionFile> | null
  if (!file || file.schemaVersion !== 1) throw new Error('部位解説: schemaVersionが対応外です')
  if (!file.entries || !file.conceptToEntry) throw new Error('部位解説: entries / conceptToEntry が必要です')
  for (const [key, entry] of Object.entries(file.entries)) {
    if (!entry.summary || !Array.isArray(entry.references) || entry.references.length === 0) {
      throw new Error(`部位解説: ${key} の要約または出典がありません`)
    }
  }
  for (const [conceptId, key] of Object.entries(file.conceptToEntry)) {
    if (!file.entries[key]) throw new Error(`部位解説: ${conceptId} の参照先 ${key} がありません`)
  }
  return file as StructureDescriptionFile
}

const descriptions = parseStructureDescriptions(rawDescriptions)

export function structureDescriptionFor(conceptId: string): StructureDescription | null {
  const key = descriptions.conceptToEntry[conceptId]
  if (!key) return null
  return descriptions.entries[key] ?? null
}

export function stateLabelOf(state: ConceptState): string {
  switch (state) {
    case 'tight':
      return '硬い'
    case 'weak':
      return '弱い'
    case 'both':
      return '硬い＋弱い'
    default:
      return '関連'
  }
}

function tissueLabelOf(concept: ConceptRecord | undefined): string {
  if (!concept) return '不明'
  const tissue = concept.tissue ?? 'muscle'
  return TISSUE_LABELS[tissue] ?? tissue
}

function sideLabelOf(concept: ConceptRecord | undefined): string {
  return concept ? SIDE_LABELS[concept.side] : '不明'
}

function memoContext(memo: ConnectionMemo | null, conceptId: string): SelectedStructureMemoContext {
  if (!memo) return { flow: null, group: null }
  const relationship = resolveMemoRelationship(memo)
  const stage = memo.flow.find((entry) => entry.conceptIds.includes(conceptId))
  const group = relationship.groups.find((entry) => entry.conceptIds.includes(conceptId))
  return {
    flow: stage ? { label: stage.label, note: stage.note || undefined } : null,
    group: group ? { label: group.label, note: group.note || undefined } : null,
  }
}

/**
 * 選択中の概念 ID を表示用の情報へ解決する。カタログにない ID は落とす。
 */
export function resolveSelectedStructures(
  conceptIds: readonly string[],
  catalog: AtlasCatalog,
  memo: ConnectionMemo | null,
): SelectedStructure[] {
  const result: SelectedStructure[] = []
  const seen = new Set<string>()
  for (const conceptId of conceptIds) {
    if (seen.has(conceptId)) continue
    seen.add(conceptId)
    const concept = catalog.concepts[conceptId]
    if (!concept) continue
    const state = memo ? conceptStateOf(memo, conceptId) : 'none'
    result.push({
      conceptId,
      name: connectionConceptName(conceptId, concept),
      englishName: concept.englishName,
      sideLabel: sideLabelOf(concept),
      tissueLabel: tissueLabelOf(concept),
      state,
      stateLabel: stateLabelOf(state),
      description: structureDescriptionFor(conceptId),
      memo: memoContext(memo, conceptId),
    })
  }
  return result
}
