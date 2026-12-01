import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEmptyCard, State } from 'ts-fsrs'
import { defaultConfig, type Backup, type Review } from '../src/model'
import { advance, replay, queue, studyDay, studyProgress } from '../src/scheduler'
import { append, db, defaults, exportBackup, importData, mergeFlags, snapshot, TrainerDB } from '../src/storage'
import { mergeRemoteData, restoreFromGitHub, reviewPath, synchronize } from '../src/sync'
import { decryptSync, encryptSync, encryptedPath } from '../src/encryption'

const date = new Date('2026-03-10T00:00:00.000Z')
const at = date.toISOString()
const vocabularyId = crypto.randomUUID()
const cardId = crypto.randomUUID()
const deckId = crypto.randomUUID()
const data: Backup = { schemaVersion: 1, vocabulary: [{
  id: vocabularyId, schemaVersion: 1, text: 'lantern', normalizedText: 'lantern', type: 'word', partOfSpeech: '명사',
  senseKey: 'portable-light', pronunciation: { ko: '랜턴', segments: ['랜','턴'], stressIndices: [0], locale: 'en-US' },
  meanings: ['휴대용 등'], examples: [{ en: 'Nina hung a lantern by the gate.', ko: '니나는 문 옆에 등불을 걸었다.' }],
  relations: [], collocations: [], notes: '', tags: [], sources: [], createdAt: at, updatedAt: at, status: 'active'
}], cards: [{ id: cardId, vocabularyId, direction: 'en_ko', status: 'active', createdAt: at }],
  decks: [{ id: deckId, parentId: null, name: 'Fixture', sortOrder: 0, cardIds: [cardId] },
    { id: crypto.randomUUID(), parentId: deckId, name: 'Child', sortOrder: 0, cardIds: [cardId] }],
  reviews: [], configs: [defaultConfig] }
const event = { eventId: crypto.randomUUID(), deviceId: crypto.randomUUID(), cardId, reviewedAt: at,
  configVersion: 'default', schedulerVersion: '5.4.2', type: 'rate', rating: 3, mode: 'scheduled' } as const

test('independent card flags merge across devices and survive encryption', async () => {
  const later = new Date(date.getTime() + 1000).toISOString()
  const newest = new Date(date.getTime() + 2000).toISOString()
  const bookmarked = { id: cardId, bookmarked: true, updatedAt: at }
  const suspended = { id: cardId, suspended: true, updatedAt: later, suspendedAt: later }
  const flags = mergeFlags([bookmarked], [suspended])
  assert.deepEqual(mergeFlags([suspended], [bookmarked]), flags)
  assert.deepEqual(flags, [{ id: cardId, bookmarked: true, bookmarkedAt: at, suspended: true, suspendedAt: later, updatedAt: later }])
  const cleared = mergeFlags(flags, [{ id: cardId, bookmarked: false, updatedAt: newest }])
  assert.equal(cleared[0].bookmarked, false)
  assert.equal(cleared[0].suspended, true)
  assert.deepEqual((await decryptSync(await encryptSync(data, cleared, 'test secret'), 'test secret')).flags, cleared)
})

test('JSON backup restores reviews and flags and tracks imported changes', async () => {
  const first = new TrainerDB(crypto.randomUUID())
  const second = new TrainerDB(crypto.randomUUID())
  try {
    const flags = [{ id: cardId, bookmarked: false, suspended: true, updatedAt: at }]
    await importData({ ...data, reviews: [event] }, false, first, flags)
    const file = JSON.parse(JSON.stringify(await exportBackup(first)))
    await assert.rejects(importData(file.backup, true, second, [{ id: deckId, bookmarked: true }]), /카드 상태 참조 오류/)
    assert.equal((await snapshot(second)).cards.length, 0)
    await importData(file.backup, true, second, file.flags)
    assert.deepEqual((await exportBackup(second)).flags, flags)
    assert.deepEqual((await snapshot(second)).reviews, [event])
    assert.equal(await second.outbox.count(), 1)
    assert.equal(await second.pendingChanges.count(), data.vocabulary.length + data.cards.length + data.decks.length + flags.length)
  } finally {
    await first.delete()
    await second.delete()
  }
})

test('FSRS steps, graduation and relearning', () => {
  const initial = createEmptyCard(date)
  assert.equal(advance(initial, 1, date, defaultConfig).due.getTime() - date.getTime(), 60_000)
  const learning = advance(initial, 3, date, defaultConfig)
  assert.equal(learning.due.getTime() - date.getTime(), 600_000)
  assert.equal(learning.state, State.Learning)
  const graduated = advance(learning, 3, learning.due, defaultConfig)
  assert.equal(graduated.state, State.Review)
  const relearning = advance(graduated, 1, graduated.due, defaultConfig)
  assert.equal(relearning.state, State.Relearning)
  assert.equal(relearning.due.getTime() - graduated.due.getTime(), 600_000)
})

test('custom mode and undo leave the schedule untouched', () => {
  const custom: Review = { ...event, eventId: crypto.randomUUID(), mode: 'custom' }
  const { rating, ...rest } = event
  assert.equal(rating, 3)
  const undo: Review = { ...rest, type: 'undo', eventId: crypto.randomUUID(), reviewedAt: '2026-03-10T00:00:01.000Z', targetEventId: event.eventId }
  assert.equal(replay({ ...data, reviews: [undo, custom, event] }).get(cardId)?.state, State.New)
  assert.deepEqual(queue(data, [], deckId, defaults, date).ids, [cardId])
  assert.equal(studyDay('2026-03-09T18:59:59.000Z'), '2026-03-09')
  assert.equal(studyDay('2026-03-09T19:00:00.000Z'), '2026-03-10')
})

test('offline event and outbox survive reopen, invalid event rolls back', async () => {
  const name = 'trainer-' + crypto.randomUUID()
  const database = new TrainerDB(name)
  await importData(data, false, database)
  await append(event, defaultConfig, database)
  await assert.rejects(append({ ...event, eventId: crypto.randomUUID(), cardId: crypto.randomUUID() }, defaultConfig, database))
  database.close()
  const reopened = new TrainerDB(name)
  assert.deepEqual((await snapshot(reopened)).reviews, [event])
  assert.deepEqual(await reopened.outbox.toArray(), [{eventId: event.eventId}])
  await reopened.delete()
})

test('two devices preserve concurrent reviews and deduplicate acknowledged events', () => {
  const other = { ...event, eventId: crypto.randomUUID(), deviceId: crypto.randomUUID(), rating: 2 as const }
  const remote = { ...data, reviews: [event] }
  const local = { ...data, reviews: [event, other] }
  const merged = mergeRemoteData(remote, local)
  assert.equal(merged.reviews.length, 2)
  assert.deepEqual(replay(merged), replay({ ...merged, reviews: [...merged.reviews].reverse() }))
  assert.throws(() => mergeRemoteData(remote, { ...local, reviews: [{ ...event, rating: 1 }] }), /동일 ID/)
  assert.deepEqual(mergeRemoteData({ ...data, vocabulary: [], cards: [], decks: [] }, local).reviews, local.reviews)
})

test('expired authentication preserves outbox and stale GitHub HEAD is retried without force', async t => {
  await importData(data)
  await append(event, defaultConfig)
  const password = 'test-password-with-enough-characters'
  let expired = true
  let attempts = 0
  let trees = 0
  const other = { ...event, eventId: crypto.randomUUID(), deviceId: crypto.randomUUID(), rating: 2 as const }
  const blob = (value: unknown) => ({ encoding: 'base64', content: Buffer.from(JSON.stringify(value)).toString('base64') })
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname.split('/vocabulary-trainer')[1]
    if (expired) return new Response(null, { status: 401 })
    if (path === '') return Response.json({ private: false, permissions: { push: true } })
    if (path === '/git/ref/heads/main') return Response.json({ object: { sha: 'head-' + attempts } })
    if (options.method === 'GET' && path.startsWith('/git/commits/')) {
      return Response.json({ sha: 'head-' + attempts, tree: { sha: 'tree-' + attempts } })
    }
    const { schemaVersion, vocabulary, cards, decks } = data
    if (path === '/git/blobs/catalog') return Response.json(blob({ schemaVersion, vocabulary, cards, decks }))
    if (path === '/git/blobs/reviews') return Response.json(blob({ schemaVersion, records: [other] }))
    if (options.method === 'GET' && path.startsWith('/git/trees/')) {
      return Response.json({ truncated: false, tree: [{ path: 'data/catalog.json', sha: 'catalog', type: 'blob' },
        ...(attempts ? [{ path: reviewPath(other), sha: 'reviews', type: 'blob' }] : [])] })
    }
    const payload = JSON.parse(String(options.body))
    if (path === '/git/trees') {
      assert.equal(payload.base_tree, 'tree-' + attempts)
      assert.deepEqual(payload.tree.map((entry: {path: string}) => entry.path), [encryptedPath])
      const encrypted = JSON.parse(payload.tree[0].content)
      assert.equal(encrypted.ciphertext.includes('lantern'), false)
      const { data: decoded } = await decryptSync(encrypted, password)
      assert.equal(decoded.reviews.length, attempts + 1)
      trees++
      return Response.json({ sha: 'new-tree' })
    }
    if (path === '/git/commits') {
      assert.deepEqual(payload.parents, ['head-' + attempts])
      return Response.json({ sha: 'new-head' })
    }
    assert.equal(path, '/git/refs/heads/main')
    assert.equal(options.method, 'PATCH')
    assert.equal(payload.force, false)
    return attempts++ ? Response.json({ object: { sha: 'new-head' } }) : new Response(null, { status: 422 })
  })
  try {
    await assert.rejects(synchronize('test-token', password), /401/)
    assert.equal(await db.outbox.count(), 1)
    expired = false
    assert.deepEqual(await synchronize('test-token', password), {
      committed: true, uploadedReviews: 1, downloadedReviews: 1, downloadedWords: 0, updatedWords: 0
    })
    assert.equal(trees, 2)
    assert.equal(await db.outbox.count(), 0)
    assert.equal((await snapshot()).reviews.length, 2)
  } finally {
    await db.delete()
  }
})

test('password encryption authenticates the data and uses a different salt and nonce per write', async () => {
  const password = 'example-password-for-tests'
  const first = await encryptSync(data, [{ id: cardId, suspended: true }], password)
  const second = await encryptSync(data, [{ id: cardId, suspended: true }], password)
  assert.notEqual(first.salt, second.salt)
  assert.notEqual(first.iv, second.iv)
  assert.equal((await decryptSync(first, password)).flags[0].suspended, true)
  await assert.rejects(decryptSync(first, 'wrong password'), /암호화 비밀번호/)
})
test('a fresh device pulls encrypted decks, cards, review history and flags with no local import', async t => {
  const password = '2468'
  const flags = [{ id: cardId, bookmarked: true, suspended: true, updatedAt: event.reviewedAt }]
  let encrypted = await encryptSync({ ...data, reviews: [event] }, flags, password)
  let blobSha = 'data'
  let downloads = 0
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(options.method, 'GET')
    const path = new URL(url).pathname.split('/vocabulary-trainer')[1]
    if (!path) return Response.json({ private: false, permissions: { push: true } })
    if (path === '/git/ref/heads/main') return Response.json({ object: { sha: 'head' } })
    if (path === '/git/commits/head') return Response.json({ sha: 'head', tree: { sha: 'tree' } })
    if (path === '/git/trees/tree') return Response.json({ truncated: false, tree: [{ path: encryptedPath, sha: blobSha, type: 'blob' }] })
    assert.equal(path, '/git/blobs/' + blobSha)
    downloads++
    return Response.json({ encoding: 'base64', content: Buffer.from(JSON.stringify(encrypted)).toString('base64') })
  })
  try {
    await db.open()
    assert.equal((await snapshot()).cards.length, 0)
    await assert.rejects(synchronize('test-token', 'wrong-password'), /암호화 비밀번호/)
    assert.equal((await snapshot()).cards.length, 0)
    assert.deepEqual(await synchronize('test-token', password), {
      committed: false, uploadedReviews: 0, downloadedReviews: 1, downloadedWords: 1, updatedWords: 0
    })
    const pulled = await snapshot()
    assert.deepEqual(pulled.decks, data.decks)
    assert.deepEqual(pulled.vocabulary, data.vocabulary)
    assert.deepEqual(pulled.cards, data.cards)
    assert.deepEqual(pulled.reviews, [event])
    assert.deepEqual(await db.flags.toArray(), flags)
    const downloaded = downloads
    assert.equal((await synchronize('test-token', password)).updatedWords, 0)
    assert.equal(downloads, downloaded)
    blobSha = 'updated-data'
    const vocabulary = data.vocabulary.map(word => ({
      ...word, notes: 'New comparison', updatedAt: '2099-01-01T00:00:00.000Z'
    }))
    encrypted = await encryptSync({ ...data, vocabulary, reviews: [event] }, flags, password)
    assert.equal((await synchronize('test-token', password)).updatedWords, vocabulary.length)
    assert.equal(downloads, downloaded + 1)
    assert.deepEqual((await snapshot()).vocabulary, vocabulary)
    assert.equal(replay(pulled).get(cardId)?.state, State.Learning)
    assert.equal(await db.outbox.count(), 0)
  } finally {
    await db.delete()
  }
})

test('password-only restore uses an anonymous read and keeps pending local reviews', async t => {
  const password = 'example-recovery-password'
  const pending = { ...event, eventId: crypto.randomUUID(), deviceId: crypto.randomUUID() }
  const flags = [{ id: cardId, bookmarked: true }]
  const encrypted = await encryptSync({ ...data, reviews: [event] }, flags, password)
  const request = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/.+\/main\/data\/sync\.encrypted\.json$/)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.headers, undefined)
    assert.equal(options.method, undefined)
    return Response.json(encrypted)
  })
  await db.open()
  try {
    await importData(data)
    await append(pending, defaultConfig)
    await assert.rejects(restoreFromGitHub('wrong password'), /암호화 비밀번호/)
    await restoreFromGitHub(password)
    assert.deepEqual(new Set((await snapshot()).reviews), new Set([event, pending]))
    assert.deepEqual(await db.flags.toArray(), flags)
    assert.deepEqual(await db.outbox.toArray(), [{ eventId: pending.eventId }])
    assert.equal(request.mock.callCount(), 2)
    await assert.rejects(synchronize('토큰 값', password), /PAT 입력란/)
    assert.equal(request.mock.callCount(), 2)
  } finally {
    await db.delete()
  }
})

test('word progress counts unique vocabulary across repeated decks and both card directions', () => {
  const reverse = { ...data.cards[0], id: crypto.randomUUID(), direction: 'ko_en' as const }
  const reverseRate = { ...event, eventId: crypto.randomUUID(), cardId: reverse.id }
  const good = { ...event, rating: 4 as const }
  const studied = { ...data, cards: [...data.cards, reverse], reviews: [good, reverseRate] }
  assert.deepEqual(studyProgress(studied, replay(studied), deckId), { total: 1, studied: 1, memorized: 1 })
  assert.deepEqual(studyProgress(studied, replay(studied), ''), { total: 1, studied: 1, memorized: 1 })
  const lapse = { ...event, eventId: crypto.randomUUID(), rating: 1 as const, reviewedAt: '2026-03-20T00:00:00.000Z' }
  const relearning = { ...studied, reviews: [...studied.reviews, lapse] }
  assert.deepEqual(studyProgress(relearning, replay(relearning), deckId), { total: 1, studied: 1, memorized: 0 })
})
