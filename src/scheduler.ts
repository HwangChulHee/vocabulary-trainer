import { createEmptyCard, fsrs, State, type Card } from 'ts-fsrs'
import { eventOrder, type Backup, type Config, type Grade, type Review } from './model'
import type { Flags, Preferences } from './storage'

export const grades = [1, 2, 3, 4] as const
const engine = (config: Config) => fsrs({ request_retention: config.retention,
  learning_steps: ['1m', '10m'], relearning_steps: ['10m'], enable_short_term: true, enable_fuzz: false })
export const advance = (card: Card, grade: Grade, date: Date, config: Config) => engine(config).next(card, date, grade).card
export const studyDay = (date: Date | string) => new Date(new Date(date).getTime() + 5 * 3_600_000).toISOString().slice(0, 10)

export function activeRates(reviews: Review[]) {
  const undone = new Set(reviews.flatMap(event => event.type === 'undo' ? [event.targetEventId] : []))
  return reviews.filter((event): event is Exclude<Review, {type:'undo'}> => event.type !== 'undo' && !undone.has(event.eventId)).sort(eventOrder)
}
export function replay(data: Backup) {
  const configs = new Map(data.configs.map(config => [config.id, config]))
  const cards = new Map<string, Card>(data.cards.map(card => [card.id, createEmptyCard(new Date(card.createdAt))]))
  for (const event of activeRates(data.reviews)) {
    if (event.mode !== 'scheduled') continue
    const date = new Date(event.reviewedAt)
    const card = cards.get(event.cardId)!
    cards.set(event.cardId, event.type === 'reset' ? createEmptyCard(date) :
      advance(card, event.rating, date, configs.get(event.configVersion)!))
  }
  return cards
}
export function deckCards(data: Backup, root: string): Set<string> {
  const children = data.decks.filter(deck => deck.parentId === root)
  return new Set([...(data.decks.find(deck => deck.id === root)?.cardIds ?? []),
    ...children.flatMap(deck => [...deckCards(data, deck.id)])])
}
export function studyProgress(data: Backup, states: Map<string, Card>, deck: string) {
  const allowed = deck ? deckCards(data, deck) : null
  const words = new Set(data.vocabulary.filter(word => word.status === 'active').map(word => word.id))
  const total = new Set<string>()
  const studied = new Set<string>()
  const memorized = new Set<string>()
  for (const card of data.cards) {
    if (card.status === 'archived' || !words.has(card.vocabularyId) || (allowed && !allowed.has(card.id))) continue
    total.add(card.vocabularyId)
    const state = states.get(card.id)?.state
    if (state === undefined || state === State.New) continue
    studied.add(card.vocabularyId)
    if (state === State.Review) memorized.add(card.vocabularyId)
  }
  return { total: total.size, studied: studied.size, memorized: memorized.size }
}

export function available(data: Backup, flags: Flags[], deck: string) {
  const allowed = deck ? deckCards(data, deck) : null
  const suspended = new Set(flags.filter(flag => flag.suspended).map(flag => flag.id))
  const active = new Set(data.vocabulary.filter(word => word.status === 'active').map(word => word.id))
  return data.cards.filter(card => card.status === 'active' && active.has(card.vocabularyId) &&
    !suspended.has(card.id) && (!allowed || allowed.has(card.id)))
}
export function queue(data: Backup, flags: Flags[], deck: string, prefs: Preferences, now: Date) {
  const states = replay(data)
  const pool = available(data, flags, deck).map(card => ({ entry: card, state: states.get(card.id)! }))
    .sort((a, b) => a.state.due.getTime() - b.state.due.getTime())
  const today = studyDay(now)
  const prior = replay({ ...data, reviews: data.reviews.filter(event => studyDay(event.reviewedAt) < today) })
  const studied = new Set(activeRates(data.reviews).filter(e => e.type === 'rate' && e.mode === 'scheduled' &&
    studyDay(e.reviewedAt) === today).map(e => e.cardId))
  const used = (state: State) => [...studied].filter(id => prior.get(id)?.state === state).length
  const cap = (limit: number, state: State) => limit ? Math.max(0, limit - used(state)) : Infinity
  const learning = pool.filter(c => c.state.due <= now && (c.state.state === State.Learning || c.state.state === State.Relearning))
  const reviews = pool.filter(c => c.state.due <= now && c.state.state === State.Review).slice(0, cap(prefs.reviewLimit, State.Review))
  const fresh = pool.filter(c => c.state.state === State.New).slice(0, cap(prefs.newLimit, State.New))
  return { learning, reviews, fresh, ids: [...learning, ...reviews, ...fresh].map(item => item.entry.id) }
}
export function interval(now: Date, due: Date) {
  const minutes = Math.max(1, Math.round((due.getTime() - now.getTime()) / 60_000))
  if (minutes < 60) return minutes + '분'
  if (minutes < 1440) return Math.round(minutes / 60) + '시간'
  return Math.round(minutes / 1440) + '일'
}
