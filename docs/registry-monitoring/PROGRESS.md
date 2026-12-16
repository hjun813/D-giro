# 등기로 수집기 작업 현황

[두 값으로 한 건 자동 조회](IROS_ONCE.md) · 로그인 확인 후 메뉴부터 최종 확인까지의 단건 실행 코드를 추가했다. 로컬 검증만 수행했으며 실사이트 자동 요청과 실회원 결과 저장은 비활성이다.

사건이 있는 표본을 확보했을 때 사용할 [수동 구조 진단](IROS_TRANSPORT.md#사건이-있는-물건을-확보했을-때)을 추가했다. 로컬 회귀 52건과 TypeScript 검사를 통과했다. 실제 사건의 필드 매핑과 자동 조회는 보류한다.

[관심 부동산 신청사건 알림 최종 점검](ALERT_READINESS.md) · 2026년 12월 13일. 회원용 수동 경로와 Mock 전용 워커를 구분한다. 당시 로컬 회귀 49건, 브라우저 10건 및 빌드 통과. 아래 단계별 테스트 수치는 최초 개발 시점의 기록이다.

**전체 상태 PARTIAL** · 로컬 Mock 워커 및 기존 앱 알림함 연동 경로 구현과 검증을 완료했다. 인터넷등기소 자동 연동은 접근 권한·조회 명세·개인정보 처리 조건이 확인될 때까지 보류한다.

후속 작업에서 사용자가 확인한 정상 빈 JSON 판정과 페이지·세션 처리 경계를 추가했다. 인터넷등기소 Collector의 PostgreSQL 연동을 로컬 Fixture로 검증했다. [후속 작업 내역](IROS_ADAPTER.md)

Playwright 브라우저 전송, 운영자 수동 응답 확인 명령과 로컬 Chrome·PostgreSQL 검증을 추가했다. 공식 화면 자동화는 허용 범위와 실제 Locator·페이지 동작을 확인한 뒤 연결한다. [Transport 실행 안내와 검증](IROS_TRANSPORT.md)

실제 수동 조회의 0건 JSON 수신과 Collector 판정을 확인했다. 첨부 화면의 첫 조회 → 대상 행 → 소유자 팝업 → 최종 확인을 로컬 흐름과 Fixture에 반영했다. [화면 매핑과 남은 DOM 확인](IROS_SCREEN_MAPPING.md)

| 단계 | 상태 | 결과 및 근거 |
| --- | --- | --- |
| 1 기존 프로젝트 | PASS | Next.js·Supabase, 인증, PDF 마스킹, 관심 등록, 수동 조회, 앱 알림함 분석. [기존 구조](CURRENT_ANALYSIS.md) |
| 2 인터넷등기소 | PARTIAL | 사용자 수동 확인과 공급자 공개 문서를 검토. 실제 로그인·세션·결과 자료, 대량·반복 권한 및 처리 근거 확인 대기. [공식·민간 자료와 확인 절차](IROS_VERIFICATION.md) |
| 3 수집기 | PASS | 교체 가능한 인터페이스, Mock, 전체 결과 검증, 오류 분류와 조회 이력. [아키텍처](ARCHITECTURE.md) |
| 4 변동 감지 | PASS | 관측 기준선, 조건별 식별, 버전, 미관측, 신규·상태·목적 이벤트, 트랜잭션. [데이터 모델](DATA_MODEL.md) · [비교 알고리즘](CHANGE_DETECTION.md) |
| 5 스케줄·알림 | PASS · Mock 검증 | 평일 1~3회, 작업 임대·타임아웃·백오프·중단, DB 발송대기·앱 알림·운영 지표. [실행 및 비용](COLLECTION_POLICY.md) |
| 6 검증 | PASS · 로컬 | 테스트 34건 및 네이티브 DB 경합 1건 통과. 기존 빌드, 수동 모니터링 검수, 100대상 Mock 처리량 검증. [테스트 결과](TEST_REPORT.md) |
| 7 실제 수집 | PARTIAL · 보류 | 외부 자동 호출, 운영 DB 적용, 실제 외부 알림 발송 시행 전. |

## 변경 경로

| 범위 | 경로 |
| --- | --- |
| 실행 명령 | `scripts/registry-collection.ts`, `package.json`, `package-lock.json` |
| 수집 및 응답 | `src/lib/monitor/collection-worker.ts`, `collection-result.ts`, `scheduler.ts`, `types.ts`, `providers/mock-provider.ts` |
| DB·사건·알림 | `supabase/migrations/0007_registry_collection.sql` |
| 검증 | `test/registry-collection.test.ts`, `test/registry-concurrency.integration.mjs`, `test/registry-test-platform.sql` |
| 문서 | `README.md`, `docs/README.md`, `docs/DECISIONS.md`, `docs/registry-monitoring/` |

## 남은 작업

1. **P0 권한 및 범위**. 운영 주체의 약관과 서면 허용 범위, 대상 소유자 정보의 처리 근거를 확인한다. 사용자가 제공할 자료는 비식별 정상 빈 결과·사건 포함 결과·세션 만료 또는 오류·다음 페이지 예시다. [검증 절차](IROS_VERIFICATION.md)
2. **P1 계약 및 어댑터**. 사람이 확인한 표본으로 공동명의, 구 소유자, 제3자 신청, 과거 기간, 완료 사라짐, 식별키, 상태 매핑을 검증하고 허용된 Collector를 연결한다. 세션 관리자와 보호장치 중단 신호는 검증된 명세에 맞춰 구현한다.
3. **P1 서비스 반영**. 실제 Supabase 통합 환경에서 서비스 역할 호출과 알림함을 확인한다. 검증된 데이터의 운영 사용자 UI 표시, 소유자 갱신 흐름, 채널 제공자의 멱등성 및 운영 알림 시스템을 연결한다.
4. **P2 용량 및 보관**. 계약 한도 아래 소규모 실측으로 조회·재시도·DB 부하와 로그 파기, 공급자·알림 비용을 확정한다.
