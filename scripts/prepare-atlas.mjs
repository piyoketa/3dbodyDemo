#!/usr/bin/env node
/**
 * BodyParts3D の公式配布物から、全身アトラス用のカタログと公開モデルを生成する。
 *
 * 入力（既定は data/raw）:
 *   - extra/isa_parts_list_ja.txt  概念ID・表現ID・英語名・漢字・かな
 *   - extra/isa_inclusion_relation_list.txt  IS-A 階層（parent child）
 *   - isa_element_parts.txt  COMPOUND 概念を構成する ELEMENT ID
 *   - extracted/isa_BP3D_4.0_obj_99/*.obj  99% 削減版のポリゴン
 * 明示的な分類（系統・深さ・領域の補助）は data/curation 配下の JSON を使う。
 *
 * 出力:
 *   - public/atlas/catalog.json
 *   - public/models/atlas/<ELEMENT ID>.obj
 *   - Documents/SPEC/atlas-coverage.md
 *
 * 参照先が欠落した場合や形状が不正な場合は非ゼロ終了する。
 */
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const cwd = process.cwd()
const args = parseArgs(process.argv.slice(2))
const dataRoot = path.resolve(cwd, args['data-root'] ?? 'data/raw')
const curationDir = path.resolve(cwd, args.curation ?? 'data/curation')
const publicDir = path.resolve(cwd, args.out ?? 'public')
const docsDir = path.resolve(cwd, args.docs ?? 'Documents/SPEC')
const modelOutputDir = path.join(publicDir, 'models', 'atlas')
const catalogPath = path.join(publicDir, 'atlas', 'catalog.json')

const SOURCE = {
  database: 'BodyParts3D',
  version: '4.0',
  archive: 'isa_BP3D_4.0_obj_99.zip',
  polygonReduction: '99%',
  license: 'CC BY 4.0 International',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  publisher: 'The Database Center for Life Science (DBCLS)',
  downloadUrl: 'https://dbarchive.biosciencedbc.jp/jp/bodyparts3d/download.html',
  readmeUrl: 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README.html',
  credit:
    'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
}

const ROOT_CONCEPT_ID = 'FMA62955'

main().catch((error) => {
  console.error(`[prepare-atlas] 失敗: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
})

async function main() {
  const inputs = {
    partsList: await firstExisting([
      path.join(dataRoot, 'extra', 'isa_parts_list_ja.txt'),
      path.join(dataRoot, 'isa_parts_list.txt'),
    ]),
    relations: await firstExisting([
      path.join(dataRoot, 'extra', 'isa_inclusion_relation_list.txt'),
      path.join(dataRoot, 'isa_inclusion_relation_list.txt'),
    ]),
    elementParts: await firstExisting([
      path.join(dataRoot, 'isa_element_parts.txt'),
      path.join(dataRoot, 'extra', 'isa_element_parts.txt'),
    ]),
    objDir: await firstExisting([
      path.join(dataRoot, 'extracted', 'isa_BP3D_4.0_obj_99'),
      path.join(dataRoot, 'extracted'),
    ]),
    systems: path.join(curationDir, 'systems.json'),
    regions: path.join(curationDir, 'regions.json'),
    muscleDepth: path.join(curationDir, 'muscle-depth.json'),
    knownGaps: path.join(curationDir, 'known-gaps.json'),
  }

  const [partsText, relationsText, elementPartsText] = await Promise.all([
    readFile(inputs.partsList, 'utf8'),
    readFile(inputs.relations, 'utf8'),
    readFile(inputs.elementParts, 'utf8'),
  ])
  const curation = {
    systems: JSON.parse(await readFile(inputs.systems, 'utf8')),
    regions: JSON.parse(await readFile(inputs.regions, 'utf8')),
    muscleDepth: JSON.parse(await readFile(inputs.muscleDepth, 'utf8')),
    knownGaps: JSON.parse(await readFile(inputs.knownGaps, 'utf8')),
  }

  const parts = parseTsv(partsText, inputs.partsList)
  const relations = parseTsv(relationsText, inputs.relations)
  const elementParts = parseTsv(elementPartsText, inputs.elementParts)
  for (const table of [parts, relations, elementParts]) {
    if (table.problems.length > 0) {
      console.warn(
        `[prepare-atlas] 列数不正を ${table.problems.length} 行スキップ: ${table.file} (例: ${JSON.stringify(
          table.problems[0],
        )})`,
      )
    }
  }

  const concepts = new Map()
  for (const row of parts.rows) {
    const id = row['concept id']
    if (!id) continue
    concepts.set(id, {
      id,
      representationId: row['representation id'] || undefined,
      englishName: row.en,
      kanji: row.kanji ?? '',
      kana: row.kana ?? '',
    })
  }
  if (concepts.size === 0) throw new Error(`${inputs.partsList} から概念を1件も読めませんでした`)

  const children = new Map()
  const parent = new Map()
  for (const row of relations.rows) {
    const childId = row['child id']
    const parentId = row['parent id']
    if (!childId || !parentId) continue
    if (!children.has(parentId)) children.set(parentId, [])
    children.get(parentId).push(childId)
    if (parent.has(childId) && parent.get(childId) !== parentId) {
      throw new Error(`IS-A の親が複数あります: ${childId} (${parent.get(childId)} / ${parentId})`)
    }
    parent.set(childId, parentId)
  }
  if (!concepts.has(ROOT_CONCEPT_ID)) {
    throw new Error(`IS-A の根 ${ROOT_CONCEPT_ID} が概念一覧にありません`)
  }

  const conceptElements = new Map()
  const elementConcepts = new Map()
  for (const row of elementParts.rows) {
    const conceptId = row['concept id']
    const elementId = row['element file id']
    if (!conceptId || !elementId) continue
    if (!conceptElements.has(conceptId)) conceptElements.set(conceptId, new Set())
    conceptElements.get(conceptId).add(elementId)
    if (!elementConcepts.has(elementId)) elementConcepts.set(elementId, new Set())
    elementConcepts.get(elementId).add(conceptId)
  }

  const depthById = computeIsADepths(concepts, children)
  const nameIndex = buildNameIndex(concepts)

  // --- 系統判定（公式 IS-A 部分木 + curation の根） ---
  const systemOfConcept = new Map()
  const systemElements = new Map()
  for (const system of curation.systems.systems) {
    const subtree = new Set()
    for (const root of system.roots) {
      const actualName = concepts.get(root.conceptId)?.englishName
      if (!actualName) throw new Error(`系統 ${system.id} の根 ${root.conceptId} が公式一覧にありません`)
      if (actualName !== root.name) {
        throw new Error(
          `系統 ${system.id} の根 ${root.conceptId} の名称が curation と一致しません: 公式="${actualName}" curation="${root.name}"`,
        )
      }
      for (const id of collectSubtree(root.conceptId, children)) subtree.add(id)
    }
    const elements = new Set()
    for (const conceptId of subtree) {
      if (!systemOfConcept.has(conceptId)) systemOfConcept.set(conceptId, [])
      systemOfConcept.get(conceptId).push(system.id)
      for (const elementId of conceptElements.get(conceptId) ?? []) elements.add(elementId)
    }
    systemElements.set(system.id, { subtree, elements })
  }

  // --- 公開する概念（要素を持つ末端概念 + 孤立要素の最深所有概念） ---
  const publishedConcepts = new Set()
  const orphanElements = []
  for (const [systemId, { subtree, elements }] of systemElements) {
    const ownedByLeaf = new Set()
    for (const conceptId of subtree) {
      const isLeaf = (children.get(conceptId) ?? []).length === 0
      const own = conceptElements.get(conceptId)
      if (!own || own.size === 0) continue
      if (isLeaf) {
        publishedConcepts.add(conceptId)
        for (const elementId of own) ownedByLeaf.add(elementId)
      }
    }
    for (const elementId of elements) {
      if (ownedByLeaf.has(elementId)) continue
      const owners = [...(elementConcepts.get(elementId) ?? [])].filter((id) => subtree.has(id))
      if (owners.length === 0) {
        throw new Error(`ELEMENT ${elementId} の所有概念が系統 ${systemId} に見つかりません`)
      }
      owners.sort((a, b) => (depthById.get(b) ?? 0) - (depthById.get(a) ?? 0) || a.localeCompare(b))
      const owner = owners[0]
      publishedConcepts.add(owner)
      orphanElements.push({ elementId, owner, systemId })
    }
  }

  // --- 概念レコード ---
  const depthIndex = buildDepthIndex(curation.muscleDepth.entries)
  const regionContext = {
    concepts,
    parent,
    nameIndex,
    config: curation.regions,
  }
  const regionCache = new Map()
  const regionOf = (conceptId) => {
    if (regionCache.has(conceptId)) return regionCache.get(conceptId)
    const result = resolveRegion(conceptId, regionContext, systemOfConcept)
    regionCache.set(conceptId, result)
    return result
  }

  const conceptRecords = {}
  const unknownRegion = []
  const unclassifiedDepth = []
  for (const conceptId of [...publishedConcepts].sort(compareConceptIds)) {
    const concept = concepts.get(conceptId)
    const systems = (systemOfConcept.get(conceptId) ?? []).filter((id) => systemElements.has(id))
    const elementIds = [...(conceptElements.get(conceptId) ?? [])].sort(compareElementIds)
    if (elementIds.length === 0) continue
    const region = regionOf(conceptId)
    if (region.region === 'unknown') unknownRegion.push({ conceptId, englishName: concept.englishName })
    const depth = depthIndex.resolve(conceptId, concepts, parent)
    if (systems.includes('muscle') && depth.depth === 'unknown') {
      unclassifiedDepth.push({ conceptId, englishName: concept.englishName })
    }
    const japanese = resolveJapaneseName(concept, concepts, nameIndex)
    conceptRecords[conceptId] = {
      id: conceptId,
      representationId: concept.representationId,
      englishName: concept.englishName,
      japaneseName: japanese.japaneseName,
      aliases: japanese.aliases,
      side: resolveSide(conceptId, concepts, children),
      regions: region.region === 'unknown' ? [] : [region.region],
      systemIds: systems,
      elementIds,
      depth: systems.includes('muscle') ? depth.depth : 'unknown',
      classification: {
        system: `isa_inclusion_relation_list.txt の IS-A 部分木 (${systems.join(', ') || 'なし'})`,
        region: region.source,
        depth: depth.source,
        name: japanese.source,
      },
    }
  }

  // --- 要素レコード（頂点・面・bounds を実ファイルから検証） ---
  const publishedElementIds = new Set()
  for (const record of Object.values(conceptRecords)) {
    for (const elementId of record.elementIds) publishedElementIds.add(elementId)
  }
  const elementRecords = {}
  const geometryProblems = []
  const bounds = {}
  const sortedElementIds = [...publishedElementIds].sort(compareElementIds)
  let totalBytes = 0
  let totalVertices = 0
  let totalTriangles = 0
  let processed = 0
  for (const elementId of sortedElementIds) {
    const filePath = path.join(inputs.objDir, `${elementId}.obj`)
    let fileStat
    try {
      fileStat = await stat(filePath)
    } catch {
      throw new Error(`ELEMENT ${elementId} の OBJ がありません: ${filePath}`)
    }
    const geometry = inspectObj(await readFile(filePath, 'utf8'))
    if (geometry.vertexCount === 0 || geometry.triangleCount === 0) {
      geometryProblems.push({ elementId, reason: `v=${geometry.vertexCount} f=${geometry.triangleCount}` })
      continue
    }
    if (!geometry.bounds.every((value) => Number.isFinite(value))) {
      geometryProblems.push({ elementId, reason: 'bounds に非有限値' })
      continue
    }
    const conceptIds = [...(elementConcepts.get(elementId) ?? [])]
      .filter((conceptId) => conceptRecords[conceptId])
      .sort(compareConceptIds)
    if (conceptIds.length === 0) {
      throw new Error(`ELEMENT ${elementId} を参照する公開概念がありません`)
    }
    const systemIds = [...new Set(conceptIds.flatMap((id) => conceptRecords[id].systemIds))].sort()
    elementRecords[elementId] = {
      id: elementId,
      url: `models/atlas/${elementId}.obj`,
      sourceFile: `isa_BP3D_4.0_obj_99/${elementId}.obj`,
      conceptIds,
      systemIds,
      bytes: fileStat.size,
      vertexCount: geometry.vertexCount,
      triangleCount: geometry.triangleCount,
    }
    bounds[elementId] = geometry.bounds.map((value) => Math.round(value * 10) / 10)
    totalBytes += fileStat.size
    totalVertices += geometry.vertexCount
    totalTriangles += geometry.triangleCount
    processed += 1
    if (processed % 100 === 0) {
      console.log(`[prepare-atlas] 形状検証 ${processed}/${sortedElementIds.length}`)
    }
  }
  if (geometryProblems.length > 0) {
    throw new Error(`形状が不正な ELEMENT があります: ${JSON.stringify(geometryProblems.slice(0, 10))}`)
  }

  for (const record of Object.values(conceptRecords)) {
    for (const elementId of record.elementIds) {
      if (!elementRecords[elementId]) {
        throw new Error(`概念 ${record.id} が未公開の ELEMENT ${elementId} を参照しています`)
      }
    }
    if (record.elementIds.length === 0) throw new Error(`概念 ${record.id} に ELEMENT がありません`)
  }

  // --- 公開モデルのコピー ---
  await mkdir(modelOutputDir, { recursive: true })
  let copied = 0
  let reused = 0
  for (const elementId of sortedElementIds) {
    const source = path.join(inputs.objDir, `${elementId}.obj`)
    const destination = path.join(modelOutputDir, `${elementId}.obj`)
    try {
      const [existing, sourceStat] = await Promise.all([stat(destination), stat(source)])
      if (existing.size === sourceStat.size) {
        reused += 1
        continue
      }
    } catch {
      // 未生成
    }
    await copyFile(source, destination)
    copied += 1
  }
  console.log(`[prepare-atlas] モデル配置: 新規 ${copied} / 既存 ${reused}`)

  const counts = summarize(conceptRecords, elementRecords, systemElements, curation.systems.systems)
  const inputHashes = []
  for (const role of [
    'partsList',
    'relations',
    'elementParts',
    'systems',
    'regions',
    'muscleDepth',
    'knownGaps',
  ]) {
    inputHashes.push({
      role,
      path: path.relative(cwd, inputs[role]).split(path.sep).join('/'),
      sha256: sha256(await readFile(inputs[role])),
      bytes: (await stat(inputs[role])).size,
    })
  }

  const catalog = {
    meta: {
      generatedAt: new Date().toISOString(),
      generator: 'scripts/prepare-atlas.mjs',
      source: SOURCE,
      inputs: inputHashes,
      models: {
        directory: 'public/models/atlas',
        elementCount: sortedElementIds.length,
        totalBytes,
        totalVertices,
        totalTriangles,
      },
      counts,
      curation: {
        systemBasis: curation.systems.basis,
        regionBasis: curation.regions.basis,
        depthBasis: curation.muscleDepth.basis,
      },
    },
    regions: curation.regions.regions,
    concepts: conceptRecords,
    elements: elementRecords,
    conceptIndex: Object.keys(conceptRecords).sort(compareConceptIds),
    elementIndex: sortedElementIds,
    bounds,
  }

  await mkdir(path.dirname(catalogPath), { recursive: true })
  await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')

  await mkdir(docsDir, { recursive: true })
  await writeFile(
    path.join(docsDir, 'atlas-coverage.md'),
    renderCoverageDoc({
      catalog,
      curation,
      counts,
      unknownRegion,
      unclassifiedDepth,
      orphanElements,
      conceptRecords,
      inputs,
      source: SOURCE,
    }),
    'utf8',
  )

  const sizeMb = (totalBytes / 1024 / 1024).toFixed(1)
  const catalogKb = ((await stat(catalogPath)).size / 1024).toFixed(0)
  console.log(
    `[prepare-atlas] 完了: 概念 ${counts.concepts} / ELEMENT ${sortedElementIds.length} / ${sizeMb}MB / catalog ${catalogKb}KB`,
  )
  console.log(
    `[prepare-atlas] 系統: ${counts.systems.map((system) => `${system.id}=${system.elements}`).join(' ')} / 領域未判定 ${unknownRegion.length} / 深さ未分類 ${unclassifiedDepth.length}`,
  )
}

function parseArgs(argv) {
  const result = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const eq = token.indexOf('=')
    if (eq >= 0) {
      result[token.slice(2, eq)] = token.slice(eq + 1)
      continue
    }
    const next = argv[index + 1]
    if (next && !next.startsWith('--')) {
      result[token.slice(2)] = next
      index += 1
    } else {
      result[token.slice(2)] = 'true'
    }
  }
  return result
}

async function firstExisting(candidates) {
  for (const candidate of candidates) {
    try {
      await stat(candidate)
      return candidate
    } catch {
      // 次の候補へ
    }
  }
  throw new Error(`必要な入力が見つかりません: ${candidates.join(' / ')}`)
}

function parseTsv(text, file) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const header = (lines.shift() ?? '').split('\t').map((cell) => cell.trim())
  const rows = []
  const problems = []
  lines.forEach((line, index) => {
    if (!line.trim()) return
    const cells = line.split('\t')
    if (cells.length !== header.length) {
      problems.push({
        file: path.basename(file),
        line: index + 2,
        expected: header.length,
        got: cells.length,
      })
      return
    }
    const row = {}
    header.forEach((key, column) => {
      row[key] = cells[column].trim()
    })
    rows.push(row)
  })
  return { file, header, rows, problems }
}

function collectSubtree(rootId, children) {
  const seen = new Set([rootId])
  const stack = [rootId]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const child of children.get(current) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      stack.push(child)
    }
  }
  return seen
}

function computeIsADepths(concepts, children) {
  const depth = new Map()
  const queue = [[ROOT_CONCEPT_ID, 0]]
  const seen = new Set()
  while (queue.length > 0) {
    const [id, level] = queue.shift()
    if (seen.has(id)) continue
    seen.add(id)
    depth.set(id, level)
    for (const child of children.get(id) ?? []) queue.push([child, level + 1])
  }
  for (const id of concepts.keys()) if (!depth.has(id)) depth.set(id, -1)
  return depth
}

function buildNameIndex(concepts) {
  const index = new Map()
  for (const [id, concept] of concepts) {
    const key = concept.englishName.toLowerCase()
    if (!index.has(key)) index.set(key, [])
    index.get(key).push(id)
  }
  return index
}

function stripLaterality(name) {
  return name
    .toLowerCase()
    .replace(/\b(left|right)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const ORDINAL_PREFIX = /^(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+/

function baseNameOf(name) {
  let value = stripLaterality(name)
  value = value.replace(/\s+of (foot|hand)$/, '')
  if (value.includes(' of ')) value = value.split(' of ').slice(-1)[0]
  value = value.replace(ORDINAL_PREFIX, '')
  return value.trim()
}

function buildDepthIndex(entries) {
  const table = new Map()
  for (const entry of entries) {
    const key = stripLaterality(entry.name)
    if (table.has(key)) throw new Error(`muscle-depth.json に重複した名称があります: ${entry.name}`)
    table.set(key, entry)
  }
  const ancestorIds = (conceptId, parent) => {
    const list = []
    let current = parent.get(conceptId)
    let guard = 0
    while (current && guard < 64) {
      list.push(current)
      current = parent.get(current)
      guard += 1
    }
    return list
  }
  return {
    resolve(conceptId, concepts, parent) {
      const self = concepts.get(conceptId)
      if (!self) return { depth: 'unknown', source: 'unknown' }
      for (const id of [conceptId, ...ancestorIds(conceptId, parent)]) {
        const concept = concepts.get(id)
        if (!concept) continue
        const key = stripLaterality(concept.englishName)
        const entry = table.get(key)
        if (entry) {
          return {
            depth: entry.depth,
            source: `muscle-depth.json:${key}${id === conceptId ? '' : ` (祖先 ${id})`}`,
          }
        }
      }
      const base = baseNameOf(self.englishName)
      const entry = table.get(base)
      if (entry) return { depth: entry.depth, source: `muscle-depth.json:${base} (基底筋名)` }
      return { depth: 'unknown', source: '未分類（curation に該当なし）' }
    },
  }
}

function resolveRegion(conceptId, context, systemOfConcept) {
  const concept = context.concepts.get(conceptId)
  if (!concept) return { region: 'unknown', source: 'unknown' }
  const systems = systemOfConcept.get(conceptId) ?? []
  const config = context.config

  if (systems.includes('skeleton')) {
    const name = stripLaterality(concept.englishName)
    for (const group of config.boneTokens) {
      for (const token of group.tokens) {
        if (name.includes(token.toLowerCase())) {
          return { region: group.region, source: `regions.json boneTokens:${token}` }
        }
      }
    }
  }

  const groupNames = systems.includes('nerve') ? config.nerveGroupNames : config.muscleGroupNames
  let current = conceptId
  let guard = 0
  while (current && guard < 64) {
    const currentConcept = context.concepts.get(current)
    if (currentConcept) {
      const region = groupNames[currentConcept.englishName.toLowerCase()]
      if (region) return { region, source: `IS-A 祖先 "${currentConcept.englishName}"` }
    }
    current = context.parent.get(current)
    guard += 1
  }

  if (systems.includes('muscle')) {
    const base = baseNameOf(concept.englishName)
    for (const candidate of context.nameIndex.get(base) ?? []) {
      if (candidate === conceptId) continue
      if (!systemOfConcept.get(candidate)?.includes('muscle')) continue
      const resolved = resolveRegion(candidate, context, systemOfConcept)
      if (resolved.region !== 'unknown') {
        return { region: resolved.region, source: `基底筋 ${candidate} の領域` }
      }
    }
  }

  const lower = concept.englishName.toLowerCase()
  for (const group of config.fallbackTokens) {
    for (const token of group.tokens) {
      if (lower.includes(token.toLowerCase())) {
        return { region: group.region, source: `regions.json fallbackTokens:${token}` }
      }
    }
  }

  return { region: 'unknown', source: '未判定' }
}

function resolveSide(conceptId, concepts, children) {
  const concept = concepts.get(conceptId)
  if (!concept) return 'unknown'
  const lower = concept.englishName.toLowerCase()
  if (/\bleft\b/.test(lower)) return 'left'
  if (/\bright\b/.test(lower)) return 'right'
  const childNames = (children.get(conceptId) ?? [])
    .map((id) => concepts.get(id)?.englishName.toLowerCase() ?? '')
    .join(' ')
  const hasLeft = /\bleft\b/.test(childNames)
  const hasRight = /\bright\b/.test(childNames)
  if (hasLeft && hasRight) return 'bilateral'
  if (hasLeft) return 'left'
  if (hasRight) return 'right'
  return 'midline'
}

function resolveJapaneseName(concept, concepts, nameIndex) {
  const synonyms = (value) =>
    value
      .split(';')
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item.toLowerCase() !== concept.englishName.toLowerCase())

  const official = synonyms(concept.kanji ?? '')
  const kana = synonyms(concept.kana ?? '')
  if (official.length > 0) {
    return {
      japaneseName: official[0],
      aliases: [...new Set([...official.slice(1), ...kana])],
      source: 'official:isa_parts_list.txt の漢字・かな',
    }
  }

  const lower = concept.englishName.toLowerCase()
  if (/\b(left|right)\b/.test(lower)) {
    const baseIds = nameIndex.get(stripLaterality(concept.englishName)) ?? []
    for (const baseId of baseIds) {
      const base = concepts.get(baseId)
      if (!base) continue
      const baseOfficial = synonyms(base.kanji ?? '')
      if (baseOfficial.length === 0) continue
      const prefix = /\bleft\b/.test(lower) ? '左' : '右'
      return {
        japaneseName: `${prefix}${baseOfficial[0]}`,
        aliases: [...new Set([...kana, ...baseOfficial.slice(1)])],
        source: `official:基底概念 ${baseId} の漢字に左右を付加`,
      }
    }
  }

  return { japaneseName: undefined, aliases: [...new Set(kana)], source: '公式和名なし（英語名を使用）' }
}

function inspectObj(text) {
  let vertexCount = 0
  let triangleCount = 0
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('v ')) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 4) continue
      const x = Number(parts[1])
      const y = Number(parts[2])
      const z = Number(parts[3])
      vertexCount += 1
      if (![x, y, z].every(Number.isFinite)) continue
      min[0] = Math.min(min[0], x)
      min[1] = Math.min(min[1], y)
      min[2] = Math.min(min[2], z)
      max[0] = Math.max(max[0], x)
      max[1] = Math.max(max[1], y)
      max[2] = Math.max(max[2], z)
    } else if (line.startsWith('f ')) {
      triangleCount += 1
    }
  }
  if (vertexCount === 0) return { vertexCount, triangleCount, bounds: [0, 0, 0, 0, 0, 0] }
  return { vertexCount, triangleCount, bounds: [min[0], min[1], min[2], max[0], max[1], max[2]] }
}

function compareConceptIds(a, b) {
  return parseFmaNumber(a) - parseFmaNumber(b) || a.localeCompare(b)
}

function parseFmaNumber(id) {
  const match = /^FMA(\d+)$/.exec(id)
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER
}

function compareElementIds(a, b) {
  const left = /^FJ(\d+)(M?)$/.exec(a)
  const right = /^FJ(\d+)(M?)$/.exec(b)
  if (!left || !right) return a.localeCompare(b)
  return Number(left[1]) - Number(right[1]) || String(left[2]).localeCompare(String(right[2])) || a.localeCompare(b)
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function summarize(conceptRecords, elementRecords, systemElements, systems) {
  const conceptList = Object.values(conceptRecords)
  const elementList = Object.values(elementRecords)
  return {
    concepts: conceptList.length,
    elements: elementList.length,
    bytes: elementList.reduce((sum, element) => sum + element.bytes, 0),
    vertices: elementList.reduce((sum, element) => sum + element.vertexCount, 0),
    triangles: elementList.reduce((sum, element) => sum + element.triangleCount, 0),
    systems: systems.map((system) => {
      const systemConcepts = conceptList.filter((concept) => concept.systemIds.includes(system.id))
      const systemElementsList = elementList.filter((element) => element.systemIds.includes(system.id))
      return {
        id: system.id,
        labelJa: system.labelJa,
        concepts: systemConcepts.length,
        elements: systemElementsList.length,
        bytes: systemElementsList.reduce((sum, element) => sum + element.bytes, 0),
        vertices: systemElementsList.reduce((sum, element) => sum + element.vertexCount, 0),
        triangles: systemElementsList.reduce((sum, element) => sum + element.triangleCount, 0),
        recordedInSubtree: systemElements.get(system.id).subtree.size,
      }
    }),
  }
}

function renderCoverageDoc(input) {
  const {
    catalog,
    curation,
    counts,
    unknownRegion,
    unclassifiedDepth,
    orphanElements,
    conceptRecords,
    inputs,
    source,
  } = input
  const lines = []
  const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

  lines.push('# 全身アトラス 収録範囲（自動生成）')
  lines.push('')
  lines.push(`生成日時：${catalog.meta.generatedAt}`)
  lines.push('生成コマンド：`npm run prepare:atlas`')
  lines.push(
    `出典：${source.database} ${source.version} / ${source.archive}（ポリゴン${source.polygonReduction}削減版）`,
  )
  lines.push(`ライセンス：${source.license}`)
  lines.push('')
  lines.push('このファイルは `scripts/prepare-atlas.mjs` が入力データから生成する。手作業で編集しない。')
  lines.push('')
  lines.push('## 1. 公開範囲の集計')
  lines.push('')
  lines.push('| 系統 | 公開概念数 | 公開ELEMENT数 | 頂点数 | 三角形数 | 容量 |')
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |')
  for (const system of counts.systems) {
    lines.push(
      `| ${system.labelJa} (${system.id}) | ${system.concepts} | ${system.elements} | ${system.vertices.toLocaleString('en-US')} | ${system.triangles.toLocaleString('en-US')} | ${mb(system.bytes)} |`,
    )
  }
  lines.push(
    `| 合計 | ${counts.concepts} | ${counts.elements} | ${counts.vertices.toLocaleString('en-US')} | ${counts.triangles.toLocaleString('en-US')} | ${mb(counts.bytes)} |`,
  )
  lines.push('')

  lines.push('## 2. 系統 × 身体領域 × 左右（概念数）')
  lines.push('')
  const regionIds = ['head', 'neck', 'thorax', 'abdomen', 'back', 'pelvis', 'upper-limb', 'lower-limb']
  const regionLabel = Object.fromEntries(curation.regions.regions.map((region) => [region.id, region.labelJa]))
  const sides = ['left', 'right', 'midline', 'bilateral', 'unknown']
  lines.push(`| 系統 | 領域 | ${sides.join(' | ')} | 計 |`)
  lines.push(`| --- | --- | ${sides.map(() => '---:').join(' | ')} | ---: |`)
  for (const system of counts.systems) {
    for (const region of regionIds) {
      const matching = Object.values(conceptRecords).filter(
        (concept) => concept.systemIds.includes(system.id) && concept.regions.includes(region),
      )
      const cells = sides.map((side) => matching.filter((concept) => concept.side === side).length)
      lines.push(
        `| ${system.labelJa} | ${regionLabel[region] ?? region} | ${cells.join(' | ')} | ${matching.length} |`,
      )
    }
  }
  lines.push('')

  lines.push('## 3. 表層／深層の分類')
  lines.push('')
  const depthCounts = { superficial: 0, deep: 0, mixed: 0, unknown: 0 }
  for (const concept of Object.values(conceptRecords)) {
    if (!concept.systemIds.includes('muscle')) continue
    depthCounts[concept.depth] = (depthCounts[concept.depth] ?? 0) + 1
  }
  lines.push('| 分類 | 概念数 |')
  lines.push('| --- | ---: |')
  for (const [key, label] of Object.entries({
    superficial: '表層',
    deep: '深層',
    mixed: '混在',
    unknown: '未分類',
  })) {
    lines.push(`| ${label} (${key}) | ${depthCounts[key] ?? 0} |`)
  }
  lines.push('')
  lines.push('表層／深層は公式配布物に存在しないため `data/curation/muscle-depth.json` の明示対応で判定する。')
  lines.push('')
  if (unclassifiedDepth.length > 0) {
    lines.push(`<details><summary>深さ未分類の筋（${unclassifiedDepth.length}件）</summary>`)
    lines.push('')
    for (const item of unclassifiedDepth) lines.push(`- ${item.conceptId} ${item.englishName}`)
    lines.push('')
    lines.push('</details>')
    lines.push('')
  }

  lines.push('## 4. データ整合の検査結果')
  lines.push('')
  const multi = Object.values(catalog.elements).filter((element) => element.conceptIds.length > 1)
  lines.push(`- 1 ELEMENT を複数概念が共有: ${multi.length} 件`)
  lines.push(`- 末端概念に属さない ELEMENT（最深所有概念へ割当）: ${orphanElements.length} 件`)
  for (const orphan of orphanElements) {
    lines.push(`  - ${orphan.elementId} → ${orphan.owner} ${conceptRecords[orphan.owner]?.englishName ?? ''}`)
  }
  lines.push(`- 領域未判定の概念: ${unknownRegion.length} 件`)
  for (const item of unknownRegion.slice(0, 40)) lines.push(`  - ${item.conceptId} ${item.englishName}`)
  lines.push('- 参照先の無い ELEMENT / 空 geometry / 非有限座標: 0 件（生成時に失敗終了する検査）')
  lines.push('')

  lines.push('## 5. 既知の欠落・制約')
  lines.push('')
  for (const note of curation.knownGaps.notes) lines.push(`- ${note}`)
  lines.push('')
  lines.push('未収録の主な概念（公式データに存在しない）:')
  lines.push('')
  for (const name of curation.knownGaps.absentConcepts) lines.push(`- ${name}`)
  lines.push('')

  lines.push('## 6. 入力ファイル')
  lines.push('')
  lines.push('| 役割 | パス | SHA-256（先頭16桁） |')
  lines.push('| --- | --- | --- |')
  for (const inputHash of catalog.meta.inputs) {
    lines.push(`| ${inputHash.role} | \`${inputHash.path}\` | \`${inputHash.sha256.slice(0, 16)}…\` |`)
  }
  lines.push('')
  lines.push(`OBJ 入力ディレクトリ：\`${path.relative(cwd, inputs.objDir).split(path.sep).join('/')}\``)
  lines.push('')
  lines.push('## 7. 再生成')
  lines.push('')
  lines.push('```powershell')
  lines.push('npm run prepare:atlas')
  lines.push('# 入力位置を変える場合')
  lines.push('npm run prepare:atlas -- --data-root data/raw --curation data/curation --out public --docs Documents/SPEC')
  lines.push('```')
  lines.push('')
  lines.push('同一入力からは同一のカタログが生成される（生成日時と入力ハッシュ以外は安定ソート）。')
  lines.push('')
  return lines.join('\n')
}
