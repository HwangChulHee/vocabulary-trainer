import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decryptSync, encryptSync, encryptedPath } from '../src/encryption'
import { normalize, validateBackup, validateCatalog } from '../src/model'

type Batch = { sourceId: string; chapterId: string; pages: {
  pdfPage: number; printedPage?: number; expectedHeadwords?: number; status: string
  entries?: { text: string; pos: string; sense: string; number?: string }[]
}[] }
const inputs = process.argv.slice(2)
if (!inputs.length) throw new Error('사용법: tsx scripts/prepare-import.ts .private/배치.json [...]')
const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '')
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))
const write = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value) + '\n')
const { data: original, flags } = await decryptSync(read(encryptedPath), password)
const { reviews, configs, ...baseline } = original
mkdirSync('.private', { recursive: true })
const stage = mkdtempSync('.private/staged-import-')
const baselinePath = join(stage, 'baseline.json')
const catalogPath = join(stage, 'catalog.json')
write(baselinePath, baseline)
let catalog = baseline

for (const [i, input] of inputs.entries()) {
  const batch = read(input) as Batch
  const key = (text: string, pos: string) => JSON.stringify([normalize(text), normalize(pos)])
  const candidates = new Map<string, Set<string>>()
  for (const word of catalog.vocabulary) {
    const id = key(word.text, word.partOfSpeech)
    const senses = candidates.get(id) ?? new Set<string>()
    senses.add(word.senseKey)
    candidates.set(id, senses)
  }
  for (const page of batch.pages) {
    const entries = page.entries ?? []
    if (page.expectedHeadwords !== undefined && new Set(entries.map(entry => entry.number).filter(Boolean)).size !== page.expectedHeadwords) {
      throw new Error('표제어 수 불일치: PDF ' + page.pdfPage)
    }
    for (const entry of entries) {
      const known = candidates.get(key(entry.text, entry.pos))
      if (entry.sense === '=') {
        if (known?.size !== 1) throw new Error('병합할 의미를 명시하세요: ' + entry.text)
        entry.sense = [...known][0]
      } else if (entry.sense.startsWith('!')) {
        entry.sense = entry.sense.slice(1)
      } else if (known?.size && !known.has(entry.sense)) {
        throw new Error('기존 의미를 선택하거나 새 의미에 !를 붙이세요: ' + entry.text + ' (' + [...known].join(', ') + ')')
      }
    }
  }
  const prepared = join(stage, 'batch-' + (i + 1) + '.json')
  write(prepared, batch)
  const importer = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/import-batch.ts', prepared,
    catalogPath.replaceAll('\\', '/'), baselinePath], { stdio: ['ignore', 'inherit', 'inherit'] })
  if (importer.status !== 0) throw importer.error ?? new Error('배치 등록 실패')
  catalog = validateCatalog(read(catalogPath))
  for (const page of batch.pages.filter(page => page.status === 'entries')) {
    const sources = catalog.vocabulary.flatMap(word => word.sources.filter(source =>
      source.sourceId === batch.sourceId && source.chapterId === batch.chapterId &&
      source.page === (page.printedPage ?? page.pdfPage)))
    assert.equal(sources.length, page.entries?.length, '출처 항목 수: PDF ' + page.pdfPage)
  }
}

const backup = validateBackup({ ...catalog, reviews, configs })
const envelope = await encryptSync(backup, flags, password)
const check = await decryptSync(envelope, password)
assert.deepEqual(check.data, backup)
assert.deepEqual(check.flags, flags)
assert.deepEqual(check.data.reviews, original.reviews)
assert.deepEqual(check.data.configs, original.configs)
const cards = new Map(check.data.cards.map(card => [card.id, card]))
for (const card of original.cards) assert.deepEqual(cards.get(card.id), card)
const encryptedOutput = join(stage, 'sync.encrypted.json')
write(encryptedOutput, envelope)
console.log(JSON.stringify({ stage, encryptedOutput, words: backup.vocabulary.length,
  added: backup.vocabulary.length - original.vocabulary.length, reviews: reviews.length, verified: true }))
