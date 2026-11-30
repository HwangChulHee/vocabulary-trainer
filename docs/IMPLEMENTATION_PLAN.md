# 구현 계획

Codex는 아래 순서로 구현한다. 각 단계별 테스트 및 문서 동기화, 결과 커밋. 실제 교재 등록은 스키마와 검증 도구 완료 이후 별도 수행.

1. Bootstrap: Vite React TS, Tailwind, lint/typecheck/test/build, 프로젝트 구조, lockfile, README 실행법, gitignore.
2. 데이터 계약: JSON Schema, TS 타입, 검증 CLI, 안정 ID, 중복 및 참조 검사, 독자 작성 fixture. 오류 시 비정상 종료.
3. 저장소: Dexie migration, 원격/로컬 캐시, 트랜잭션 outbox, import/export 및 재시작 복구.
4. Scheduler: ts-fsrs 고정 버전 및 어댑터, UTC/학습일 경계, 4개 평가 간격 미리보기, due queue, 학습 단계, 자유 학습 분리, undo/reset 이벤트 및 replay.
5. UI: 홈/학습/단어장/통계/설정, 한글 발음 강세, 단축키, 모바일 하단 및 PC 사이드 메뉴, 테마. 음성 없음.
6. GitHub Sync: PAT 입력 및 검증, 최신 HEAD 기반 읽기/병합/비강제 커밋, outbox 재시도, 다기기 충돌/오프라인 테스트, 비밀번호 기반 암호화 동기화.
7. PWA 및 CI/CD: 오프라인 앱 셸, 업데이트, 프로젝트 base, 앱 변경 배포/데이터 변경 검증 분리, GitHub Pages 설정 안내.
8. E2E: 모바일/PC viewport, 학습/검색/통계, 동시 오프라인 학습, 취소/초기화, 인증 만료, 네트워크 중단, 충돌, 중복 이벤트 및 마이그레이션.
9. 초기 어휘 등록: 사용자 자료 범위/공개 권리 확인 후 IMPORT_POLICY에 따라 별도 배치. 실제 학습 이력 미변경.

## Definition of Done
npm ci 및 lint/typecheck/test/build 성공; 실제 동기화는 사용자 PAT와 테스트 저장소/명시적 테스트 데이터로 검증(실사용 이력 오염 금지); 오프라인 재시작과 두 기기 병합 검증; 배포 URL 확인; 토큰/원본 교재 유출 없음. 미검증 기능 및 사용자 설정 필요 사항 명시.

## Codex 시작 지시
README.md, AGENTS.md, docs 전체를 읽고 위 순서로 구현하라. 설계와 실제 라이브러리/API가 충돌하면 근거를 확인하고 문서에 결정 기록을 남겨라. 별도 서버/DB/음성/시험기간 기능을 도입하지 말라. 초기에는 자체 작성 fixture만 사용하고 실제 PDF 추출은 별도 작업으로 남겨라. 각 단계 검증 결과와 남은 이슈를 보고하라.

## 현재 검증 범위

카탈로그 검증과 IndexedDB 재열기, FSRS 단계, 취소, 동시 평가 합집합 및 UUID 충돌을 로컬 테스트에서 검증한다. PC 1440px 및 모바일 390px Edge에서 검색, 평가, 취소, 통계 및 오프라인 재로딩을 점검했다. 실제 PAT를 사용한 테스트용 원격 저장소 동기화, 두 실기기 검증, Pages 게시 확인은 남아 있다. 초기 교재 등록은 .private의 배치 manifest를 기준으로 계속한다.
