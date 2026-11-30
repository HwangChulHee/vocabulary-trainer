import Dexie, { type EntityTable } from 'dexie'
import { defaultConfig, emptyCatalog, normalize, validateBackup, type Backup, type Catalog, type Config, type Review } from './model'

export type Flags = { id: string; suspended?: boolean; bookmarked?: boolean }
export type Preferences = { id: 'preferences'; retention: number; newLimit: number; reviewLimit: number;
  theme: 'light'|'dark'|'system'; pronunciation: boolean; examples: boolean }

export const defaults: Preferences = { id: 'preferences', retention: .9, newLimit: 0, reviewLimit: 0,
  theme: 'system', pronunciation: true, examples: true }

export class TrainerDB extends Dexie {
  collections!: EntityTable<Catalog & { id: string }, 'id'>
  reviews!: EntityTable<Review, 'eventId'>
  outbox!: EntityTable<{eventId: string}, 'eventId'>
  configs!: EntityTable<Config, 'id'>
  flags!: EntityTable<Flags, 'id'>
  preferences!: EntityTable<Preferences, 'id'>
  meta!: EntityTable<{id: string; value: string}, 'id'>

  constructor(name = 'vocabulary-trainer') {
    super(name)
    this.version(1).stores({ collections: 'id', reviews: 'eventId,cardId,reviewedAt',
      outbox: 'eventId', configs: 'id', flags: 'id', preferences: 'id', meta: 'id' })
  }
}

export const db = new TrainerDB()

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
  })
}

export function stableUnion<T>(first: T[], second: T[], key: (row: T) => string,
  onConflict: (existing: T, incoming: T) => T = (a, b) => {
    if (canonicalJson(a) !== canonicalJson(b)) throw new Error('동일 ID에 서로 다른 내용이 있습니다.')
    return a
  }) {
  const merged = new Map(first.map(row => [key(row), row]))
  for (const row of second) {
    const id = key(row)
    const current = merged.get(id)
    merged.set(id, current === undefined ? row : onConflict(current, row))
  }
  return [...merged.values()]
}

export function mergeCatalog(a: Catalog, b: Catalog): Catalog {
  return {
    schemaVersion: 1,
    vocabulary: stableUnion(a.vocabulary, b.vocabulary, w => w.id, (old, next) => {
      if (old.createdAt !== next.createdAt) throw new Error('어휘 ID 충돌: ' + old.text)
      if (old.updatedAt === next.updatedAt) {
        const { sources: oldSources, ...oldFields } = old
        const { sources: nextSources, ...nextFields } = next
        if (canonicalJson(oldFields) !== canonicalJson(nextFields)) throw new Error('어휘 수정 충돌: ' + old.text)
        return { ...oldFields, sources: stableUnion(oldSources, nextSources, canonicalJson) }
      }
      return { ...(old.updatedAt > next.updatedAt ? old : next),
        sources: stableUnion(old.sources, next.sources, canonicalJson) }
    }),
    cards: stableUnion(a.cards, b.cards, c => c.id),
    decks: stableUnion(a.decks, b.decks, d => d.id, (old, next) => {
      if (old.name !== next.name || old.parentId !== next.parentId || old.sortOrder !== next.sortOrder) {
        throw new Error('단어장 수정 충돌: ' + old.name)
      }
      return { ...old, cardIds: [...new Set([...old.cardIds, ...next.cardIds])] }
    })
  }
}
export async function snapshot(database = db): Promise<Backup> {
  return database.transaction('r', [database.collections, database.reviews, database.configs], async () => {
    const collection = await database.collections.get('local')
    const { vocabulary, cards, decks } = collection ?? emptyCatalog
    return { schemaVersion: 1, vocabulary, cards, decks, reviews: await database.reviews.toArray(),
      configs: stableUnion([defaultConfig], await database.configs.toArray(), c => c.id) }
  })
}
export async function importData(input: Catalog | Backup, pending = true, database = db) {
  await database.transaction('rw', [database.collections, database.reviews, database.configs, database.outbox], async () => {
    const { reviews, configs, ...old } = await snapshot(database)
    const incomingReviews = 'reviews' in input ? input.reviews : []
    const incomingConfigs = 'configs' in input ? input.configs : []
    const merged = validateBackup({ ...mergeCatalog(old, input),
      reviews: stableUnion(reviews, incomingReviews, e => e.eventId),
      configs: stableUnion(configs, incomingConfigs, c => c.id) })
    const { reviews: records, configs: versions, ...collection } = merged
    await database.collections.put({ ...collection, id: 'local' })
    await database.configs.bulkPut(versions)
    await database.reviews.bulkPut(records)
    if (pending) {
      const existing = new Set(reviews.map(event => event.eventId))
      await database.outbox.bulkPut(incomingReviews.filter(e => !existing.has(e.eventId)).map(e => ({ eventId: e.eventId })))
    }
  })
}
export async function append(event: Review, config: Config, database = db) {
  await database.transaction('rw', [database.reviews, database.outbox, database.configs, database.collections], async () => {
    const old = await snapshot(database)
    validateBackup({ ...old, reviews: [...old.reviews, event], configs: stableUnion(old.configs, [config], c => c.id) })
    await database.configs.put(config)
    await database.reviews.add(event)
    await database.outbox.add({ eventId: event.eventId })
  })
}
export async function deviceId(database = db) {
  return database.transaction('rw', database.meta, async () => {
    const previous = await database.meta.get('device')
    if (previous) return previous.value
    const value = crypto.randomUUID()
    await database.meta.add({ id: 'device', value })
    return value
  })
}
export async function editWord(id: string, text: string, meanings: string[]) {
  await db.transaction('rw', db.collections, async () => {
    const data = await db.collections.get('local')
    if (!data) throw new Error('단어장이 없습니다.')
    const { id: collectionId, ...catalog } = data
    const vocabulary = data.vocabulary.map(word => word.id === id ? {
      ...word, text, normalizedText: normalize(text), meanings, updatedAt: new Date().toISOString()
    } : word)
    validateBackup({ ...catalog, vocabulary, reviews: [], configs: [defaultConfig] })
    await db.collections.put({ ...catalog, vocabulary, id: collectionId })
  })
}
