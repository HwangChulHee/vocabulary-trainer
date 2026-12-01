# Vocabulary Trainer

영어 어휘를 한국어 뜻과 예문으로 학습하는 개인용 반응형 PWA입니다. 정규 학습은 FSRS 일정에 반영되고 자유 학습과 오답 집중은 별도 통계에 기록됩니다.

## 실행

Node.js 22.12 이상에서 실행합니다.

```sh
npm ci
npm run dev
npm run lint
npm run typecheck
npm test
npm run validate
npm run build
npm run preview
```

Vite가 표시한 `/vocabulary-trainer/` 경로를 엽니다. 오프라인 동작은 프로덕션 빌드를 HTTPS 또는 localhost에서 한 번 정상 로드한 뒤 확인할 수 있습니다. 모바일 지원 브라우저에서 홈 화면에 추가할 수 있습니다.

PC·모바일 자동 테스트는 `npx playwright install chromium` 실행 후 `npm run test:browser`로 확인합니다. `npm run build`를 먼저 실행하고 4173 포트를 비워 둡니다.

## 가져오기 및 학습

설정 → 데이터 → JSON 가져오기에서 카탈로그 또는 앱 백업을 선택합니다. PDF에서 등록한 개인용 카탈로그는 작업 공간의 `.private/catalog.json`에 있습니다. 학습 기록은 IndexedDB에 저장되며 같은 카드 ID가 여러 단어장에 속할 때 일정을 공유합니다. 정답을 보려면 Space, 평가하려면 1–4 또는 공개 후 Space(Good), 취소하려면 Ctrl+Z, 종료하려면 Esc를 누릅니다.

JSON 백업에는 북마크와 학습 보류도 포함됩니다. 이전 JSON 백업과 카탈로그도 가져올 수 있습니다. 앱에 새 버전이 준비되면 학습과 저장을 마친 뒤 **업데이트 후 다시 열기**를 선택하세요.

## GitHub Pages

이 저장소의 Settings → Pages → Build and deployment → Source에서 **GitHub Actions**를 선택합니다. 코드가 `main`에 올라간 뒤 Actions의 **Deploy Pages**를 실행합니다. 배포가 성공하면 [Vocabulary Trainer](https://hwangchulhee.github.io/vocabulary-trainer/)에서 열 수 있습니다. [GitHub Pages 공식 안내](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## PC·모바일 동기화

마지막 카드를 평가하거나 학습을 종료하면 동기화를 시도합니다. 오프라인에서 저장한 평가는 다시 연결되면 전송합니다. 단어장에서 북마크와 보류를 필터링할 수 있으며, 통계의 평가별 목록도 50장씩 표시합니다.

설정의 저장 대기는 복습 기록과 로컬에서 변경한 어휘·단어장·카드 상태를 구분해 표시합니다.

GitHub에 로그인한 상태에서 Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token을 엽니다. Resource owner로 저장소 소유자를, Repository access에서 `HwangChulHee/vocabulary-trainer`만 선택합니다. Repository permissions에서 Contents를 **Read and write**로 설정하고 만료 기간을 지정합니다. [GitHub PAT 공식 안내](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)

앱을 열면 로그인 화면에서 GitHub PAT와 같은 암호화 비밀번호를 입력합니다. 앱이 GitHub의 PAT 응답과 데이터 복호화를 확인한 뒤 로컬 데이터와 병합하고 학습 화면을 엽니다. 로그인 자체는 읽기 요청입니다. 연결 중에는 창에 다시 초점을 맞추거나 네트워크가 돌아올 때와 5분마다 동기화합니다. 로그인 정보는 현재 브라우저 또는 설치한 앱의 로컬 저장소에 보관합니다. 새로고침하거나 앱을 닫았다 다시 열어도 학습을 계속할 수 있습니다. 로그아웃하거나 사이트 데이터를 지우면 저장된 로그인 정보가 삭제됩니다.

로그인 후 설정 → GitHub 동기화의 **동기화** 버튼이 최신 GitHub 데이터를 가져오고 로컬 변경을 저장합니다. 결과에 새 어휘와 복습 기록 건수 또는 실패 이유를 표시합니다. 공개 암호화 파일 자체는 GitHub에서 PAT 없이 내려받을 수 있으며 복호화에는 비밀번호를 사용합니다.

동기화 결과에는 기존 어휘 갱신 건수도 표시됩니다. 설정에서 마지막 동기화 성공 시각을 확인할 수 있습니다. 단어장 검색은 선택한 단어장 전체에 적용되며 결과는 페이지당 50개씩 표시합니다. 상세 화면의 관련 어휘를 선택해 이동한 뒤 **이전 어휘**로 돌아올 수 있습니다.

단어장, 어휘, 카드, 북마크, 보류, 복습 이벤트와 일정 설정은 AES-256-GCM으로 암호화해 동일 저장소의 data/sync.encrypted.json에 보관합니다. FSRS 일정은 내려받은 이벤트로 재구성합니다. 개인 화면 설정은 기기별로 유지됩니다. Pages에는 앱 셸만 배포합니다.

공개 저장소의 암호문은 누구나 다운로드할 수 있습니다. 네 자리 PIN은 가능한 조합이 10,000개이므로 공개 저장소에서 쉽게 검증할 수 있습니다. 기존에 공개 커밋된 내용을 암호화해도 과거 커밋은 계속 공개됩니다.

초기 카탈로그 및 새 어휘 배치의 암호화는 docs/IMPORT_POLICY.md를 참조합니다.

## 문서

- [요구사항 및 UI](docs/REQUIREMENTS.md)
- [아키텍처 및 동기화](docs/ARCHITECTURE.md)
- [데이터 모델](docs/DATA_MODEL.md)
- [어휘 등록 정책](docs/IMPORT_POLICY.md)
- [구현 계획](docs/IMPLEMENTATION_PLAN.md)
- [에이전트 작업 규칙](AGENTS.md)
