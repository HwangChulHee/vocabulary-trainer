import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
test('Pages entry point exists', () => assert.match(readFileSync('index.html', 'utf8'), /src\/main\.tsx/))
