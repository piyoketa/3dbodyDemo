#!/usr/bin/env node
/**
 * 既存軽量GLB試用モデルの取得スクリプト。
 *
 * 取得先は固定URL・固定ハッシュ。アプリ実行時に外部サイトへは接続しない。
 * 上流が更新された場合はハッシュ不一致で停止するので、内容を確認したうえで
 * このファイルの EXPECTED_ASSETS を手で更新する（自動追従しない）。
 *
 *   node scripts/fetch-preview-models.mjs          既存ファイルが一致すれば何もしない
 *   node scripts/fetch-preview-models.mjs --force  再取得して上書きする
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const OUTPUT_DIR = path.join(ROOT, 'public', 'models', 'preview-rsu')

const BASE_URL = 'https://roboticspineuniverse.com/assets/fullbody'
const SOURCE = {
  site: 'Robotic Spine Universe',
  page: 'https://roboticspineuniverse.com/data',
  methods: 'https://roboticspineuniverse.com/methods',
  retrievedAt: '2026-11-05',
  modelCredit:
    'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  modelLicence: 'CC BY 4.0 International (https://creativecommons.org/licenses/by/4.0/)',
  processing:
    '配布者が BodyParts3D 4.0 の各パーツを simplified（誤差上限つき）し、レイヤーごとに結合したメッシュに頂点の部位ラベルを付与したもの。',
  siteNotice:
    '配布サイトの本文・画像などのコンテンツは CC BY-NC-SA 4.0。本アプリはモデルデータのみをローカルに取得して表示し、本文・画像は取り込まない。',
}

const EXPECTED_ASSETS = [
  {
    name: 'muscles.m.glb',
    url: `${BASE_URL}/muscles.m.glb`,
    bytes: 4269804,
    sha256: '94a3106e7bb132c7887f28fa65cb11ea37c7a4d1c3569d21267f300c1abf067f',
  },
  {
    name: 'skin.m.glb',
    url: `${BASE_URL}/skin.m.glb`,
    bytes: 320896,
    sha256: '8e03ddeb28f6f0810502768536393b3971101b620c67f9218dc4c7923440b5d6',
  },
  {
    name: 'parts.json',
    url: `${BASE_URL}/parts.json`,
    bytes: 588837,
    sha256: 'af17c54c3badedc34632c4680fe46393993ea0a6707eac4033470e24e41ab356',
  },
]

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function assertGlb(buffer, name) {
  if (buffer.length < 20) throw new Error(`${name}: GLB としては短すぎます（${buffer.length} バイト）`)
  if (buffer.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error(`${name}: glTF マジックがありません。エラーページ等を保存しかけています`)
  }
  if (buffer.readUInt32LE(4) !== 2) throw new Error(`${name}: glTF バージョン 2 ではありません`)
}

function assertJson(buffer, name) {
  let parsed
  try {
    parsed = JSON.parse(buffer.toString('utf8'))
  } catch (error) {
    throw new Error(`${name}: JSON として解釈できません（${error.message}）`)
  }
  if (!parsed?.layers?.muscles?.parts) throw new Error(`${name}: layers.muscles.parts がありません`)
}

async function readExisting(file) {
  try {
    return await readFile(file)
  } catch {
    return null
  }
}

async function main() {
  const force = process.argv.includes('--force')
  await mkdir(OUTPUT_DIR, { recursive: true })

  const records = []
  for (const asset of EXPECTED_ASSETS) {
    const file = path.join(OUTPUT_DIR, asset.name)
    const existing = await readExisting(file)
    const existingHash = existing ? sha256(existing) : null

    if (!force && existing && existingHash === asset.sha256) {
      console.log(`skip   ${asset.name}（取得済み・ハッシュ一致）`)
      records.push({ ...asset, status: 'cached' })
      continue
    }
    if (!force && existing && existingHash !== asset.sha256) {
      throw new Error(
        `${asset.name} のハッシュが記録と一致しません（${existingHash}）。` +
          '上流の更新か破損です。内容を確認し、必要なら --force で再取得してください。',
      )
    }

    console.log(`fetch  ${asset.url}`)
    const response = await fetch(asset.url)
    if (!response.ok) throw new Error(`${asset.name}: HTTP ${response.status}`)
    const buffer = Buffer.from(await response.arrayBuffer())

    if (asset.name.endsWith('.glb')) assertGlb(buffer, asset.name)
    else assertJson(buffer, asset.name)

    const hash = sha256(buffer)
    if (hash !== asset.sha256 || buffer.length !== asset.bytes) {
      throw new Error(
        `${asset.name}: 取得内容が記録と一致しません（${buffer.length} バイト / ${hash}、` +
          `期待値 ${asset.bytes} バイト / ${asset.sha256}）。保存せずに停止しました。`,
      )
    }

    await writeFile(file, buffer)
    console.log(`save   ${asset.name}（${buffer.length} バイト）`)
    records.push({ ...asset, status: 'downloaded' })
  }

  const source = {
    ...SOURCE,
    assets: records.map(({ name, url, bytes, sha256, status }) => ({
      name,
      url,
      bytes,
      sha256,
      status,
    })),
    note:
      'ファイルは固定URL・固定ハッシュで取得する。取得日・ハッシュ・バイト数はこの記録の値であり、' +
      'アプリ実行時に上流へは接続しない。',
  }
  await writeFile(path.join(OUTPUT_DIR, 'source.json'), `${JSON.stringify(source, null, 2)}\n`)
  console.log(`save   source.json`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
