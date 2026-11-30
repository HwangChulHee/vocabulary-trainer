# Vocabulary Trainer

개인용 영어 어휘 암기 웹 앱. Anki 방식의 FSRS 반복 학습과 ChatGPT를 통한 PDF/이미지 어휘 등록을 결합한다.

## 목표
- PC 웹 및 모바일 PWA, 반응형 UI, 라이트/다크 모드
- 영어 → 한국어 카드, 한글 발음 및 강세, 예문과 번역
- 신규/학습/복습/재학습, 자유 학습, 오답 집중, 통계
- 앱과 단어 및 학습 기록을 이 저장소 하나에서 관리
- GitHub Pages 배포, GitHub API 동기화, IndexedDB 오프라인 학습
- 별도 서버/외부 DB/음성/시험 기간 제한 없음

## 문서
- [요구사항 및 UI](docs/REQUIREMENTS.md)
- [아키텍처 및 동기화](docs/ARCHITECTURE.md)
- [데이터 모델](docs/DATA_MODEL.md)
- [어휘 등록 정책](docs/IMPORT_POLICY.md)
- [구현 계획](docs/IMPLEMENTATION_PLAN.md)
- [에이전트 작업 규칙](AGENTS.md)

## 상태
설계 단계. 앱, 배포, 실제 단어 등록은 아직 미구현.

## 주의
현재 공개 저장소이므로 커밋된 학습 기록 및 단어 데이터는 공개된다. 실제 학습 데이터 원격 저장 활성화 전에 사용자가 이를 확인하도록 한다. 교재 원본, 교재 전체를 재현하는 편집물, 인증 토큰은 커밋하지 않는다.
