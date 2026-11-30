# 아키텍처

React + TypeScript + Vite + Tailwind, Dexie/IndexedDB, ts-fsrs, GitHub REST API, PWA, GitHub Actions/Pages. 구현 시 호환 버전을 확인하여 lockfile에 고정한다.

## 구조
```text
src/
  components/
  features/{decks,vocabulary,study,statistics,settings}/
  scheduler/
  storage/
  sync/
  types/
data/
  vocabulary/
  decks/
  reviews/
  progress/
  imports/
  settings.json
schemas/
scripts/
tests/
docs/
.github/workflows/
```

## 원본 및 캐시
GitHub main의 data는 원격 원본. IndexedDB는 로컬 작업 복제본 및 outbox. 리뷰 이벤트가 학습 상태의 원본이며 progress는 재생성 가능한 스냅샷이다. 평가와 outbox 저장은 하나의 로컬 트랜잭션으로 처리한다.

## 동기화
- 앱 시작, 수동 요청, 온라인 복구 시 pull; 변경 후 최대 5분 및 명시적 세션 종료 시 push 시도. 페이지 강제 종료 시 전송 보장 불가, outbox 보존 후 다음 실행에서 재시도.
- 리뷰 파일은 UTC 날짜별로 분할하고 이벤트 UUID로 합집합 병합한다. 동일 UUID의 서로 다른 payload는 오류로 격리한다.
- 원격 HEAD를 읽고 최신 데이터와 outbox를 병합하고 검증한다. Git Data API의 tree/commit/ref update(비강제)를 사용해 여러 변경 파일을 원자적으로 커밋한다. HEAD 변경으로 실패하면 최신 HEAD를 다시 읽고 제한된 재시도/백오프. 필요 시 Contents API의 SHA 기반 단일 파일 갱신을 검토하되 부분 성공 복구 테스트 필수.
- 이벤트 순서는 UTC reviewedAt, eventId 순으로 결정한다. 동일 카드의 동시 오프라인 평가도 보존하고 재생하며 충돌 가능성을 표시한다. 기기 시계 편차/미래 날짜 감지, 잘못된 시간은 자동 수정하지 않는다.
- 원격 커밋 확인 후에만 outbox 항목을 제거한다. 실패/인증 만료/레이트 제한 시 학습은 계속 가능.
- 어휘/단어장 변경은 안정 ID 기반으로 병합, 충돌하는 필드 수정은 사용자 확인 또는 별도 충돌 기록. 설정 충돌은 명시적 최신 수정 시각 정책 적용.
- UI에 마지막 성공 시간, 대기 이벤트 수, 오류, 동기화 버튼 표시.

## 인증 및 공개 범위
개인용 fine-grained PAT(이 저장소, Contents read/write 최소 권한) 입력. 기본 세션 메모리 저장, 재접속 시 재입력. 영구 저장은 보안 위험 검토 후 명시적 선택 기능으로만 제공. 토큰을 URL, 소스, JSON, 로그, 서비스워커 캐시, 빌드 산출물에 넣지 않는다. XSS 방지, CSP 검토, 외부 스크립트 최소화. 공개 저장소에서는 데이터가 공개되므로 최초 원격 학습 저장 전 명확한 동의 필요. 비공개 전환 시 Pages 요금제/접근 정책을 별도 확인한다. 공개 데이터 삭제 후에도 Git 이력에 남을 수 있다.

## 배포
GitHub Pages 프로젝트 경로에 맞춰 Vite base 및 PWA scope 설정. 해시 라우팅 등 정적 호스팅 호환 방식 사용. 앱 코드 변경만 배포를 트리거하고 data 변경은 검증만 수행한다. 원격 데이터는 API로 가져와 재배포 없이 반영. 서비스워커에 인증 응답/토큰 캐시 금지. 새 버전 업데이트와 IndexedDB 스키마 마이그레이션 검증.

## 첫 구현 결정

Node 22 환경에 맞춰 ts-fsrs 5.4.2를 사용한다. IndexedDB 초기 스키마는 v1이다. 서비스 워커의 앱 셸 목록과 캐시 버전은 Vite 빌드에서 생성한다. 업데이트는 기존 앱 탭을 닫은 뒤 새로 열 때 활성화된다. GitHub 동기화는 원격 카탈로그를 읽고 원격에 등록된 카드의 리뷰와 필요한 설정 버전만 기록한다. 단어 수정 및 비공개 카탈로그는 로컬에 저장하며, 공유용 어휘 등록은 검증된 카탈로그를 Git으로 수정한다.
