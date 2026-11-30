import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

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
try {
  browser = await chromium.launch(process.env.TRAINER_BROWSER ? { channel: process.env.TRAINER_BROWSER } : {})
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport: size, isMobile: size.width < 500 })
    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(address)
    await page.waitForFunction(async () => Boolean(await navigator.serviceWorker.getRegistration()?.then(registration => registration?.active)))
    await page.getByRole('link', { name: '설정' }).click()
    const recovery = page.getByRole('button', { name: '비밀번호로 복구' })
    const password = page.getByLabel('암호화 비밀번호')
    const token = page.getByLabel('GitHub PAT', { exact: true })
    assert.equal(await recovery.isDisabled(), true)
    assert.equal(await token.isVisible(), false)
    await password.fill('browser-test-password')
    assert.equal(await recovery.isEnabled(), true)
    await page.getByText('GitHub에 쓰기 · PAT 필요', { exact: true }).click()
    assert.equal(await token.isVisible(), true)
    const publish = page.getByRole('button', { name: 'GitHub에 저장 및 동기화' })
    assert.equal(await publish.isDisabled(), true)
    await token.fill('fake_token_for_browser_tests')
    assert.equal(await publish.isEnabled(), true)
    await password.clear()
    await token.clear()
    await page.locator('input[type=file]').setInputFiles({
      name: 'catalog.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(catalog))
    })
    await page.getByText('JSON 가져오기 완료').waitFor()
    await page.getByRole('link', { name: '단어장' }).click()
    await page.getByRole('textbox', { name: '단어 검색' }).fill('lantern')
    await page.getByRole('button', { name: /lantern/ }).click()
    await page.locator('.meaning').getByText('휴대용 등', { exact: true }).waitFor()
    await page.getByRole('link', { name: '홈', exact: true }).click()
    await page.getByRole('button', { name: '학습 시작' }).click()
    await page.getByRole('button', { name: '정답 보기' }).click()
    await page.getByRole('button', { name: /Again.*1분/ }).waitFor()
    await page.getByRole('button', { name: /Good.*10분/ }).click()
    await page.getByRole('button', { name: '평가 취소' }).click()
    await page.getByRole('button', { name: '정답 보기' }).click()
    await page.getByRole('button', { name: /Easy/ }).click()
    await page.getByRole('link', { name: '통계' }).click()
    await page.getByText(/1회 평가 · 1장 학습/).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await context.setOffline(true)
    await page.reload()
    await page.getByText(/1회 평가 · 1장 학습/).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
    console.log(size.width + 'px search, rating, undo, stats, offline reload passed')
  }
} finally {
  await browser?.close()
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
}
