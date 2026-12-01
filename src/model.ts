import { z } from 'zod'

const uuid = z.uuid()
const utc = z.iso.datetime({ precision: 3 })
const label = z.string().trim().min(1)
const pair = z.strictObject({ en: label, ko: label })
export const normalize = (text: string) => text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
export const vocabulary = z.strictObject({
  id: uuid, schemaVersion: z.literal(1), text: label, normalizedText: label,
  type: z.enum(['word','phrase','phrasal_verb']), partOfSpeech: label, senseKey: label,
  pronunciation: z.strictObject({ ko: label, segments: z.array(label).min(1),
    stressIndices: z.array(z.int().nonnegative()), locale: z.literal('en-US'), ipa: label.optional() }),
  meanings: z.array(label).min(1), examples: z.array(pair).min(1),
  relations: z.array(z.strictObject({ targetId: uuid.optional(), text: label,
    type: z.enum(['derivative','synonym','antonym','confusable']) })),
  collocations: z.array(pair), notes: z.string(), tags: z.array(label),
  sources: z.array(z.strictObject({ sourceId: label, chapterId: label, page: z.int().positive().optional(),
    entryNumber: label.optional(), frequency: label.optional() })),
  createdAt: utc, updatedAt: utc, status: z.enum(['active','archived'])
})
export const card = z.strictObject({ id: uuid, vocabularyId: uuid, direction: z.enum(['en_ko','ko_en']),
  createdAt: utc, status: z.enum(['active','suspended','archived']) })
export const deck = z.strictObject({ id: uuid, parentId: uuid.nullable(), name: label,
  sortOrder: z.int(), cardIds: z.array(uuid) })
const eventBase = { eventId: uuid, cardId: uuid, reviewedAt: utc, deviceId: uuid,
  mode: z.enum(['scheduled','custom']), schedulerVersion: z.literal('5.4.2'), configVersion: label }
export const review = z.discriminatedUnion('type', [
  z.strictObject({ ...eventBase, type: z.literal('rate'), rating: z.union([z.literal(1),z.literal(2),z.literal(3),z.literal(4)]),
    durationMs: z.int().nonnegative().optional() }),
  z.strictObject({ ...eventBase, type: z.literal('undo'), targetEventId: uuid }),
  z.strictObject({ ...eventBase, type: z.literal('reset'), mode: z.literal('scheduled') })
])
export const catalog = z.strictObject({ schemaVersion: z.literal(1), vocabulary: z.array(vocabulary),
  cards: z.array(card), decks: z.array(deck) })
export const config = z.strictObject({ id: label, retention: z.number().min(0.7).max(0.99) })
export const backup = z.strictObject({ ...catalog.shape, reviews: z.array(review), configs: z.array(config) })
export type Catalog = z.infer<typeof catalog>
export type Vocabulary = z.infer<typeof vocabulary>
export type Review = z.infer<typeof review>
export type Config = z.infer<typeof config>
export type Backup = z.infer<typeof backup>
export type Grade = Extract<Review, {type:'rate'}>['rating']
export const emptyCatalog: Catalog = { schemaVersion: 1, vocabulary: [], cards: [], decks: [] }
export const defaultConfig: Config = { id: 'default', retention: 0.9 }

function index<T>(items: T[], key: (item: T) => string, label: string) {
  const result = new Map(items.map(item => [key(item), item]))
  if (result.size !== items.length) throw new Error(label + ' 중복')
  return result
}
export function validateCatalog(value: unknown): Catalog {
  const data = catalog.parse(value)
  const words = index(data.vocabulary, word => word.id, '어휘 ID')
  const cards = index(data.cards, card => card.id, '카드 ID')
  const decks = index(data.decks, deck => deck.id, '단어장 ID')
  index(data.vocabulary, w => JSON.stringify([w.normalizedText, normalize(w.partOfSpeech), w.senseKey]), '어휘 의미')
  index(data.cards, c => c.vocabularyId + c.direction, '카드 방향')
  for (const word of words.values()) {
    if (word.normalizedText !== normalize(word.text)) throw new Error('표제어 정규화 오류: ' + word.text)
    const { segments, stressIndices } = word.pronunciation
    if (new Set(stressIndices).size !== stressIndices.length || stressIndices.some(i => i >= segments.length)) {
      throw new Error('발음 강세 범위 오류: ' + word.text)
    }
    for (const relation of word.relations) {
      if (relation.targetId && (!words.has(relation.targetId) || relation.targetId === word.id)) {
        throw new Error('관련 어휘 참조 오류: ' + word.text)
      }
    }
  }
  for (const card of cards.values()) if (!words.has(card.vocabularyId)) throw new Error('어휘 참조 오류')
  for (const item of decks.values()) {
    if (new Set(item.cardIds).size !== item.cardIds.length || item.cardIds.some(id => !cards.has(id))) {
      throw new Error('단어장 카드 참조 오류: ' + item.name)
    }
    const visited = new Set([item.id])
    let parent = item.parentId
    while (parent) {
      const ancestor = decks.get(parent)
      if (!ancestor || visited.has(parent)) throw new Error('단어장 부모 참조 오류: ' + item.name)
      visited.add(parent)
      parent = ancestor.parentId
    }
  }
  return data
}

export const eventOrder = (a: Review, b: Review) =>
  a.reviewedAt.localeCompare(b.reviewedAt) || a.eventId.localeCompare(b.eventId)

const flagsSchema = z.array(z.strictObject({ id: z.uuid(), suspended: z.boolean().optional(),
  bookmarked: z.boolean().optional(), updatedAt: z.iso.datetime({ precision: 3 }).optional(),
  bookmarkedAt: z.iso.datetime({ precision: 3 }).optional(), suspendedAt: z.iso.datetime({ precision: 3 }).optional() }))
export type Flags = z.infer<typeof flagsSchema>[number]

export function validateFlags(value: unknown, data: Backup) {
  const flags = flagsSchema.parse(value)
  const cards = new Set(data.cards.map(card => card.id))
  if (new Set(flags.map(flag => flag.id)).size !== flags.length ||
      flags.some(flag => !cards.has(flag.id))) throw new Error('카드 상태 참조 오류')
  return flags
}

export function validateBackup(value: unknown): Backup {
  const data = backup.parse(value)
  const { reviews, configs, ...collection } = data
  validateCatalog(collection)
  const cards = new Set(data.cards.map(c => c.id))
  const versions = index(configs, c => c.id, '설정 버전')
  const events = index(reviews, e => e.eventId, '평가 이벤트 ID')
  for (const event of reviews) {
    if (!cards.has(event.cardId) || !versions.has(event.configVersion)) throw new Error('평가 참조 오류')
    if (event.type === 'undo') {
      const target = events.get(event.targetEventId)
      if (target?.type !== 'rate' || target.cardId !== event.cardId ||
          target.mode !== event.mode || eventOrder(target, event) >= 0) throw new Error('취소 참조 오류')
    }
  }
  return data
}
