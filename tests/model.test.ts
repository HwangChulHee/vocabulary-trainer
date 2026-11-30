import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyCatalog, normalize, validateCatalog } from '../src/model'

test('empty catalog passes and accents retain distinct identity', () => {
  assert.deepEqual(validateCatalog(emptyCatalog), emptyCatalog)
  assert.notEqual(normalize(' Résumé '), normalize('resume'))
})

test('unknown card references fail validation', () => {
  const id = crypto.randomUUID()
  assert.throws(() => validateCatalog({ ...emptyCatalog, decks: [{ id, parentId: null,
    name: 'Test', sortOrder: 0, cardIds: [id] }] }), /카드 참조/)
})
