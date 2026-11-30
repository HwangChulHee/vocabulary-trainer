import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { decryptSync, encryptSync } from '../src/encryption'
import { defaultConfig, validateBackup, validateCatalog } from '../src/model'
import { mergeCatalog } from '../src/storage'

const [input = '.private/catalog.json', baseline = 'data/sync.encrypted.json'] = process.argv.slice(2)
const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '')
const catalog = validateCatalog(JSON.parse(readFileSync(input, 'utf8')))
const previous = existsSync(baseline) ? await decryptSync(JSON.parse(readFileSync(baseline, 'utf8')), password) : undefined
const backup = validateBackup({
  ...(previous ? mergeCatalog(previous.data, catalog) : catalog),
  reviews: previous?.data.reviews ?? [],
  configs: previous?.data.configs ?? [defaultConfig]
})
const flags = previous?.flags ?? []
const envelope = await encryptSync(backup, flags, password)
await decryptSync(envelope, password)
mkdirSync('.private/github-sync', { recursive: true })
writeFileSync('.private/github-sync/sync.encrypted.json', JSON.stringify(envelope) + '\n')
console.log(backup.vocabulary.length, 'words,', backup.cards.length, 'cards,', backup.decks.length, 'decks,', backup.reviews.length, 'reviews')
