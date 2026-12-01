# 데이터 모델

스키마 버전 1. JSON UTF-8, UTC ISO 8601 타임스탬프, UUID 기반 안정 ID. 초기 스키마 구현 전 이 문서를 계약으로 사용한다.

## Vocabulary
- id, schemaVersion, text(표제어/표현), normalizedText, type(word/phrase/phrasal_verb), partOfSpeech, senseKey
- pronunciation: ko, segments(string[]), stressIndices(number[], 0-based), locale(en-US 기본), ipa(선택). 한글 발음은 근사치이며 불확실하면 검토 대기.
- meanings: 한국어 뜻 배열. examples: {en,ko} 배열(자체 생성).
- relations: {targetId?,text,type:derivative/synonym/antonym/confusable} 배열.
- collocations: {en,ko} 배열. notes, tags.
- sources: {sourceId,chapterId,page?,entryNumber?,frequency?} 배열. 출제 빈도는 출처별 속성.
- createdAt, updatedAt, status(active/archived).
- 중복 후보 키: 정규화 표제어 + 품사 + 발음/의미 구분. résumé(명사)와 resume(동사)를 자동 병합하지 않는다. 악센트 문자를 무조건 제거하지 않는다. 같은 품사라도 의미가 크게 다르면 분리한다.
- ID는 수정/이동 시 유지. 삭제는 기본 archive, 리뷰 이력 보존.

## Deck
id, parentId(nullable), name, sortOrder, cardIds. TOEIC > 교재 > 챕터 계층. 상위 학습은 하위 카드 합집합. 동일 카드를 여러 deck에서 공유한다.

## Card
id, vocabularyId, direction(en_ko/ko_en), createdAt, status(active/suspended/archived). 기본 en_ko 한 개; 역방향은 명시적 생성. 카드 ID 영속. deck 소속이 상태에 영향을 주지 않음.

## ReviewEvent
eventId, cardId, reviewedAt, deviceId(임의 UUID), mode(scheduled/custom), type(rate/undo/reset), rating(1~4; rate만), targetEventId(undo만), durationMs(선택), schedulerVersion, configVersion.
- 이벤트 불변, 취소는 대상 rate의 ID를 참조하는 별도 이벤트. 초기화도 별도 이벤트.
- custom 평가는 통계만 반영. scheduled만 스케줄 재생.
- 알고리즘/설정 버전과 파라미터를 보존하여 동일 이벤트로 재생 가능하게 한다.
- 현재 상태는 카드별 FSRS 직렬화 데이터(due, stability, difficulty, state, lastReview, reps, lapses, 기타 라이브러리 필수 필드) 및 replay watermark. 정확한 필드는 고정 버전 타입을 따름.
- 리뷰와 설정 이력을 기반으로 스냅샷을 검증/재구성한다.

## 파일 배치
data/vocabulary/a.json 등 표제어 첫 문자 기준(기타 other.json), data/cards/ 하위 분할 JSON, data/decks/ 교재별 JSON, data/reviews/YYYY/MM/DD.json(UTC), data/progress/ 재생성 가능 스냅샷, data/imports/ 배치별 검증 기록, data/settings.json 및 scheduler 설정 버전 이력.
각 파일의 루트 구조는 schemaVersion + records 배열을 기본으로 하되 설정은 객체 사용. JSON Schema 및 참조 무결성 검사, ID 중복 검사, UTC/강세 범위 검사 구현 필수.

## 구현 파일 형식

카탈로그는 data/catalog.json의 schemaVersion, vocabulary, cards, decks를 함께 검증한다. 어휘 수정이 철자 분할 파일 간의 이동을 유발하지 않도록 현재 카탈로그를 한 파일에 저장한다. 리뷰는 예정대로 UTC 날짜별로 분할한다. data/settings.json은 설정 버전 배열이다. JSON 백업은 카탈로그에 reviews와 configs를 추가한다. 테마 및 표시 설정은 기기별 IndexedDB 상태다. 일정은 고정된 ts-fsrs 5.4.2와 보존한 목표 기억률로 이벤트에서 다시 계산한다.

## 암호화 동기화 형식

앱의 새 JSON 백업은 `{ backup, flags }`로 저장하며, 기존 평면 백업과 카탈로그도 가져올 수 있다. 가져올 때 flags의 카드 참조와 중복을 검사하고, 기존 카드 상태와 수정 시각 기준으로 병합한다. IndexedDB의 pendingChanges는 어휘, 카드, 단어장, 카드 상태의 미확인 변경을 추적한다.

카드의 북마크와 학습 보류는 각각 bookmarkedAt과 suspendedAt을 기준으로 병합한다. 기존 데이터에 개별 수정 시각이 없으면 해당 상태의 updatedAt을 사용한다. 이전 앱 버전을 열어 둔 기기는 리로드한 뒤 동기화한다.

data/sync.encrypted.json은 version, algorithm, salt, iv, ciphertext로 구성된다. 복호화한 데이터는 기존 백업과 카드별 flags 배열을 담는다. flags는 카드 ID, 북마크, 보류와 최종 수정 시각을 담고 최신 수정 시각을 우선한다. 과거 평문 파일은 초기 마이그레이션 입력으로 지원한다.
