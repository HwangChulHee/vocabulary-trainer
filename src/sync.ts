import { decryptSync, encryptSync, encryptedPath } from './encryption'
import { defaultConfig, emptyCatalog, validateBackup, validateCatalog, type Backup, type Review } from './model'
import { z } from 'zod'
import { applySync, canonicalJson, db, mergeCatalog, mergeFlags, snapshot, stableUnion } from './storage'

const root = 'https://api.github.com/repos/HwangChulHee/vocabulary-trainer'
class GitError extends Error {
  constructor(readonly status: number, rateLimited = false) {
    super(rateLimited || status === 429 ? 'GitHub 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.' :
      status === 401 ? 'GitHub PAT가 유효하지 않거나 만료되었습니다. 다시 로그인하세요. (401)' :
      status === 403 ? 'GitHub 권한을 확인하세요. PAT에 이 저장소의 Contents: Read and write 권한이 필요합니다. (403)' :
      status === 404 ? 'GitHub 저장소 또는 데이터에 접근할 수 없습니다. PAT의 저장소 권한을 확인하세요. (404)' :
      status === 409 || status === 422 ? 'GitHub 변경사항을 저장하지 못했습니다. 다시 동기화하세요. (' + status + ')' :
      'GitHub 응답 ' + status)
  }
}
export async function restoreFromGitHub(password: string) {
  if (!password) throw new Error('암호화 비밀번호를 입력하세요.')
  const url = 'https://raw.githubusercontent.com/HwangChulHee/vocabulary-trainer/main/' + encryptedPath
  const response = await fetch(url, { cache: 'no-store', credentials: 'omit' })
  if (!response.ok) throw new GitError(response.status)
  const { data, flags } = await decryptSync(await response.json(), password)
  await applySync(data, flags)
}

export function api(token = '', request = fetch) {
  return async function call<T>(path: string, data?: unknown, method = 'POST'): Promise<T> {
    const response = await request(root + path, {
      method: data === undefined ? 'GET' : method, cache: 'no-store', signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data)
    })
    if (!response.ok) throw new GitError(response.status, response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'))
    return response.json() as Promise<T>
  }
}
type Tree = { sha: string; truncated: boolean; tree: { path: string; sha: string; type: string }[] }
type Commit = { sha: string; tree: { sha: string } }
type Call = ReturnType<typeof api>

const flagsFile = z.strictObject({ schemaVersion: z.literal(1), records: z.array(z.strictObject({
  id: z.uuid(), suspended: z.boolean().optional(), bookmarked: z.boolean().optional(),
  updatedAt: z.iso.datetime({ precision: 3 }).optional()
})) })

let cachedCatalog: { token: string; password: string; sha: string; payload: Awaited<ReturnType<typeof decryptSync>> } | undefined

async function readRemote(call: Call, token: string, password: string) {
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
  const sha = paths.get(encryptedPath)
  if (sha) {
    if (cachedCatalog?.sha === sha && cachedCatalog.token === token && cachedCatalog.password === password) {
      return { head, encrypted: true, ...cachedCatalog.payload }
    }
    const payload = await decryptSync(await read(encryptedPath), password)
    cachedCatalog = { token, password, sha, payload }
    return { head, encrypted: true, ...payload }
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
  const flags = paths.has('data/card-flags.json') ? flagsFile.parse(await read('data/card-flags.json')).records : []
  const cardIds = new Set(catalog.cards.map(c => c.id))
  if (new Set(flags.map(row => row.id)).size !== flags.length || flags.some(row => !cardIds.has(row.id))) {
    throw new Error('카드 상태 참조 오류')
  }
  return { head, encrypted: false, flags, data: validateBackup({ ...catalog, reviews, configs }) }
}
export const reviewPath = (event: Review) => 'data/reviews/' + event.reviewedAt.slice(0, 10).replaceAll('-', '/') + '.json'

export function mergeRemoteData(remote: Backup, local: Backup) {
  return validateBackup({
    ...mergeCatalog(remote, local, true),
    reviews: stableUnion(remote.reviews, local.reviews, e => e.eventId),
    configs: stableUnion(remote.configs, local.configs, c => c.id)
  })
}

export async function signIn(token: string, password: string) {
  const pat = token.trim()
  if (!/^[A-Za-z0-9_-]+$/.test(pat)) throw new Error('GitHub PAT 값을 확인하세요.')
  if (!password) throw new Error('암호화 비밀번호를 입력하세요.')
  const call = api(pat)
  try {
    const repo = await call<{permissions?: {push?: boolean}}>('')
    if (repo.permissions?.push === false) throw new Error('이 저장소에 쓰기 권한이 있는 GitHub PAT를 입력하세요.')
    const { encrypted, data, flags } = await readRemote(call, pat, password)
    if (!encrypted) throw new Error('GitHub에 암호화 데이터가 없습니다.')
    await applySync(data, flags)
  } catch (error) {
    if (error instanceof GitError && error.status === 401) {
      throw new Error('GitHub PAT가 유효하지 않거나 만료되었습니다.')
    }
    throw error
  }
}

let current: { token: string; password: string; request: Promise<SyncResult> } | undefined
export function synchronize(token: string, password: string) {
  token = token.trim()
  if (!token || !password) return Promise.reject(new Error('PAT와 암호화 비밀번호를 입력하세요.'))
  if (!/^[A-Za-z0-9_-]+$/.test(token)) {
    return Promise.reject(new Error('PAT 입력란에는 GitHub에서 복사한 토큰 값만 붙여넣으세요.'))
  }
  if (current && (current.token !== token || current.password !== password)) {
    return Promise.reject(new Error('진행 중인 동기화가 끝난 뒤 다시 시도하세요.'))
  }
  current ??= { token, password, request: sync(token, password).finally(() => { current = undefined }) }
  return current.request
}

type SyncResult = { uploadedReviews: number; downloadedReviews: number; downloadedWords: number; updatedWords: number; committed: boolean }

async function sync(token: string, password: string): Promise<SyncResult> {
  const call = api(token)
  const repo = await call<{permissions?: {push?: boolean}}>('')
  if (repo.permissions?.push === false) throw new Error('GitHub 쓰기 권한을 확인하세요.')
  for (let attempt = 0; attempt < 3; attempt++) {
    const { head, encrypted, flags, data } = await readRemote(call, token, password)
    const local = await snapshot()
    const merged = mergeRemoteData(data, local)
    const localReviews = new Set(local.reviews.map(event => event.eventId))
    const localWords = new Map(local.vocabulary.map(word => [word.id, word]))
    const remoteWords = new Set(data.vocabulary.map(word => word.id))
    const remoteReviews = new Set(data.reviews.map(event => event.eventId))
    const result = {
      uploadedReviews: local.reviews.filter(event => !remoteReviews.has(event.eventId)).length,
      downloadedReviews: data.reviews.filter(event => !localReviews.has(event.eventId)).length,
      downloadedWords: data.vocabulary.filter(word => !localWords.has(word.id)).length,
      updatedWords: merged.vocabulary.filter(word => {
        const previous = localWords.get(word.id)
        return previous !== undefined && remoteWords.has(word.id) && canonicalJson(previous) !== canonicalJson(word)
      }).length,
      committed: false
    }
    const cardIds = new Set(merged.cards.map(c => c.id))
    const mergedFlags = mergeFlags(flags, (await db.flags.toArray()).filter(row => cardIds.has(row.id)))
    if (!encrypted || canonicalJson(merged) !== canonicalJson(data) || canonicalJson(mergedFlags) !== canonicalJson(flags)) {
      const payload = await encryptSync(merged, mergedFlags, password)
      const tree = [{ path: encryptedPath, mode: '100644', type: 'blob', content: JSON.stringify(payload) + '\n' }]
      const next = await call<{sha:string}>('/git/trees', { base_tree: head.tree.sha, tree })
      const commit = await call<Commit>('/git/commits', { message: 'Sync encrypted vocabulary and study data', tree: next.sha, parents: [head.sha] })
      try {
        const ref = await call<{object:{sha:string}}>('/git/refs/heads/main', { sha: commit.sha, force: false }, 'PATCH')
        if (ref.object.sha !== commit.sha) throw new Error('GitHub 커밋 확인 오류')
        result.committed = true
      } catch (error) {
        if (!(error instanceof GitError) || ![409, 422].includes(error.status) || attempt === 2) throw error
        await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)))
        continue
      }
    }
    await applySync(merged, mergedFlags)
    return result
  }
  throw new Error('동기화 재시도 한도 초과')
}
