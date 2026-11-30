import { encryptedPath, validateEnvelope } from '../src/encryption'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { backup, catalog, defaultConfig, review, validateBackup, validateCatalog } from '../src/model'

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))
const dayFile = z.strictObject({ schemaVersion: z.literal(1), records: z.array(review) })
if (process.argv[2] === '--schema') {
  for (const [name, schema] of Object.entries({ catalog, backup })) {
    writeFileSync('schemas/' + name + '.json', JSON.stringify(z.toJSONSchema(schema), null, 2) + '\n')
  }
} else {
  const path = process.argv[2] ?? 'data/catalog.json'
  const data = read(path)
  const result = typeof data === 'object' && data !== null && 'reviews' in data ? validateBackup(data) : validateCatalog(data)
  if (!process.argv[2]) {
    if (existsSync(encryptedPath)) validateEnvelope(read(encryptedPath))
    const root = 'data/reviews'
    const reviews = existsSync(root) ? readdirSync(root, { recursive: true, withFileTypes: true })
      .filter(item => item.isFile()).flatMap(item => {
        const path = join(item.parentPath, item.name).replaceAll('\\', '/')
        if (!/^data\/reviews\/\d{4}\/\d{2}\/\d{2}\.json$/.test(path)) throw new Error('평가 파일 경로 오류: ' + path)
        const { records } = dayFile.parse(read(path))
        if (records.some(event => event.reviewedAt.slice(0,10).replaceAll('-', '/') !== path.slice(13,-5))) {
          throw new Error('평가 파일 날짜 오류: ' + path)
        }
        return records
      }) : []
    const configs = existsSync('data/settings.json') ? read('data/settings.json') : [defaultConfig]
    validateBackup({ ...result, reviews, configs })
  }
  console.log(path, result.vocabulary.length, 'words,', result.cards.length, 'cards,', result.decks.length, 'decks')
}
