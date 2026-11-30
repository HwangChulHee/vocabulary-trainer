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

## GitHub Pages

이 저장소의 Settings → Pages → Build and deployment → Source에서 **GitHub Actions**를 선택합니다. 코드가 `main`에 올라간 뒤 Actions의 **Deploy Pages**를 실행합니다. 배포가 성공하면 [Vocabulary Trainer](https://hwangchulhee.github.io/vocabulary-trainer/)에서 열 수 있습니다. [GitHub Pages 공식 안내](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## PC·모바일 동기화

GitHub에 로그인한 상태에서 Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token을 엽니다. Resource owner로 저장소 소유자를, Repository access에서 `HwangChulHee/vocabulary-trainer`만 선택합니다. Repository permissions에서 Contents를 **Read and write**로 설정하고 만료 기간을 지정합니다. [GitHub PAT 공식 안내](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)

PC와 모바일에서 각각 앱의 설정 → GitHub 동기화에 토큰을 입력합니다. 공개 저장에 동의하는 경우 체크박스를 선택하고 지금 동기화를 누릅니다. 토큰은 현재 페이지의 메모리에 유지됩니다. 개인용 카탈로그와 그 카드의 평가를 기기 사이에서 옮기려면 JSON 백업을 내보낸 후 상대 기기에서 가져옵니다.

공개 저장소에 저장한 학습 기록은 누구나 볼 수 있고 삭제 후에도 커밋 이력에 남을 수 있습니다. 교재 원본, 대량 교재 기반 카탈로그와 인증 토큰은 커밋 대상에서 제외합니다.

## 문서

- [요구사항 및 UI](docs/REQUIREMENTS.md)
- [아키텍처 및 동기화](docs/ARCHITECTURE.md)
- [데이터 모델](docs/DATA_MODEL.md)
- [어휘 등록 정책](docs/IMPORT_POLICY.md)
- [구현 계획](docs/IMPLEMENTATION_PLAN.md)
- [에이전트 작업 규칙](AGENTS.md)
