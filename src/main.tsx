import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { State } from 'ts-fsrs'
import { defaultConfig, emptyCatalog, validateBackup, validateCatalog, type Backup, type Grade, type Review, type Vocabulary } from './model'
import { activeRates, advance, available, deckCards, grades, interval, queue, replay, studyDay, studyProgress } from './scheduler'
import { append, db, defaults, deviceId, editWord, exportBackup, importData, snapshot, updateFlags, type Flags, type Preferences } from './storage'
import { signIn, synchronize } from './sync'
import './styles.css'

const pages = { home: '홈', words: '단어장', stats: '통계', settings: '설정' }
type Page = keyof typeof pages
type Mode = 'scheduled'|'free'|'missed'
const gradeNames = ['Again', 'Hard', 'Good', 'Easy']
const wordPageSize = 50
const workerRegistration = import.meta.env.PROD && 'serviceWorker' in navigator
  ? navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => undefined)
  : undefined

function AppUpdate({ blocked }: { blocked: boolean }) {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null)
  const [applying, setApplying] = useState(false)
  useEffect(() => {
    let cancelled = false
    let registration: ServiceWorkerRegistration | undefined
    let installing: ServiceWorker | null = null
    const check = () => setWaiting(registration?.waiting ?? null)
    const watch = () => {
      installing?.removeEventListener('statechange', check)
      installing = registration?.installing ?? null
      installing?.addEventListener('statechange', check)
      check()
    }
    const checkOnFocus = () => { void registration?.update().catch(() => undefined) }
    void workerRegistration?.then(result => {
      if (cancelled || !result) return
      registration = result
      registration.addEventListener('updatefound', watch)
      navigator.serviceWorker.addEventListener('controllerchange', check)
      addEventListener('focus', checkOnFocus)
      watch()
    })
    return () => {
      cancelled = true
      registration?.removeEventListener('updatefound', watch)
      installing?.removeEventListener('statechange', check)
      if (registration) navigator.serviceWorker.removeEventListener('controllerchange', check)
      removeEventListener('focus', checkOnFocus)
    }
  }, [])
  if (!waiting) return null
  return <div className="notice" role="status">
    {blocked ? '새 버전이 준비됐습니다. 학습과 저장을 마치면 적용할 수 있습니다.' : '새 버전이 준비됐습니다.'}
    <button disabled={blocked || applying} onClick={() => {
      setApplying(true)
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
      waiting.postMessage('activate-update')
    }}>{applying ? '업데이트 중…' : '업데이트 후 다시 열기'}</button>
  </div>
}
function Pagination({ label, page, count, change }: { label: string; page: number; count: number; change: (page: number) => void }) {
  if (count <= 1) return null
  return <nav className="actions" aria-label={label}>
    <button disabled={page === 0} onClick={() => change(page - 1)}>이전 페이지</button>
    <span aria-live="polite">{page + 1} / {count}</span>
    <button disabled={page === count - 1} onClick={() => change(page + 1)}>다음 페이지</button>
  </nav>
}
function route(): Page {
  const value = location.hash.slice(1)
  return Object.hasOwn(pages, value) ? value as Page : 'home'
}
function Details({ word, examples, openWord }: {word: Vocabulary; examples: boolean; openWord?: (id: string) => void}) {
  return <>
    <p className="meaning">{word.meanings.join(' · ')}</p>
    {examples && word.examples.map(example => <blockquote key={example.en}>{example.en}<small>{example.ko}</small></blockquote>)}
    <details><summary>관련 어휘 · 출처</summary>
      {word.relations.map((item, i) => <p key={i}>{item.type} · {item.targetId && openWord
        ? <button type="button" onClick={() => openWord(item.targetId!)}>{item.text}</button>
        : item.text}</p>)}
      {word.collocations.map((item, i) => <p key={i}>{item.en} · {item.ko}</p>)}
      {word.sources.map((source, i) => <p key={i}>{[source.sourceId,source.chapterId,source.page && source.page + '쪽',source.frequency].filter(Boolean).join(' · ')}</p>)}
      {word.notes && <p>{word.notes}</p>}
    </details>
  </>
}
function Pronunciation({ word }: {word: Vocabulary}) {
  const { segments, stressIndices } = word.pronunciation
  return <span className="pronunciation" aria-label={word.pronunciation.ko}>
    {segments.map((segment, i) => stressIndices.includes(i) ? <strong key={i}>{segment}</strong> : <span key={i}>{segment}</span>)}
  </span>
}
function StudyProgress({ total, studied, memorized }: ReturnType<typeof studyProgress>) {
  const percentage = total ? Math.round(100 * memorized / total) : 0
  return <section className="panel study-progress">
    <div className="row"><h2>어휘 진도</h2><strong>{percentage}%</strong></div>
    <dl className="metrics">
      <div><dt>전체 어휘</dt><dd>{total}<small>개</small></dd></div>
      <div><dt>학습한 어휘</dt><dd>{studied}<small>개</small></dd></div>
      <div><dt>외운 어휘</dt><dd>{memorized}<small>개</small></dd></div>
    </dl>
    <progress value={memorized} max={total || 1} aria-label="외운 어휘 비율"/>
    <p>정규 학습을 시작한 단어 중 현재 정규 복습 단계에 있는 단어를 외운 어휘로 집계합니다.</p>
  </section>
}

type RatingEvent = Extract<Review, {type: 'rate'}>
const reviewDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' })

function RatingLists({ events, data, mode, onWord }: {
  events: RatingEvent[]; data: Backup; mode: Review['mode']; onWord: (id: string) => void
}) {
  const [selectedGrade, setSelectedGrade] = useState<Grade>(1)
  const [ratingPage, setRatingPage] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const latest = new Map(events.map(event => [event.cardId, event.eventId]))
  const latestEvents = events.filter(event => latest.get(event.cardId) === event.eventId)
  const cards = new Map(data.cards.map(card => [card.id, card]))
  const words = new Map(data.vocabulary.map(word => [word.id, word]))
  const selectedEvents = latestEvents.filter(event => event.rating === selectedGrade).reverse()
  const pageCount = Math.max(1, Math.ceil(selectedEvents.length / wordPageSize))
  const currentPage = Math.min(ratingPage, pageCount - 1)
  return <>
    <p>목록은 카드별 마지막 평가 기준입니다. 버튼의 평가 횟수는 누적입니다.</p>
    <div className="grades" role="group" aria-label="평가별 카드 목록">
      {grades.map((grade, i) => <button key={grade} type="button" aria-pressed={selectedGrade === grade}
        aria-controls={mode + '-rating-list'} onClick={() => { setSelectedGrade(grade); setRatingPage(0) }}>
        {gradeNames[i]}<small>{latestEvents.filter(event => event.rating === grade).length}장 · {events.filter(event => event.rating === grade).length}회</small>
      </button>)}
    </div>
    <div ref={list} id={mode + '-rating-list'} className="rating-list wordlist">
      <h3>{gradeNames[selectedGrade - 1]} 카드</h3>
      {selectedEvents.length === 0 ? <p>해당 평가를 받은 카드가 없습니다.</p> : <ul>
        {selectedEvents.slice(currentPage * wordPageSize, (currentPage + 1) * wordPageSize).map(event => {
          const card = cards.get(event.cardId)
          const word = card && words.get(card.vocabularyId)
          if (!card || !word) return null
          return <li key={card.id}><button type="button" onClick={() => onWord(word.id)}>
            <span><strong>{word.text}</strong><small>{word.meanings.join(' · ')}</small></span>
            <span><time dateTime={event.reviewedAt}>{reviewDate.format(new Date(event.reviewedAt))}</time>
              <small>{card.direction === 'en_ko' ? '영 → 한' : '한 → 영'}</small></span>
          </button></li>
        })}
      </ul>}
      <Pagination label={gradeNames[selectedGrade - 1] + ' 카드 페이지'} page={currentPage} count={pageCount}
        change={next => { setRatingPage(next); list.current?.scrollIntoView({ block: 'start' }) }}/>
    </div>
  </>
}

type Credentials = { token: string; password: string }

const sessionKey = 'vocabulary-trainer.session.v1'

function readSession(): Credentials | undefined {
  for (const storage of ['localStorage', 'sessionStorage'] as const) {
    try {
      const stored = window[storage].getItem(sessionKey)
      if (!stored) continue
      const credentials = JSON.parse(stored)
      if (typeof credentials?.token === 'string' && /^[A-Za-z0-9_-]+$/.test(credentials.token) &&
          typeof credentials.password === 'string' && credentials.password) {
        return { token: credentials.token, password: credentials.password }
      }
    } catch {
      // Check the other storage if this one is unavailable or invalid.
    }
  }
}

function clearSession(storage: 'localStorage' | 'sessionStorage') {
  try { window[storage].removeItem(sessionKey) }
  catch { /* Browser storage may be unavailable. */ }
}

function rememberSession(credentials: Credentials) {
  const encoded = JSON.stringify(credentials)
  try {
    localStorage.setItem(sessionKey, encoded)
    clearSession('sessionStorage')
  } catch {
    try { sessionStorage.setItem(sessionKey, encoded) }
    catch { /* Keep the current page usable without browser storage. */ }
  }
}

function App() {
  const [connection, setConnection] = useState(readSession)
  useEffect(() => {
    if (connection) rememberSession(connection)
  }, [connection])
  useEffect(() => {
    const handleLogout = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === sessionKey || event.key === null) &&
          event.newValue === null) {
        clearSession('sessionStorage')
        setConnection(undefined)
      }
    }
    addEventListener('storage', handleLogout)
    return () => removeEventListener('storage', handleLogout)
  }, [])

  return connection
    ? <Trainer connection={connection} onLogout={() => {
      clearSession('localStorage')
      clearSession('sessionStorage')
      setConnection(undefined)
    }}/>
    : <Login onLogin={setConnection}/>
}

function Login({ onLogin }: { onLogin: (credentials: Credentials) => void }) {
  const [token, setToken] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)

  return <main className="login-screen">
    <section className="panel login-panel" aria-labelledby="login-title">
      <h1 id="login-title">Vocabulary Trainer 로그인</h1>
      <p>GitHub PAT와 어휘 암호화 비밀번호를 입력하세요.</p>
      <form onSubmit={async event => {
        event.preventDefault()
        if (submitting.current) return
        submitting.current = true
        setBusy(true)
        setError('')
        const credentials = { token: token.trim(), password }
        try {
          await signIn(credentials.token, credentials.password)
          onLogin(credentials)
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : '로그인에 실패했습니다.')
        } finally {
          submitting.current = false
          setBusy(false)
        }
      }}>
        <label>GitHub PAT<input type="password" autoComplete="off" required value={token} onChange={e => setToken(e.target.value)}/></label>
        <label>암호화 비밀번호<input type="password" autoComplete="off" required value={password} onChange={e => setPassword(e.target.value)}/></label>
        {error && <p className="login-error" role="alert">{error}</p>}
        <button className="primary wide" disabled={!token.trim() || !password || busy}>{busy ? '확인 중…' : '로그인'}</button>
      </form>
    </section>
  </main>
}

function Trainer({ connection, onLogout }: { connection: Credentials; onLogout: () => void }) {
  const [page, setPage] = useState(route)
  const [data, setData] = useState<Backup>({ ...emptyCatalog, reviews: [], configs: [defaultConfig] })
  const [prefs, setPrefs] = useState(defaults)
  const [flags, setFlags] = useState<Flags[]>([])
  const [deck, setDeck] = useState('')
  const [query, setQuery] = useState('')
  const [wordPage, setWordPage] = useState(0)
  const [wordFilter, setWordFilter] = useState<'all' | 'bookmarked' | 'suspended'>('all')
  const wordList = useRef<HTMLElement>(null)
  const [wordHistory, setWordHistory] = useState<string[]>([])
  const selected = wordHistory.at(-1)
  const setSelected = (id: string) => setWordHistory(id ? [id] : [])
  const [mode, setMode] = useState<Mode>('scheduled')
  const [session, setSession] = useState<string[]>([])
  const [revealed, setRevealed] = useState(false)
  const sessionNumber = useRef(0)
  const [last, setLast] = useState<{ event: RatingEvent; session: number }>()
  const [busy, setBusy] = useState(false)
  const [syncStatus, setSyncStatus] = useState('')
  const [syncing, setSyncing] = useState(false)
  const syncInProgress = useRef(false)
  const syncAfterStudy = useRef(false)
  const writeInProgress = useRef(false)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState({ pending: 0, pendingChanges: 0, last: '' })
  const [now, setNow] = useState(new Date())

  async function refresh() {
    const [backup, options, cardFlags, pending, pendingChanges, sync] = await Promise.all([
      snapshot(), db.preferences.get('preferences'), db.flags.toArray(), db.outbox.count(),
      db.pendingChanges.count(), db.meta.get('last-sync')
    ])
    setData(backup); setPrefs(options ?? defaults); setFlags(cardFlags); setProgress({ pending, pendingChanges, last: sync?.value ?? '' })
    setNow(new Date())
  }
  async function run(action: () => Promise<unknown>) {
    if (writeInProgress.current) return
    writeInProgress.current = true
    setBusy(true)
    try { await action(); await refresh() }
    catch (error) { setMessage(error instanceof Error ? error.message : '요청 처리에 실패했습니다.') }
    finally { writeInProgress.current = false; setBusy(false) }
  }
  async function sync(afterStudy = false) {
    if (syncInProgress.current) {
      if (afterStudy) syncAfterStudy.current = true
      return
    }
    if (!navigator.onLine) {
      setSyncStatus('오프라인입니다. 연결되면 다시 동기화합니다.')
      return
    }
    syncInProgress.current = true
    setSyncing(true)
    setSyncStatus('')
    try {
      const result = await synchronize(connection.token, connection.password)
      await refresh()
      const counts = [
        result.downloadedWords ? '어휘 ' + result.downloadedWords + '개 가져옴' : '',
        result.updatedWords ? '기존 어휘 ' + result.updatedWords + '개 갱신' : '',
        result.downloadedReviews ? '복습 기록 ' + result.downloadedReviews + '건 가져옴' : '',
        result.uploadedReviews ? '복습 기록 ' + result.uploadedReviews + '건 저장' : ''
      ].filter(Boolean)
      setSyncStatus(counts.length ? counts.join(' · ') :
        result.committed ? '변경사항을 GitHub에 저장했습니다.' : '동기화했습니다. 새 어휘나 복습 기록이 없습니다.')
    } catch (error) {
      const message = error instanceof Error ? error.message : '동기화에 실패했습니다.'
      setSyncStatus(error instanceof DOMException && error.name === 'TimeoutError'
        ? 'GitHub 응답이 지연되고 있습니다. 잠시 후 다시 시도하세요.' :
        error instanceof TypeError ? 'GitHub에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요.' : message)
    } finally {
      syncInProgress.current = false
      setSyncing(false)
      if (syncAfterStudy.current) {
        syncAfterStudy.current = false
        void sync()
      }
    }
  }
  useEffect(() => {
    void refresh().catch(error => setMessage(String(error)))
    const handle = () => setPage(route())
    const clock = setInterval(() => setNow(new Date()), 15_000)
    addEventListener('hashchange', handle)
    return () => { removeEventListener('hashchange', handle); clearInterval(clock) }
  }, [])
  useEffect(() => { document.documentElement.dataset.theme = prefs.theme }, [prefs.theme])
  useEffect(() => {
    const attempt = () => { if (navigator.onLine) void sync() }
    const timer = setInterval(attempt, 300_000)
    addEventListener('online', attempt)
    addEventListener('focus', attempt)
    return () => { clearInterval(timer); removeEventListener('online', attempt); removeEventListener('focus', attempt) }
    // The submitted PAT defines this sync session.
  }, [connection])
  const states = useMemo(() => replay(data), [data])
  const today = studyDay(now)
  const prior = useMemo(() => replay({ ...data, reviews: data.reviews.filter(event => studyDay(event.reviewedAt) < today) }), [data, today])
  const due = useMemo(() => queue(data, flags, deck, prefs, now, states, today, prior),
    [data, flags, deck, prefs, now, states, today, prior])
  const card = data.cards.find(item => item.id === session[0])
  const word = data.vocabulary.find(item => item.id === card?.vocabularyId)
  const detail = data.vocabulary.find(item => item.id === selected)
  const config = { id: prefs.retention === .9 ? 'default' : 'retention-' + prefs.retention, retention: prefs.retention }
  const rates = useMemo(() => activeRates(data.reviews).filter(e => e.type === 'rate'), [data.reviews])
  const flag = flags.find(item => item.id === card?.id)
  const start = (nextMode: Mode, ids?: string[]) => {
    sessionNumber.current++
    const missed = new Map(rates.map(e => [e.cardId, e.rating]))
    const pool = available(data, flags, deck)
    setMode(nextMode); setRevealed(false)
    setSession(ids ?? (nextMode === 'scheduled' ? due.ids : pool.filter(c => nextMode === 'free' || missed.get(c.id) === 1).map(c => c.id)))
  }
  const step = () => { setSession(old => old.slice(1)); setRevealed(false) }
  const end = () => { sessionNumber.current++; setSession([]); setRevealed(false); void sync(true) }
  async function rate(rating: Grade) {
    if (!card || !revealed) return
    await run(async () => {
      const event = { eventId: crypto.randomUUID(), cardId: card.id, deviceId: await deviceId(),
        reviewedAt: new Date().toISOString(), mode: mode === 'scheduled' ? 'scheduled' : 'custom',
        type: 'rate', rating, schedulerVersion: '5.4.2', configVersion: config.id } as const
      await append(event, config); setLast({ event, session: sessionNumber.current }); step()
      if (session.length === 1) void sync(true)
    })
  }
  async function undo() {
    if (!last) return
    const target = last.event
    await run(async () => {
      await append({ type: 'undo', cardId: target.cardId, deviceId: target.deviceId, mode: target.mode, schedulerVersion: target.schedulerVersion, configVersion: target.configVersion, eventId: crypto.randomUUID(),
        reviewedAt: new Date(Math.max(Date.now(), Date.parse(target.reviewedAt) + 1)).toISOString(),
        targetEventId: target.eventId }, data.configs.find(item => item.id === target.configVersion) ?? config)
      if (last.session === sessionNumber.current) {
        setSession(old => [target.cardId, ...old.filter(id => id !== target.cardId)])
        setRevealed(false)
      }
      setLast(undefined)
      void sync(true)
    })
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest('input,textarea,select,button,[contenteditable]') || busy || event.repeat) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && last) { event.preventDefault(); void undo() }
      else if (card && event.key === 'Escape') end()
      else if (card && event.code === 'Space') { event.preventDefault(); if (revealed) void rate(3); else setRevealed(true) }
      else if (card && revealed && /^[1-4]$/.test(event.key)) void rate(Number(event.key) as Grade)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  const update = (patch: Partial<Preferences>) => run(() => db.preferences.put({ ...prefs, ...patch }))
  const deckOptions = (parent: string|null, depth = 0): React.ReactNode[] => data.decks.filter(d => d.parentId === parent)
    .sort((a,b) => a.sortOrder - b.sortOrder)
    .flatMap(d => [<option key={d.id} value={d.id}>{'　'.repeat(depth)}{d.name}</option>, ...deckOptions(d.id, depth + 1)])
  const deckPicker = <select aria-label="단어장 선택" value={deck} onChange={e => { setDeck(e.target.value); setWordPage(0); setSelected('') }}>
    <option value="">전체 단어장</option>{deckOptions(null)}</select>
  const exportData = async () => {
    const href = URL.createObjectURL(new Blob([JSON.stringify(await exportBackup(), null, 2)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = href; link.download = 'vocabulary-backup.json'; link.click()
    setTimeout(() => URL.revokeObjectURL(href), 1000)
  }
  const flagsByCard = useMemo(() => new Map(flags.map(entry => [entry.id, entry])), [flags])
  const wordFlags = useMemo(() => {
    const allowed = deck ? deckCards(data, deck) : null
    const result = new Map<string, { bookmarked: boolean; suspended: boolean }>()
    for (const card of data.cards) {
      if (card.status === 'archived' || (allowed && !allowed.has(card.id))) continue
      const previous = result.get(card.vocabularyId)
      const entry = flagsByCard.get(card.id)
      result.set(card.vocabularyId, {
        bookmarked: Boolean(previous?.bookmarked || entry?.bookmarked),
        suspended: Boolean(previous?.suspended || entry?.suspended || card.status === 'suspended')
      })
    }
    return result
  }, [data, deck, flagsByCard])
  const words = useMemo(() => {
    const search = query.trim().toLowerCase()
    return data.vocabulary.filter(w => {
      const entry = wordFlags.get(w.id)
      return w.status === 'active' && entry && (wordFilter === 'all' || entry[wordFilter]) &&
        [w.text, ...w.meanings, w.pronunciation.ko, ...w.tags].join(' ').toLowerCase().includes(search)
    })
  }, [data.vocabulary, wordFlags, wordFilter, query])
  const pageCount = Math.max(1, Math.ceil(words.length / wordPageSize))
  const currentWordPage = Math.min(wordPage, pageCount - 1)
  const firstWord = currentWordPage * wordPageSize
  const visibleWords = words.slice(firstWord, firstWord + wordPageSize)
  function changeWordPage(next: number) {
    setWordPage(next)
    wordList.current?.scrollIntoView({ block: 'start' })
  }
  const reverse = card?.direction === 'ko_en'
  return <div className="layout">
    <aside><a href="#home" className="brand"><span>V</span> Vocabulary</a>
      {!card && <nav>{Object.entries(pages).map(([id,label]) => <a key={id} href={'#' + id} aria-current={page === id ? 'page' : undefined}>{label}</a>)}</nav>}
    </aside>
    <main>
      <AppUpdate blocked={session.length > 0 || busy || syncing}/>
      {message && <div className="notice" role="status">{message}<button onClick={() => setMessage('')}>닫기</button></div>}
      {card && word ? <>
        <header className="heading"><div><small>{mode === 'scheduled' ? '정규 학습' : mode === 'free' ? '자유 학습' : '오답 집중'}</small><h1>학습</h1></div><button disabled={busy} onClick={end}>종료</button></header>
        <article className="panel flashcard">
          <div className="row"><span>{session.length}장 남음</span><button aria-pressed={Boolean(flag?.bookmarked)} onClick={() => void run(() => updateFlags(card.id, { bookmarked: !flag?.bookmarked }))}>{flag?.bookmarked ? '★' : '☆'} 북마크</button></div>
          <div className="prompt"><small>{word.partOfSpeech}</small><h2>{reverse ? word.meanings.join(' · ') : word.text}</h2>
            {prefs.pronunciation && (!reverse || revealed) && <Pronunciation word={word}/>}</div>
          {revealed ? <>{reverse ? <p className="meaning">{word.text}</p> : <Details word={word} examples={prefs.examples}/>}
            <div className="grades">{grades.map((grade, i) => <button key={grade} disabled={busy} onClick={() => void rate(grade)}>
              {gradeNames[i]}{mode === 'scheduled' && <small>{interval(now, advance(states.get(card.id)!, grade, now, config).due)}</small>}
            </button>)}</div></> : <button className="primary wide" onClick={() => setRevealed(true)}>정답 보기</button>}
          <div className="actions"><button disabled={busy} onClick={step}>건너뛰기</button><button disabled={busy} onClick={() => void run(async () => {
            await updateFlags(card.id, { suspended: true }); step()
          })}>학습 보류</button>{last && <button disabled={busy} onClick={() => void undo()}>평가 취소</button>}</div>
        </article>
      </> : <>
        <header className="heading"><h1>{page === 'home' ? '오늘의 학습' : pages[page]}</h1>{(page === 'home' || page === 'words') && deckPicker}</header>
        {page === 'home' && <>
          <StudyProgress {...studyProgress(data, states, deck)}/>
          <section className="panel study-plan"><div className="row"><h2>지금 학습할 카드</h2><a className="rating-link" href="#stats">평가별 카드 보기</a></div>
            <dl className="metrics due-metrics">{[['신규',due.fresh.length],['학습 중',due.learning.length],['예정 복습',due.reviews.length]].map(([label,count]) =>
              <div className="metric" key={label}><dt>{label}</dt><dd>{count}<small>장</small></dd></div>)}</dl>
            <div className="actions"><button className="primary" disabled={!due.ids.length} onClick={() => start('scheduled')}>학습 시작</button>
              <button disabled={!available(data, flags, deck).length} onClick={() => start('free')}>자유 학습</button>
              <button disabled={!available(data, flags, deck).some(c => rates.findLast(e => e.cardId === c.id)?.rating === 1)} onClick={() => start('missed')}>오답 집중</button>
              {last && <button onClick={() => void undo()}>평가 취소</button>}
            </div>
            {!data.cards.length && <p>설정에서 어휘 JSON을 가져오면 학습을 시작할 수 있습니다.</p>}
          </section>
        </>}
        {page === 'words' && <>
          <input className="search" aria-label="단어 검색" placeholder="영어, 한국어, 발음 또는 태그 검색" value={query} onChange={e => { setQuery(e.target.value); setWordPage(0); setSelected('') }}/>
          <select aria-label="단어 상태" value={wordFilter} onChange={e => {
            setWordFilter(e.target.value as typeof wordFilter); setWordPage(0); setSelected('')
          }}>
            <option value="all">모든 상태</option><option value="bookmarked">북마크</option><option value="suspended">학습 보류</option>
          </select>
          {detail ? <article className="panel"><button onClick={() => setSelected('')}>목록</button>
            {wordHistory.length > 1 && <button onClick={() => setWordHistory(history => history.slice(0, -1))}>이전 어휘</button>}
            <h2>{detail.text}</h2>
            <Pronunciation word={detail}/><Details word={detail} examples={prefs.examples} openWord={id => setWordHistory(history => [...history, id])}/>
            {data.cards.filter(c => c.vocabularyId === detail.id).map(c => {
              const entry = flags.find(f => f.id === c.id)
              return <div className="actions" key={c.id}><button disabled={c.status !== 'active' || entry?.suspended} onClick={() => start('free', [c.id])}>개별 학습 ({c.direction === 'en_ko' ? '영 → 한' : '한 → 영'})</button>
                <button onClick={() => void run(() => updateFlags(c.id, { suspended: !entry?.suspended }))}>{entry?.suspended ? '보류 해제' : '학습 보류'}</button>
                <button onClick={() => void run(() => updateFlags(c.id, { bookmarked: !entry?.bookmarked }))}>{entry?.bookmarked ? '북마크 해제' : '북마크'}</button></div>
            })}
            <details><summary>표제어 및 뜻 수정</summary><form key={detail.id} onSubmit={event => {
              event.preventDefault()
              const values = new FormData(event.currentTarget)
              void run(() => editWord(detail.id, String(values.get('text')).trim(), String(values.get('meanings')).split('\n').map(s => s.trim()).filter(Boolean)))
            }}><input name="text" aria-label="표제어" defaultValue={detail.text} required/><textarea name="meanings" aria-label="뜻" defaultValue={detail.meanings.join('\n')} required/><button>저장</button></form></details>
          </article> : <>
            <section ref={wordList} className="panel wordlist"><p aria-live="polite">{words.length}개 어휘{words.length > 0 && ` · ${firstWord + 1}–${firstWord + visibleWords.length}`}</p>
              {visibleWords.map(w => <button key={w.id} onClick={() => setSelected(w.id)}><strong>{w.text}</strong><span>
                {w.meanings.join(' · ')}{wordFlags.get(w.id)?.bookmarked && ' · 북마크'}{wordFlags.get(w.id)?.suspended && ' · 학습 보류'}
              </span></button>)}
            </section>
            <Pagination label="단어장 페이지" page={currentWordPage} count={pageCount} change={changeWordPage}/>
          </>}
        </>}
        {page === 'stats' && <>
          <StudyProgress {...studyProgress(data, states, '')}/>
          {(['scheduled','custom'] as const).map(kind => {
            const events = rates.filter(e => e.mode === kind)
            const days = new Map<string, number>()
            for (const event of events) { const day = studyDay(event.reviewedAt); days.set(day, (days.get(day) ?? 0) + 1) }
            return <section key={kind} className="panel"><h2>{kind === 'scheduled' ? '정규 학습' : '자유 학습 및 오답 집중'}</h2>
              <p>{events.length}회 평가 · {new Set(events.map(e => e.cardId)).size}장 학습 · 회상 성공률 {events.length ? Math.round(100 * events.filter(e => e.rating > 1).length / events.length) + '%' : '—'}</p>
              <RatingLists events={events} data={data} mode={kind} onWord={id => {
                setSelected(id)
                location.hash = 'words'
              }}/>
              <h3>최근 35일</h3><div className="heatmap">{Array.from({length:35}, (_, i) => {
                const day = studyDay(new Date(now.getTime() - (34 - i) * 86_400_000))
                const count = days.get(day) ?? 0
                return <span key={day} title={day + ' · ' + count + '회'} aria-label={day + ' ' + count + '회'} data-level={Math.min(4, count)}/>
              })}</div>
            </section>
          })}
          <section className="panel"><h2>복습 예정</h2>{Array.from({length:7}, (_, i) => {
            const day = studyDay(new Date(now.getTime() + i * 86_400_000))
            const count = available(data, flags, '').filter(c => {
              const state = states.get(c.id)!
              return state.state !== State.New && (i === 0 ? studyDay(state.due) <= day : studyDay(state.due) === day)
            }).length
            return <div className="row forecast" key={day}><span>{day}</span><meter value={count} max={Math.max(1, data.cards.length)} aria-label={day}/><strong>{count}장</strong></div>
          })}</section>
        </>}
        {page === 'settings' && <>
          <section className="panel"><h2>학습 설정</h2>
            <div className="settings-grid">
              <label>테마<select value={prefs.theme} onChange={e => void update({ theme: e.target.value as Preferences['theme'] })}><option value="system">시스템</option><option value="light">라이트</option><option value="dark">다크</option></select></label>
              <label>목표 기억률 (%)<input type="number" min="70" max="99" defaultValue={Math.round(prefs.retention * 100)} onBlur={e => { if (e.target.validity.valid && e.target.value) void update({ retention: Number(e.target.value) / 100 }) }}/></label>
              {(['newLimit','reviewLimit'] as const).map((key,i) => <label key={key}>{i === 0 ? '신규 한도' : '복습 한도'} (0 = 무제한)<input type="number" min="0" defaultValue={prefs[key]} onBlur={e => { if (e.target.validity.valid) void update({ [key]: Number(e.target.value) }) }}/></label>)}
              <label><input type="checkbox" checked={prefs.pronunciation} onChange={e => void update({ pronunciation: e.target.checked })}/> 발음 표시</label>
              <label><input type="checkbox" checked={prefs.examples} onChange={e => void update({ examples: e.target.checked })}/> 예문 표시</label>
            </div>
          </section>
          <section className="panel"><h2>데이터</h2><div className="actions"><button disabled={busy} onClick={() => void run(exportData)}>JSON 내보내기</button>
            <label>JSON 가져오기<input type="file" accept=".json,application/json" onChange={event => {
              const file = event.target.files?.[0]; event.target.value = ''
              if (file) void run(async () => {
                const payload = JSON.parse(await file.text())
                if (payload && typeof payload === 'object' && 'backup' in payload) {
                  await importData(validateBackup(payload.backup), true, db, payload.flags)
                } else {
                  await importData(payload && typeof payload === 'object' && 'reviews' in payload ? validateBackup(payload) : validateCatalog(payload))
                }
                setMessage('JSON 가져오기 완료')
              })
            }}/></label></div>
            <details><summary>카드 학습 상태 초기화</summary><select aria-label="초기화할 카드" id="reset-card"><option value="">카드 선택</option>{data.cards.map(c => <option key={c.id} value={c.id}>{data.vocabulary.find(w => w.id === c.vocabularyId)?.text} · {c.direction}</option>)}</select>
              <button onClick={() => {
                const id = (document.getElementById('reset-card') as HTMLSelectElement).value
                if (id && confirm('이 카드의 현재 복습 일정을 초기화할까요?')) void run(async () => {
                  await append({ eventId: crypto.randomUUID(), cardId: id, reviewedAt: new Date().toISOString(),
                    deviceId: await deviceId(), mode: 'scheduled', type: 'reset', schedulerVersion: '5.4.2', configVersion: config.id }, config)
                  setLast(undefined)
                })
              }}>일정 초기화</button>
            </details>
          </section>
          <section className="panel"><h2>GitHub 동기화</h2>
            <p>저장 대기 {progress.pending + progress.pendingChanges}건 (복습 {progress.pending} · 어휘·카드 상태 {progress.pendingChanges})</p>
            <p>최근 성공 {progress.last ? new Date(progress.last).toLocaleString('ko-KR') : '—'}</p>
            <div className="actions">
              <button className="primary" disabled={busy || syncing} onClick={() => void sync()}>{syncing ? '동기화 중…' : '동기화'}</button>
              <button disabled={busy || syncing} onClick={onLogout}>로그아웃</button>
            </div>
            <p role="status">{syncStatus}</p>
          </section>
        </>}
      </>}
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
