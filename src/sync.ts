import { defaultConfig, emptyCatalog, validateBackup, validateCatalog, type Backup, type Review } from './model'
import { db, importData, snapshot, stableUnion } from './storage'

const root = 'https://api.github.com/repos/HwangChulHee/vocabulary-trainer'
class GitError extends Error {
  constructor(readonly status: number) { super('GitHub 응답 ' + status) }
}
export function api(token = '', request = fetch) {
  return async function call<T>(path: string, data?: unknown, method = 'POST'): Promise<T> {
    const response = await request(root + path, {
      method: data === undefined ? 'GET' : method, cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data)
    })
    if (!response.ok) throw new GitError(response.status)
    return response.json() as Promise<T>
  }
}
type Tree = { sha: string; truncated: boolean; tree: { path: string; sha: string; type: string }[] }
type Commit = { sha: string; tree: { sha: string } }
type Call = ReturnType<typeof api>

async function readRemote(call: Call) {
  const { object } = await call<{object:{sha:string}}>('/git/ref/heads/main')
  const head = await call<Commit>('/git/commits/' + object.sha)
  const tree = await call<Tree>('/git/trees/' + head.tree.sha + '?recursive=1')
  if (tree.truncated) throw new Error('GitHub 파일 목록이 잘렸습니다.')
  const paths = new Map(tree.tree.filter(row => row.type === 'blob').map(row => [row.path, row.sha]))
  async function read(path: string): Promise<unknown> {
    const content = await call<{ content: string; encoding: string }>('/git/blobs/' + paths.get(path))
    if (content.encoding !== 'base64') throw new Error('지원하지 않는 GitHub 파일 인코딩입니다.')
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(content.content), c => c.charCodeAt(0))))
  }
  const catalog = paths.has('data/catalog.json') ? validateCatalog(await read('data/catalog.json')) : emptyCatalog
  const reviews: unknown[] = []
  const reviewPaths = [...paths.keys()].filter(path => /^data\/reviews\/\d{4}\/\d{2}\/\d{2}\.json$/.test(path))
  for (let index = 0; index < reviewPaths.length; index += 8) {
    const batch = await Promise.all(reviewPaths.slice(index, index + 8).map(async path => {
      const file = await read(path) as { schemaVersion: number; records: Review[] }
      if (file.schemaVersion !== 1 || !Array.isArray(file.records) ||
          file.records.some(event => reviewPath(event) !== path)) throw new Error('평가 파일 날짜 오류')
      return file.records
    }))
    reviews.push(...batch.flat())
  }
  const configs = paths.has('data/settings.json') ? await read('data/settings.json') : [defaultConfig]
  return { head, data: validateBackup({ ...catalog, reviews, configs }) }
}
export const reviewPath = (event: Review) => 'data/reviews/' + event.reviewedAt.slice(0, 10).replaceAll('-', '/') + '.json'

export async function pullCatalog() {
  const { data } = await readRemote(api())
  const { schemaVersion, vocabulary, cards, decks } = data
  await importData({ schemaVersion, vocabulary, cards, decks }, false)
}

export function mergeRemoteReviews(remote: Backup, local: Backup, pending: Set<string>) {
  const cardIds = new Set(remote.cards.map(card => card.id))
  const upload = local.reviews.filter(event => pending.has(event.eventId) && cardIds.has(event.cardId))
  const usedConfigs = new Set(upload.map(event => event.configVersion))
  return validateBackup({ ...remote, reviews: stableUnion(remote.reviews, upload, e => e.eventId),
    configs: stableUnion(remote.configs, local.configs.filter(c => usedConfigs.has(c.id)), c => c.id) })
}
let current: Promise<string> | undefined
export function synchronize(token: string, consent: boolean) {
  if (!consent || !token) return Promise.reject(new Error('PAT와 공개 저장 동의가 필요합니다.'))
  current ??= sync(token).finally(() => { current = undefined })
  return current
}
async function sync(token: string) {
  const call = api(token)
  const repo = await call<{permissions?: {push?: boolean}}>('')
  if (repo.permissions?.push === false) throw new Error('GitHub 쓰기 권한을 확인하세요.')
  for (let attempt = 0; attempt < 3; attempt++) {
    const { head, data } = await readRemote(call)
    const pending = new Set((await db.outbox.toArray()).map(row => row.eventId))
    const local = await snapshot()
    const merged = mergeRemoteReviews(data, local, pending)
    const remoteEvents = new Set(data.reviews.map(e => e.eventId))
    const paths = new Set(merged.reviews.filter(e => !remoteEvents.has(e.eventId)).map(reviewPath))
    if (paths.size) {
      const tree = [...paths].map(path => ({ path, mode: '100644', type: 'blob',
        content: JSON.stringify({ schemaVersion: 1, records: merged.reviews.filter(e => reviewPath(e) === path) }, null, 2) + '\n' }))
      if (merged.configs.length !== data.configs.length) tree.push({ path: 'data/settings.json',
        mode: '100644', type: 'blob', content: JSON.stringify(merged.configs, null, 2) + '\n' })
      const next = await call<{sha:string}>('/git/trees', { base_tree: head.tree.sha, tree })
      const commit = await call<Commit>('/git/commits', { message: 'Sync vocabulary review events', tree: next.sha, parents: [head.sha] })
      try {
        const ref = await call<{object:{sha:string}}>('/git/refs/heads/main', { sha: commit.sha, force: false }, 'PATCH')
        if (ref.object.sha !== commit.sha) throw new Error('GitHub 커밋 확인 오류')
      } catch (error) {
        if (!(error instanceof GitError) || ![409, 422].includes(error.status) || attempt === 2) throw error
        await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)))
        continue
      }
    }
    await importData(merged, false)
    await db.outbox.bulkDelete(merged.reviews.map(e => e.eventId))
    const success = new Date().toISOString()
    await db.meta.put({ id: 'last-sync', value: success })
    return success
  }
  throw new Error('동기화 재시도 한도 초과')
}
