import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { normalize, validateCatalog, type Vocabulary } from '../src/model'
import { mergeCatalog } from '../src/storage'

function id(key: string) {
  const hex = createHash('sha256').update('vocabulary-trainer/v1/' + key).digest('hex')
  return hex.slice(0,8) + '-' + hex.slice(8,12) + '-8' + hex.slice(13,16) + '-a' +
    hex.slice(17,20) + '-' + hex.slice(20,32)
}
type Batch = { sourceId: string; chapterId: string; date: string; pages: {
  pdfPage: number; printedPage?: number; status: 'entries'|'cover'|'quiz'|'other'|'review'; expected: number;
  entries?: { text: string; pos: string; sense: string; meaning: string; pronunciation: string; example: string; translation: string;
    number?: string; frequency?: string; type?: Vocabulary['type']; relations?: Vocabulary['relations']; collocations?: Vocabulary['collocations'] }[];
  review?: string[];
}[] }
const [input, output, baseline = 'data/catalog.json'] = process.argv.slice(2)
if (!input || !output || !output.replaceAll('\\','/').startsWith('.private/') || output.includes('..')) {
  throw new Error('사용법: tsx scripts/import-batch.ts batch.json .private/catalog.json [baseline.json]')
}
function read(path: string) { return JSON.parse(readFileSync(path, 'utf8')) }
const batch = read(input) as Batch
let local
try { local = validateCatalog(read(output)) }
catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
const original = validateCatalog(mergeCatalog(validateCatalog(read(baseline)), local ?? {schemaVersion:1,vocabulary:[],cards:[],decks:[]}))
const existing = new Map(original.vocabulary.map(word => [JSON.stringify([word.normalizedText, normalize(word.partOfSpeech), word.senseKey]),word]))
const root = id('deck/toeic')
const parent = id('deck/' + batch.sourceId)
const chapter = id('deck/' + batch.sourceId + '/' + batch.chapterId)
const vocabulary = new Map<string, Vocabulary>()
const cards = new Map(original.cards.map(c => [c.vocabularyId + c.direction, c]))
const cardIds = new Set<string>()
const pageNumbers = new Set<number>()
const report = []
for (const page of batch.pages) {
  const entries = page.entries ?? []
  if (!Number.isInteger(page.pdfPage) || page.pdfPage < 1 || pageNumbers.has(page.pdfPage) || entries.length !== page.expected ||
      (page.status !== 'entries' && entries.length)) throw new Error('페이지 수량/분류 오류: ' + page.pdfPage)
  pageNumbers.add(page.pdfPage)
  let added = 0
  let merged = 0
  for (const entry of entries) {
    const normalizedText = normalize(entry.text)
    const key = JSON.stringify([normalizedText, normalize(entry.pos), entry.sense])
    const previous = existing.get(key)
    const wordId = previous?.id ?? id('word/' + key)
    const segments = entry.pronunciation.split(' ')
    const stressIndices = segments.flatMap((segment, i) => segment.startsWith('*') ? [i] : [])
    if (!stressIndices.length) throw new Error('강세 확인 필요: ' + entry.text)
    const clean = segments.map(s => s.replace(/^\*/, ''))
    const source = { sourceId: batch.sourceId, chapterId: batch.chapterId, page: page.printedPage ?? page.pdfPage,
      entryNumber: entry.number, frequency: entry.frequency }
    const word: Vocabulary = previous ? { ...previous, sources: [...previous.sources.filter(s =>
      s.sourceId !== source.sourceId || s.chapterId !== source.chapterId || s.page !== source.page || s.entryNumber !== source.entryNumber), source] } : {
      id: wordId, schemaVersion: 1, text: entry.text, normalizedText, type: entry.type ?? (entry.text.includes(' ') ? 'phrase' : 'word'),
      partOfSpeech: entry.pos, senseKey: entry.sense, pronunciation: { ko: clean.join(''), segments: clean, stressIndices, locale: 'en-US' },
      meanings: [entry.meaning], examples: [{ en: entry.example, ko: entry.translation }], relations: entry.relations ?? [],
      collocations: entry.collocations ?? [], notes: '', tags: [], sources: [source], createdAt: batch.date, updatedAt: batch.date, status: 'active'
    }
    existing.set(key, word)
    vocabulary.set(wordId, word)
    const card = cards.get(wordId + 'en_ko') ?? { id: id('card/' + wordId + '/en_ko'), vocabularyId: wordId,
      direction: 'en_ko' as const, status: 'active' as const, createdAt: batch.date }
    cards.set(wordId + 'en_ko', card)
    cardIds.add(card.id)
    if (previous) merged++; else added++
  }
  report.push({ pdfPage: page.pdfPage, printedPage: page.printedPage, status: page.status,
    candidates: entries.length, added, merged, review: page.review ?? [] })
}
const result = validateCatalog(mergeCatalog(original, { schemaVersion: 1, vocabulary: [...vocabulary.values()],
  cards: [...cards.values()], decks: [
    { id: root, parentId: null, name: 'TOEIC', sortOrder: 0, cardIds: [] },
    { id: parent, parentId: root, name: batch.sourceId, sortOrder: 0, cardIds: [] },
    { id: chapter, parentId: parent, name: batch.chapterId, sortOrder: 0, cardIds: [...cardIds] }
  ] }))
function write(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path + '.tmp', JSON.stringify(value, null, 2) + '\n')
  renameSync(path + '.tmp', path)
}
write(output, result)
write(output + '.' + id('report/' + batch.sourceId + '/' + batch.chapterId + '/' + basename(input) + '/' + [...pageNumbers].sort().join(',')) + '.manifest.json',
  { schemaVersion: 1, sourceId: batch.sourceId, chapterId: batch.chapterId, pages: report, verified: true })
console.log(JSON.stringify(report, null, 2))
