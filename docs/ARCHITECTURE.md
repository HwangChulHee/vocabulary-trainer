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

GitHub main의 data/sync.encrypted.json이 어휘와 학습 상태의 원본이다. 기존 평문 카탈로그·리뷰 파일은 암호문이 생성되기 전 최초 마이그레이션에서 읽는다. GitHub의 HEAD를 기준으로 복호화한 원격 데이터와 로컬 캐시를 안정 ID로 병합한다. 동일 UUID의 서로 다른 리뷰 내용은 충돌로 처리한다. 카탈로그, 리뷰, 설정 버전, 북마크 및 보류는 한 파일로 원자적으로 커밋한다. ref 갱신은 non-force이고 충돌 시 최신 HEAD에서 재시도한다. 원격 기록 확인과 로컬 병합 이후 outbox를 정리한다.

비밀번호 복구는 공개 암호문을 raw.githubusercontent.com에서 인증 헤더 없이 읽어 로컬 데이터와 병합한다. 이 경로는 GitHub에 쓰지 않으며 로컬에만 있는 복습 이벤트는 outbox에 남긴다. 앱 진입 전 PAT로 GitHub 읽기를 인증하고 입력한 비밀번호로 암호문을 복호화한다. 확인된 데이터를 로컬에 병합한 뒤에만 학습 UI를 연다. 로그인 세션은 같은 브라우저 또는 설치 앱을 다시 열어도 유지되며 오프라인에서도 로컬 학습을 이어 간다. 로그아웃하면 세션을 지운다. 연결한 페이지는 포커스 복귀, 온라인 복구, 5분 주기 및 세션 종료 시 동기화한다. 자유 학습과 예약 학습 기록은 함께 보존하며 일정은 기존 FSRS 버전과 리뷰로 재생한다.

## 인증 및 배포

PAT와 비밀번호는 현재 브라우저 또는 설치 앱의 localStorage에 보관하고 로그아웃 시 삭제한다. 기존 탭의 sessionStorage는 다음 실행 시 이전한다. PBKDF2-SHA256 600,000회 및 무작위 salt로 키를 만들고 새 nonce로 AES-256-GCM 암호화를 수행한다. GitHub Pages는 앱 셸만 배포하며 API 응답과 자격 증명은 서비스워커 CacheStorage에 저장하지 않는다. GitHub 데이터 변경은 앱 재배포 없이 반영된다.
