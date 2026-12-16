# 인터넷등기소 Playwright Transport 구현 및 검증

**전체 상태 PARTIAL** · 로컬 Chrome에서 브라우저 실행, 로그인 상태 대기, 조회 입력, POST 응답 수집, 기존 Collector와 PostgreSQL 연결을 검증했다. 이후 실제 인터넷등기소에서 운영자가 수동으로 조회한 0건 응답도 확인했다. [회원 알림 경로와 운영 전 조건](ALERT_READINESS.md)

| 항목 | 상태 | 근거 |
| --- | --- | --- |
| 브라우저 Transport | PASS · 로컬 | 설치된 Chrome으로 독립 컨텍스트를 열고 Headed·Headless 실행 및 종료를 확인했다. 페이지 비정상 종료와 조회 시간 초과를 분류했다. |
| 로그인 상태 관리 | PASS · 로컬 | 로그인 전 조회 보류, 사용자 조작을 기다리는 로컬 흐름, 401 만료, 403 거부, 429 조회 제한 뒤 같은 세션의 후속 요청 중지 |
| 조회 입력 인터페이스 | PASS · 로컬 | 기존 임대에서 부동산 고유번호를 가져오고, 소유자 이름·내부 부동산 구분을 전달했다. 인터넷등기소 화면 Locator와 구분 코드 매핑은 확인 대기다. |
| 응답 수집 | PASS · 로컬 | 관찰을 시작한 후 설정된 출처·정확한 경로·POST 조건에 맞는 요청의 응답을 읽었다. HTML, 잘못된 JSON, HTTP 오류, 네트워크 단절, 시간 초과 분류를 검증했다. |
| 정상 빈 결과 | PASS · 로컬 | 앞선 작업에서 검증한 `FAIL`·메시지 코드·빈 배열·페이지 정보 조합을 기존 파서가 정상 처리했다. |
| 실제 사건 필드 매핑 | PARTIAL | 합성 사건은 기존 변경 감지 경로에 연결했다. 실제 성공 표식과 사건 식별·상태·목적 매핑에는 비식별 실제 응답이 필요하다. |
| 기존 시스템 연동 | PASS · 로컬 | Chrome → Collector → 기존 PostgreSQL 기준선 → 합성 신규 사건 → 앱 알림을 검증했다. 후속 불완전 응답에서 사건·마지막 성공 시각을 보존했다. 마이그레이션과 운영 DB 변경은 없었다. |
| 실제 인터넷등기소 연결 | PARTIAL | 운영자 로그인 확인과 수동 조회의 0건 JSON 수신은 PASS. 실제 사건·세션 만료와 자동 화면 조작은 미검증이다. |
| 자동 반복 조회 | PARTIAL | LIVE 실행은 브라우저 생성 전에 차단한다. 운영 주체가 허용한 방식과 호출량, 실제 화면 단계와 페이지 이동을 확인해야 한다. |
| 운영 배포 | PARTIAL | 실제 공급자 기준선 분리, 장기 세션 정책, 개인정보 처리와 배포 검증이 필요하다. |

## 전송 및 세션 설계

- 사용자가 수동 조회에서 확인한 엔드포인트는 `POST /biz/Pr10SprtApplCsprCsInqCtrl/retrieveApplCsprCsList.do`다. Playwright는 브라우저에서 발생한 요청의 응답을 관찰한다. 확인된 `addrData`, `pinData`, `smplData`, `websquare_param`과 세부 필드의 전송 값 및 필수 조건은 실제 구현 계약이 확보되면 검증한다. [Playwright 네트워크 API](https://playwright.dev/docs/network)
- 수동 브라우저에서 로그인과 조회는 운영자가 수행한다. 터미널에서 로그인 완료를 확인하면 HTTPS 출처를 확인하고, 관찰 준비 이후 발생하는 요청의 응답을 분류한다. 실제 로그인 성공을 확정하는 페이지 표식이나 동일 출처 로그인 화면으로 돌아가는 만료 흐름은 아직 확인되지 않았다. 검증 전에는 수동 결과를 DB에 기록하지 않는다.
- Playwright 컨텍스트는 실행 단위로 격리한다. 세션 파일이나 원본 응답을 저장하지 않는다. 시간 초과, 브라우저 종료와 요청 실패를 정형 코드로 반환한다. 실제 세션 갱신이나 저장·재사용은 허용 범위 확인이 필요하다. [Playwright 컨텍스트](https://playwright.dev/docs/api/class-browsercontext) · [인증 상태 관리](https://playwright.dev/docs/auth)
- 현재 브라우저 전송은 첫 페이지 조회까지 지원한다. 두 번째 페이지가 필요한 것으로 확인되면 기존 Collector가 불완전 응답으로 처리한다. 실제 화면의 페이지 이동과 일관된 결과 조회 규칙이 확인된 후 추가 전송을 연결한다.
- 운영 주체가 공식 HTTP/API를 허용하면 `IrosTransport`를 구현해 교체할 수 있다. Playwright가 허용되면 검증된 화면 조작을 별도 드라이버에 연결한다. 자동화 전 실제 조회 입력과 응답의 대상 동일성도 확인한다.

## 모드와 실행 명령

설치된 Chrome과 Node.js 22.13 이상을 사용하는 개발 환경 기준이다.

검증 결과는 기존 회귀 테스트 44건, Playwright·PostgreSQL 통합 테스트 8건, 별도 Headed 시작·종료 시험, TypeScript 검사 및 Next.js 빌드 통과다. 수동 JSON 명령은 `ok_empty`를 출력했고 LIVE 명령은 브라우저 시작 전 종료 코드 2를 반환했다.

```powershell
npm ci
# MOCK 및 기존 웹 서비스 회귀 테스트
npm test
# FIXTURE. 로컬 서버와 Playwright Chrome, 일회용 PostgreSQL 사용
npm run test:registry:browser
# MANUAL. 비식별 JSON을 입력해 분류만 확인
npm run registry:transport -- manual-json test/fixtures/iros/empty-confirmed.json
# MANUAL. 대화형 터미널에서 빈 Headed Chrome을 열고 사용자가 직접 입력
npm run registry:transport -- manual-browser
# 사건 자료가 있는 경우만 사용. 사용자가 최종 확인을 누를 때 한 번 관찰
npm run registry:transport -- manual-schema
# 보유한 비식별 첫 페이지 JSON 한 건의 구조 확인
npm run registry:transport -- manual-schema-json test/fixtures/iros/empty-confirmed.json
# LIVE. 실행 차단 상태 확인
npm run registry:transport -- live
```

Fixture의 기본 브라우저는 Headless Chrome이다. PowerShell에서 `$env:IROS_FIXTURE_HEADED='1'`로 Headed 동작을 확인할 수 있고 `$env:IROS_FIXTURE_BROWSER='msedge'`로 Edge를 선택할 수 있다. 기존 `npm run registry:collection -- tick`은 Mock 운영 경로이며, IROS 브라우저 전송은 이 명령에 등록하지 않았다.

## 사용자 수동 검증

1. `manual-browser` 명령이 열어 준 Chrome의 주소창에서 [인터넷등기소](https://www.iros.go.kr/)에 직접 접속해 로그인하고 **등기지원 서비스 → 부동산 등기신청사건 처리현황**을 연다.
2. 터미널에서 Enter를 누른다. 관찰 준비 안내가 표시되면 접근 권한이 있는 부동산을 한 번 직접 조회한다. 터미널에서는 정상 빈 결과 `ok_empty` 또는 정형 오류만 확인한다.
3. 실제 0건 응답은 앞서 확인했다. 사건이 없는 물건으로 이 단계를 반복할 필요는 없다.

## 사건이 있는 물건을 확보했을 때

1. 등기로 프로젝트 폴더에서 `npm run registry:transport -- manual-schema`를 실행한다. 운영자가 직접 로그인해 처리현황의 고유번호 탭에서 권한이 있는 물건을 조회한다. 동일 번호의 물건을 선택하고 **등기신청인 조회 → 소유자**를 선택해 이름을 입력한다. 이때 최종 확인은 아직 누르지 않는다.
2. 터미널에 돌아와 Enter를 누르고 대기 안내가 뜨면 2분 이내에 직접 팝업의 **확인**을 한 번 누른다. 최초 물건 검색과 최종 사건 응답을 분리하기 위한 순서다. 지정한 요청에 대한 응답 한 건만 관찰하고 창을 닫는다.
3. `unverified_rows`는 사건 후보 행이 있는 첫 페이지의 구조를 읽었다는 뜻이다. 자료형·일부 형식 단서와 페이지 정보만 제공하며 각 필드의 의미를 확정하지 않는다. `optional`은 해당 페이지 일부 행에서 키가 누락됐다는 뜻이다. `marker`는 제한된 결과 표식만 표시하며 그 외는 `other`다. `morePages`가 참이면 나머지 페이지는 확인되지 않았다. 추가 요청은 보내지 않는다.
4. `ok_empty`는 기존 0건 판정이다. 잘못된 구조, 오류 코드, 페이지 불일치 시 정형 오류를 출력한다. 이 도구의 종료 코드 0은 진단 작업 완료만 뜻한다. 결과를 운영용 사건이나 기준선으로 저장하지 않는다.
5. 출력은 첫 단계 영문 식별자 형태의 필드명과 형식 요약으로 제한한다. 민감할 수 있는 키, 길거나 비정형인 키 등은 생략할 수 있고 중첩 값은 펼치지 않는다. 키 자체에 개인정보가 있을 수 있으므로 공유 전 직접 검토한다. 원본 JSON, 요청 본문, 이름, 쿠키, 인증정보, HAR은 보내지 않는다. 실제 의미를 확인하려면 화면 항목과 해당 필드명의 대응 관계만 기록한다.

이미 비식별 처리한 첫 페이지 JSON 파일이 있으면 `npm run registry:transport -- manual-schema-json "파일경로"`로 오프라인에서 확인한다. 이 명령은 브라우저를 열지 않는다.

## 변경 경로

- 의존성과 CLI 명령은 `package.json`, `package-lock.json`, `scripts/iros-transport.ts`에 있다.
- 브라우저 전송과 입력 전달은 `src/lib/monitor/providers/iros-browser-transport.ts`, `providers/iros-provider.ts`, `collection-worker.ts`, `types.ts`에 있다.
- Playwright와 PostgreSQL 통합 테스트는 `test/iros-browser.integration.ts`에 있다.
- 작업 이력은 `docs/registry-monitoring/PROGRESS.md`와 이 문서에 기록했다.
