import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { decryptSync, encryptSync, encryptedPath } from '../src/encryption.ts'

const server = await preview({ preview: { host: 'localhost', port: 4173, strictPort: true } })
const address = server.resolvedUrls.local[0]
let browser
const date = new Date().toISOString()
const vocabularyId = randomUUID()
const cardId = randomUUID()
const catalog = {
  schemaVersion: 1,
  vocabulary: [{
    id: vocabularyId, schemaVersion: 1, text: 'lantern', normalizedText: 'lantern', type: 'word',
    partOfSpeech: '명사', senseKey: 'portable-light', pronunciation: {
      ko: '랜턴', segments: ['랜', '턴'], stressIndices: [0], locale: 'en-US'
    }, meanings: ['휴대용 등'], examples: [{ en: 'Nina hung a lantern by the gate.', ko: '니나는 문 옆에 등불을 걸었다.' }],
    relations: [], collocations: [], notes: '', tags: [], sources: [], createdAt: date, updatedAt: date, status: 'active'
  }],
  cards: [{ id: cardId, vocabularyId, direction: 'en_ko', status: 'active', createdAt: date }],
  decks: [{ id: randomUUID(), parentId: null, name: '테스트', sortOrder: 0, cardIds: [cardId] }]
}
const expectedPat = 'fake_token_for_browser_tests'
const expectedPassword = 'browser-test-password'
const extraCards = Array.from({ length: 51 }, (_, index) => {
  const text = 'practice-' + index
  const word = { ...catalog.vocabulary[0], id: randomUUID(), text, normalizedText: text }
  const card = { ...catalog.cards[0], id: randomUUID(), vocabularyId: word.id }
  catalog.vocabulary.push(word)
  catalog.cards.push(card)
  catalog.decks[0].cardIds.push(card.id)
  return card
})
const deviceId = randomUUID()
const reviews = extraCards.map(card => ({
  eventId: randomUUID(), cardId: card.id, reviewedAt: date, deviceId, mode: 'custom', type: 'rate',
  rating: 1, schedulerVersion: '5.4.2', configVersion: 'default'
}))
const envelope = await encryptSync({ ...catalog, reviews, configs: [{ id: 'default', retention: 0.9 }] },
  extraCards.map(card => ({ id: card.id, suspended: true })), expectedPassword)
async function login(page, token, password) {
  await page.getByLabel('GitHub PAT').fill(token)
  await page.getByLabel('암호화 비밀번호').fill(password)
  await page.getByRole('button', { name: '로그인', exact: true }).click()
}

try {
  browser = await chromium.launch(process.env.TRAINER_BROWSER ? { channel: process.env.TRAINER_BROWSER } : {})
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport: size, isMobile: size.width < 500 })
    let page = await context.newPage()
    page.setDefaultTimeout(12_000)
    const errors = []
    let head = 0
    let remoteEnvelope = envelope
    let stagedEnvelope
    let latestUpload
    page.on('pageerror', error => errors.push(error.message))
    await context.route('https://api.github.com/repos/HwangChulHee/vocabulary-trainer**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname.split('/vocabulary-trainer')[1]
      if (request.headers().authorization !== 'Bearer ' + expectedPat) return route.fulfill({ status: 401 })
      if (request.method() === 'POST' && path === '/git/trees') {
        stagedEnvelope = JSON.parse(request.postDataJSON().tree[0].content)
        return route.fulfill({ json: { sha: 'tree-' + (head + 1) } })
      }
      if (request.method() === 'POST' && path === '/git/commits') {
        return route.fulfill({ json: { sha: 'head-' + (head + 1) } })
      }
      if (request.method() === 'PATCH' && path === '/git/refs/heads/main') {
        assert.equal(request.postDataJSON().force, false)
        latestUpload = await decryptSync(stagedEnvelope, expectedPassword)
        remoteEnvelope = stagedEnvelope
        return route.fulfill({ json: { object: { sha: 'head-' + (++head) } } })
      }
      assert.equal(request.method(), 'GET')
      if (!path) return route.fulfill({ json: { permissions: { push: true } } })
      if (path === '/git/ref/heads/main') return route.fulfill({ json: { object: { sha: 'head-' + head } } })
      if (path === '/git/commits/head-' + head) return route.fulfill({ json: { sha: 'head-' + head, tree: { sha: 'tree-' + head } } })
      if (path === '/git/trees/tree-' + head) return route.fulfill({ json: { truncated: false, tree: [{ path: encryptedPath, sha: 'encrypted-' + head, type: 'blob' }] } })
      assert.equal(path, '/git/blobs/encrypted-' + head)
      return route.fulfill({ json: { encoding: 'base64', content: Buffer.from(JSON.stringify(remoteEnvelope)).toString('base64') } })
    })
    await page.goto(address + '#words')
    await page.waitForFunction(async () => Boolean(await navigator.serviceWorker.getRegistration()?.then(registration => registration?.active)))
    await page.getByRole('heading', { name: 'Vocabulary Trainer 로그인' }).waitFor()
    assert.equal(await page.getByRole('navigation').count(), 0)
    assert.equal(await page.getByRole('button', { name: '로그인', exact: true }).isDisabled(), true)
    await login(page, 'invalid_token', expectedPassword)
    await page.getByRole('alert').getByText('GitHub PAT가 유효하지 않거나 만료되었습니다.').waitFor()
    await login(page, expectedPat, 'incorrect password')
    await page.getByRole('alert').getByText(/암호화 비밀번호가 다르거나/).waitFor()
    await login(page, expectedPat, expectedPassword)
    await page.getByRole('link', { name: '설정' }).click()
    assert.equal(await page.getByRole('button', { name: 'GitHub에서 다시 가져오기' }).count(), 0)
    await page.getByRole('button', { name: '동기화', exact: true }).click()
    await page.getByText('동기화했습니다. 새 어휘나 복습 기록이 없습니다.', { exact: true }).waitFor()
    await page.getByRole('link', { name: '단어장' }).click()
    await page.getByRole('textbox', { name: '단어 검색' }).fill('lantern')
    await page.getByRole('button', { name: /lantern/ }).click()
    await page.locator('.meaning').getByText('휴대용 등', { exact: true }).waitFor()
    await page.getByRole('button', { name: '북마크', exact: true }).click()
    await page.getByRole('button', { name: '북마크 해제' }).waitFor()
    await page.getByRole('link', { name: '설정' }).click()
    await page.getByText('저장 대기 1건 (복습 0 · 어휘·카드 상태 1)', { exact: true }).waitFor()
    await page.getByRole('link', { name: '단어장' }).click()
    await page.getByLabel('단어 상태').selectOption('bookmarked')
    await page.getByRole('button', { name: /lantern.*북마크/ }).waitFor()
    await page.getByLabel('단어 상태').selectOption('suspended')
    await page.getByText('0개 어휘', { exact: true }).waitFor()
    await page.getByRole('link', { name: '홈', exact: true }).click()
    const progress = page.getByRole('heading', { name: '어휘 진도' }).locator('..').locator('..')
    assert.match(await progress.innerText(), /전체 어휘\s+52개/)
    assert.match(await progress.innerText(), /외운 어휘\s+0개/)
    await page.getByRole('button', { name: '학습 시작' }).click()
    await page.getByRole('button', { name: '정답 보기' }).click()
    await page.getByRole('button', { name: /Again.*1분/ }).waitFor()
    await page.getByRole('button', { name: /Good.*10분/ }).click()
    await page.getByRole('button', { name: '자유 학습' }).click()
    await page.getByRole('button', { name: '평가 취소' }).click()
    await page.getByText('자유 학습', { exact: true }).waitFor()
    await page.getByRole('button', { name: '종료' }).click()
    await page.getByRole('button', { name: '학습 시작' }).click()
    await page.getByRole('button', { name: '정답 보기' }).click()
    const finalUpload = page.waitForResponse(response => response.request().method() === 'PATCH' &&
      latestUpload?.data.reviews.some(event => event.cardId === cardId && event.rating === 4))
    await page.getByRole('button', { name: /Easy/ }).click()
    await finalUpload
    await page.getByRole('link', { name: '설정' }).click()
    await page.getByText(/복습 기록 .*건 저장/).waitFor()
    await page.getByText('저장 대기 0건 (복습 0 · 어휘·카드 상태 0)', { exact: true }).waitFor()
    assert.ok(latestUpload.data.reviews.some(event => event.cardId === cardId && event.rating === 4))
    await page.getByRole('link', { name: '홈', exact: true }).click()
    assert.match(await progress.innerText(), /학습한 어휘\s+1개/)
    assert.match(await progress.innerText(), /외운 어휘\s+1개/)
    await page.getByRole('link', { name: '통계' }).click()
    await page.getByText(/1회 평가 · 1장 학습/).waitFor()
    const ratings = page.locator('#scheduled-rating-list')
    const customRatings = page.locator('#custom-rating-list')
    assert.equal(await customRatings.getByRole('listitem').count(), 50)
    await customRatings.getByRole('button', { name: '다음 페이지' }).click()
    assert.equal(await customRatings.getByRole('listitem').count(), 1)
    await customRatings.getByRole('button', { name: '이전 페이지' }).click()
    assert.equal(await customRatings.getByRole('listitem').count(), 50)
    const scheduled = ratings.locator('..')
    await scheduled.getByRole('button', { name: /Good/ }).click()
    await ratings.getByText('해당 평가를 받은 카드가 없습니다.').waitFor()
    await scheduled.getByRole('button', { name: /Easy/ }).click()
    await ratings.getByRole('button', { name: /lantern/ }).click()
    await page.locator('.meaning').getByText('휴대용 등', { exact: true }).waitFor()
    await page.getByRole('link', { name: '통계' }).click()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.reload()
    await page.getByText(/1회 평가 · 1장 학습/).waitFor()
    await context.setOffline(true)
    await page.reload()
    await page.getByText(/1회 평가 · 1장 학습/).waitFor()
    const reopenUrl = page.url()
    await page.close()
    page = await context.newPage()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(reopenUrl)
    await page.getByText(/1회 평가 · 1장 학습/).waitFor()
    await context.setOffline(false)
    await page.getByRole('link', { name: '홈', exact: true }).click()
    await page.getByRole('button', { name: '자유 학습' }).click()
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      const script = new URL(registration.active.scriptURL)
      script.searchParams.set('update-test', '1')
      await navigator.serviceWorker.register(script.href)
    })
    const update = page.getByRole('button', { name: '업데이트 후 다시 열기' })
    await update.waitFor()
    assert.equal(await update.isDisabled(), true)
    await page.getByRole('button', { name: '종료' }).click()
    await Promise.all([page.waitForEvent('framenavigated'), update.click()])
    await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.includes('update-test=1'))
    await page.getByRole('link', { name: '홈', exact: true }).waitFor()
    await page.getByRole('link', { name: '설정' }).click()
    await page.getByRole('button', { name: '로그아웃' }).click()
    await page.getByRole('heading', { name: 'Vocabulary Trainer 로그인' }).waitFor()
    await page.close()
    page = await context.newPage()
    page.setDefaultTimeout(12_000)
    await page.goto(reopenUrl)
    await page.getByRole('heading', { name: 'Vocabulary Trainer 로그인' }).waitFor()
    assert.equal(await page.getByRole('navigation').count(), 0)
    assert.equal(await page.getByLabel('GitHub PAT').inputValue(), '')
    assert.equal(await page.getByLabel('암호화 비밀번호').inputValue(), '')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(size.width + 'px login, search, rating, undo, grade lists, word progress, online and offline refresh, app reopen, logout passed')
  }
} finally {
  await browser?.close()
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
}
