/** Fetch pinned upstream FBX files; verify Git blob hashes before accepting them. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const commit = '6c7f9016bd5899ac8edafd31b9900c151df42ed6'
const base = `https://raw.githubusercontent.com/LluisV/Z-Anatomy/${commit}/Resources/Models/`
const directory = path.resolve('data/raw/z-anatomy')
const files = [
  { name: 'MuscularSystem100.fbx', bytes: 37343180, gitBlob: '2477e1b6caf97d7174762b5eec6cf1c80db64eed' },
  { name: 'Joints100.fbx', bytes: 9804796, gitBlob: '9db06d20217f4f42999dcfdf31b1f6af78dc7794' },
]
if (process.argv.includes('--skeleton')) {
  files.push({ name: 'SkeletalSystem100.fbx', bytes: 41339660, gitBlob: '7c62e45211bf3992bb7239170343e06e2b073865' })
}
const sha = (data) => createHash('sha256').update(data).digest('hex')
function validate(file, data) {
  const blob = createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')
  if (data.length !== file.bytes || blob !== file.gitBlob) throw new Error(`Upstream integrity mismatch: ${file.name}`)
}
await mkdir(directory, { recursive: true })
const receipts = []
for (const file of files) {
  const url = `${base}FBX/${file.name}`
  const target = path.join(directory, file.name)
  let data
  try { data = await readFile(target); validate(file, data) } catch { data = null }
  if (!data) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
    data = Buffer.from(await response.arrayBuffer())
    validate(file, data)
    await writeFile(target, data)
  }
  receipts.push({ ...file, url, sha256: sha(data) })
  console.log(`${file.name}: verified ${data.length} bytes`)
}
const licenseUrl = `${base}License.txt`
const response = await fetch(licenseUrl)
if (!response.ok) throw new Error(`License: HTTP ${response.status}`)
const license = await response.text()
await writeFile(path.join(directory, 'UPSTREAM-LICENSE.txt'), license, 'utf8')
await writeFile(path.join(directory, 'download.json'), JSON.stringify({
  repository: 'https://github.com/LluisV/Z-Anatomy', commit, licenseUrl,
  retrievedAt: new Date().toISOString(), files: receipts,
}, null, 2) + '\n')
