/**
 * 関係性メモの型・構造検証・JSON 直列化。
 *
 * 同梱 JSON（public/memos/*.json）を正本とし、未確定の筋肉 ID を推測で埋めない。
 * 検証は unknown から行い、エラーには JSON 内のパスと日本語の理由を含める。
 * 未知フィールドは保存・再出力できるよう、オブジェクトをそのまま保持する。
 */

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export type Vec3Tuple = [number, number, number]

export type MemoRelationshipKind = 'sequence' | 'pattern' | 'free'
export type MemoRelationKind = 'association' | 'hypothesis' | 'contrast'

export interface PainAnchor {
  elementId: string
  /** FJ ELEMENT の元 OBJ 座標系（変換前）。 */
  localPosition: Vec3Tuple
  /** 元 OBJ 座標系の表面法線。 */
  localNormal: Vec3Tuple
}

export interface MemoPainPoint {
  id: string
  symptom: string
  regionLabel: string
  anchor: PainAnchor | null
  [key: string]: unknown
}

export interface MemoFlowStage {
  id: string
  label: string
  conceptIds: string[]
  note: string
  [key: string]: unknown
}

export interface MemoRelation {
  id: string
  fromGroupId: string
  toGroupId: string
  kind: MemoRelationKind
  directed: boolean
  note: string
  [key: string]: unknown
}

export interface MemoGroup {
  id: string
  label: string
  conceptIds: string[]
  note: string
  [key: string]: unknown
}

export interface MemoRelationship {
  kind: MemoRelationshipKind
  groups: MemoGroup[]
  relations: MemoRelation[]
  [key: string]: unknown
}

export interface MemoCamera {
  position: Vec3Tuple
  target: Vec3Tuple
  [key: string]: unknown
}

export interface ConnectionMemo {
  id: string
  schemaVersion: number
  title: string
  createdAt: string
  updatedAt: string
  painPoints: MemoPainPoint[]
  relatedConceptIds: string[]
  flow: MemoFlowStage[]
  /** 旧形式では省略される。省略時は sequence として扱う。 */
  relationship?: MemoRelationship
  tightConceptIds: string[]
  weakConceptIds: string[]
  pathwayTitle: string
  pathwayExplanation: string
  overallNote: string
  provenance: string
  camera: MemoCamera
  [key: string]: unknown
}

export interface ConnectionMemoFile {
  schemaVersion: number
  memos: ConnectionMemo[]
  [key: string]: unknown
}

export const CONNECTION_MEMO_SCHEMA_VERSION = 1
export const RELATIONSHIP_KINDS: readonly MemoRelationshipKind[] = ['sequence', 'pattern', 'free']
export const RELATION_KINDS: readonly MemoRelationKind[] = ['association', 'hypothesis', 'contrast']

export class ConnectionMemoError extends Error {
  readonly path: string

  constructor(path: string, reason: string) {
    super(path ? `${path}: ${reason}` : reason)
    this.name = 'ConnectionMemoError'
    this.path = path
  }
}

function fail(path: string, reason: string): never {
  throw new ConnectionMemoError(path, reason)
}

function readObject(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(path, 'オブジェクトではありません')
  }
  return value as Record<string, unknown>
}

function readArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, '配列ではありません')
  return value
}

function readString(value: unknown, path: string, allowEmpty = false): string {
  if (typeof value !== 'string') fail(path, '文字列ではありません')
  if (!allowEmpty && value.trim() === '') fail(path, '空の文字列です')
  return value
}

function readBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, '真偽値ではありません')
  return value
}

function readNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, '有限の数値ではありません')
  return value
}

function readVec3(value: unknown, path: string): Vec3Tuple {
  const array = readArray(value, path)
  if (array.length !== 3) fail(path, '3要素の配列ではありません')
  return [
    readNumber(array[0], `${path}[0]`),
    readNumber(array[1], `${path}[1]`),
    readNumber(array[2], `${path}[2]`),
  ]
}

function readNonZeroNormal(value: unknown, path: string): Vec3Tuple {
  const normal = readVec3(value, path)
  const length = Math.hypot(normal[0], normal[1], normal[2])
  if (!Number.isFinite(length) || length <= 1e-8) fail(path, 'ゼロ長の法線です')
  return normal
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/

function readDateString(value: unknown, path: string): string {
  const text = readString(value, path)
  if (!ISO_DATE.test(text) || Number.isNaN(Date.parse(text))) {
    fail(path, 'ISO 8601 の日時として解釈できません')
  }
  return text
}

function readStringArray(value: unknown, path: string): string[] {
  const array = readArray(value, path)
  const seen = new Set<string>()
  return array.map((entry, index) => {
    const id = readString(entry, `${path}[${index}]`)
    if (seen.has(id)) fail(`${path}[${index}]`, `ID が配列内で重複しています: ${id}`)
    seen.add(id)
    return id
  })
}

function readEnum<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  const text = readString(value, path)
  if (!allowed.includes(text as T)) {
    fail(path, `列挙値が不正です（${allowed.join(' / ')} のいずれか）: ${text}`)
  }
  return text as T
}

function readUniqueId(value: unknown, path: string, seen: Set<string>, label: string): string {
  const id = readString(value, path)
  if (seen.has(id)) fail(path, `${label} ID が重複しています: ${id}`)
  seen.add(id)
  return id
}

function parsePainPoint(raw: unknown, path: string, seen: Set<string>): MemoPainPoint {
  const object = readObject(raw, path)
  const id = readUniqueId(object.id, `${path}.id`, seen, '痛み')
  const symptom = readString(object.symptom, `${path}.symptom`, true)
  const regionLabel = readString(object.regionLabel, `${path}.regionLabel`, true)
  let anchor: PainAnchor | null = null
  if (object.anchor !== undefined && object.anchor !== null) {
    if (typeof object.anchor !== 'object' || Array.isArray(object.anchor)) {
      fail(`${path}.anchor`, 'null かオブジェクトである必要があります')
    }
    const rawAnchor = object.anchor as Record<string, unknown>
    anchor = {
      elementId: readString(rawAnchor.elementId, `${path}.anchor.elementId`),
      localPosition: readVec3(rawAnchor.localPosition, `${path}.anchor.localPosition`),
      localNormal: readNonZeroNormal(rawAnchor.localNormal, `${path}.anchor.localNormal`),
    }
  }
  return { ...object, id, symptom, regionLabel, anchor }
}

function parseFlowStage(raw: unknown, path: string, seen: Set<string>): MemoFlowStage {
  const object = readObject(raw, path)
  const id = readUniqueId(object.id, `${path}.id`, seen, 'flow')
  return {
    ...object,
    id,
    label: readString(object.label, `${path}.label`, true),
    conceptIds: readStringArray(object.conceptIds, `${path}.conceptIds`),
    note: readString(object.note, `${path}.note`, true),
  }
}

function parseGroup(raw: unknown, path: string, seen: Set<string>): MemoGroup {
  const object = readObject(raw, path)
  const id = readUniqueId(object.id, `${path}.id`, seen, 'グループ')
  return {
    ...object,
    id,
    label: readString(object.label, `${path}.label`, true),
    conceptIds: readStringArray(object.conceptIds, `${path}.conceptIds`),
    note: readString(object.note, `${path}.note`, true),
  }
}

function parseRelation(raw: unknown, path: string, seen: Set<string>): MemoRelation {
  const object = readObject(raw, path)
  const id = readUniqueId(object.id, `${path}.id`, seen, '関係')
  return {
    ...object,
    id,
    fromGroupId: readString(object.fromGroupId, `${path}.fromGroupId`),
    toGroupId: readString(object.toGroupId, `${path}.toGroupId`),
    kind: readEnum(object.kind, `${path}.kind`, RELATION_KINDS),
    directed: readBoolean(object.directed, `${path}.directed`),
    note: readString(object.note, `${path}.note`, true),
  }
}

function parseRelationship(raw: unknown, path: string): MemoRelationship {
  const object = readObject(raw, path)
  const kind = readEnum(object.kind, `${path}.kind`, RELATIONSHIP_KINDS)
  const groupIds = new Set<string>()
  const groups = readArray(object.groups, `${path}.groups`).map((entry, index) =>
    parseGroup(entry, `${path}.groups[${index}]`, groupIds),
  )
  const relationIds = new Set<string>()
  const relations = readArray(object.relations, `${path}.relations`).map((entry, index) =>
    parseRelation(entry, `${path}.relations[${index}]`, relationIds),
  )
  relations.forEach((relation, index) => {
    if (!groupIds.has(relation.fromGroupId)) {
      fail(
        `${path}.relations[${index}].fromGroupId`,
        `存在しないグループを参照しています: ${relation.fromGroupId}`,
      )
    }
    if (!groupIds.has(relation.toGroupId)) {
      fail(
        `${path}.relations[${index}].toGroupId`,
        `存在しないグループを参照しています: ${relation.toGroupId}`,
      )
    }
  })
  return { ...object, kind, groups, relations }
}

function parseCamera(raw: unknown, path: string): MemoCamera {
  const object = readObject(raw, path)
  const position = readVec3(object.position, `${path}.position`)
  const target = readVec3(object.target, `${path}.target`)
  const distance = Math.hypot(
    position[0] - target[0],
    position[1] - target[1],
    position[2] - target[2],
  )
  if (!Number.isFinite(distance) || distance <= 1e-8) {
    fail(`${path}.position`, '視点と注視点が一致しています')
  }
  return { ...object, position, target }
}

function assertSubset(
  values: readonly string[],
  related: ReadonlySet<string>,
  path: string,
  label: string,
): void {
  values.forEach((id, index) => {
    if (!related.has(id)) {
      fail(`${path}[${index}]`, `${label}が relatedConceptIds に含まれていません: ${id}`)
    }
  })
}

/** メモ1件を検証し、未知フィールドを保持したまま返す。 */
export function parseConnectionMemo(raw: unknown, path = 'memos[0]'): ConnectionMemo {
  const object = readObject(raw, path)
  const id = readString(object.id, `${path}.id`)
  const schemaVersion = readNumber(object.schemaVersion, `${path}.schemaVersion`)
  if (schemaVersion !== CONNECTION_MEMO_SCHEMA_VERSION) {
    fail(`${path}.schemaVersion`, `対応していない schemaVersion です: ${schemaVersion}`)
  }
  const title = readString(object.title, `${path}.title`)
  const createdAt = readDateString(object.createdAt, `${path}.createdAt`)
  const updatedAt = readDateString(object.updatedAt, `${path}.updatedAt`)

  const painIds = new Set<string>()
  const painPoints = readArray(object.painPoints, `${path}.painPoints`).map((entry, index) =>
    parsePainPoint(entry, `${path}.painPoints[${index}]`, painIds),
  )

  const relatedConceptIds = readStringArray(object.relatedConceptIds, `${path}.relatedConceptIds`)
  const related = new Set(relatedConceptIds)

  const flowIds = new Set<string>()
  const flow = readArray(object.flow, `${path}.flow`).map((entry, index) =>
    parseFlowStage(entry, `${path}.flow[${index}]`, flowIds),
  )
  flow.forEach((stage, index) => {
    assertSubset(stage.conceptIds, related, `${path}.flow[${index}].conceptIds`, 'flow の概念')
  })

  const relationship =
    object.relationship === undefined
      ? undefined
      : parseRelationship(object.relationship, `${path}.relationship`)
  relationship?.groups.forEach((group, index) => {
    assertSubset(
      group.conceptIds,
      related,
      `${path}.relationship.groups[${index}].conceptIds`,
      'グループの概念',
    )
  })

  const tightConceptIds = readStringArray(object.tightConceptIds, `${path}.tightConceptIds`)
  assertSubset(tightConceptIds, related, `${path}.tightConceptIds`, '硬い筋肉')
  const weakConceptIds = readStringArray(object.weakConceptIds, `${path}.weakConceptIds`)
  assertSubset(weakConceptIds, related, `${path}.weakConceptIds`, '弱い筋肉')

  const pathwayTitle = readString(object.pathwayTitle, `${path}.pathwayTitle`, true)
  const pathwayExplanation = readString(object.pathwayExplanation, `${path}.pathwayExplanation`, true)
  const overallNote = readString(object.overallNote, `${path}.overallNote`, true)
  const provenance = readString(object.provenance, `${path}.provenance`, true)
  const camera = parseCamera(object.camera, `${path}.camera`)

  return {
    ...object,
    id,
    schemaVersion,
    title,
    createdAt,
    updatedAt,
    painPoints,
    relatedConceptIds,
    flow,
    ...(relationship === undefined ? {} : { relationship }),
    tightConceptIds,
    weakConceptIds,
    pathwayTitle,
    pathwayExplanation,
    overallNote,
    provenance,
    camera,
  }
}

/** `{ schemaVersion: 1, memos: ConnectionMemo[] }` を検証する。 */
export function parseConnectionMemoFile(raw: unknown): ConnectionMemoFile {
  const object = readObject(raw, 'file')
  const schemaVersion = readNumber(object.schemaVersion, 'schemaVersion')
  if (schemaVersion !== CONNECTION_MEMO_SCHEMA_VERSION) {
    fail('schemaVersion', `対応していない schemaVersion です: ${schemaVersion}`)
  }
  const seen = new Set<string>()
  const memos = readArray(object.memos, 'memos').map((entry, index) => {
    const memo = parseConnectionMemo(entry, `memos[${index}]`)
    if (seen.has(memo.id)) fail(`memos[${index}].id`, `メモ ID が重複しています: ${memo.id}`)
    seen.add(memo.id)
    return memo
  })
  return { ...object, schemaVersion, memos }
}

export function parseConnectionMemoJson(text: string): ConnectionMemoFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new ConnectionMemoError(
      'file',
      `JSON として解釈できません（${error instanceof Error ? error.message : String(error)}）`,
    )
  }
  return parseConnectionMemoFile(raw)
}

export function serializeConnectionMemoFile(file: ConnectionMemoFile): string {
  // 出力前に再検証し、壊れたデータを保存しない。
  const validated = parseConnectionMemoFile(file)
  return `${JSON.stringify(validated, null, 2)}\n`
}

/** relationship 省略は sequence として扱う。元のメモは書き換えない。 */
export function resolveMemoRelationship(memo: ConnectionMemo): MemoRelationship {
  return memo.relationship ?? { kind: 'sequence', groups: [], relations: [] }
}

export function createEmptyMemo(options: {
  id: string
  title: string
  now: string
  camera: MemoCamera
}): ConnectionMemo {
  return {
    id: options.id,
    schemaVersion: CONNECTION_MEMO_SCHEMA_VERSION,
    title: options.title,
    createdAt: options.now,
    updatedAt: options.now,
    painPoints: [],
    relatedConceptIds: [],
    flow: [],
    relationship: { kind: 'sequence', groups: [], relations: [] },
    tightConceptIds: [],
    weakConceptIds: [],
    pathwayTitle: '',
    pathwayExplanation: '',
    overallNote: '',
    provenance: '',
    camera: { position: [...options.camera.position], target: [...options.camera.target] },
  }
}

/** JSON 値として安全に複製する（未知フィールドも保持）。 */
export function cloneMemo<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
