# 평일 18:30 예약 수집 실행기 (배포 설계안)

웹앱(Vercel)과 DB(Supabase)는 그대로 둔다. 수집기는 **별도 Linux amd64 예약 작업**에서 한 번 시작해 종료하는 구조다. 개발 PC를 켜 둘 필요는 없다. 이 변경은 실행기·이미지 설계만 준비하며 운영 작업을 생성하거나 라이브 조회를 활성화하지 않는다.

## 시간과 재실행

- 기본 모드는 `preflight`다. 파일과 연결 설정의 형식만 점검하며 Chrome을 열거나 원격 요청을 하지 않는다. 평일·시간대 검사나 회차 기록을 남기지 않는다.
- 추후 승인된 `tick`은 **한국시간 평일 18:30~18:44의 시작만** 허용한다. UTC로 설정된 스케줄러에서는 `30 9 * * 1-5`다. `REGISTRY_COLLECTION_HOLIDAYS`에 날짜를 쉼표로 넣으면 건너뛴다. 주말 뒤 소급 실행은 하지 않는다.
- `flock`과 영속 상태 디렉터리의 KST 날짜 기록으로 한 호스트에서 **하루 한 번의 시도**만 허용한다. 같은 날짜에 실패·종료 시간이 초과되어도 실제 요청이 이미 나갔을 수 있으므로 같은 날 자동 반복하지 않는다. 응답을 확인하지 못했을 때는 알림 없음으로 해석하지 않는다.
- 실제 일일 호출 상한은 승인 범위와 대상 제한으로 별도로 설정한다. 한 번의 예약 실행이 물건 한 채당 네트워크 요청 하나를 뜻하지 않는다. 여러 인스턴스를 띄우지 말고, 운영에서는 예약 작업 플랫폼의 동시 실행 금지와 DB 회차 임대도 같이 적용한다.
- 작업의 표준 종료 제한은 5분이며 `REGISTRY_IROS_RUN_TIMEOUT_SECONDS`로 30~840초 안에서만 조정한다. `flock`/GNU `timeout`은 Linux 이미지에 포함된다.

## 이미지 빌드 및 격리 사전 점검

이 저장소 루트에서 다음 명령으로 이미지 빌드를 검토한다. Chrome의 Linux 실행 환경은 amd64로 고정한다. Dockerfile 전용 허용 목록은 운영 비밀, 고객 문서, 개발 PC 브라우저 프로필을 빌드 컨텍스트에서 제외한다. 운영용 이미지는 검증 후 digest로 고정한다.

```sh
docker build --platform linux/amd64 -f deploy/registry-collector/Dockerfile -t deunggiro-registry-pilot:review .
```

`deploy/registry-collector/cron.example`은 **주석 처리된 preflight 예시**다. 테스트 호스트에서 일정 활성화 전에 같은 컨테이너 명령을 `--network none`으로 한 번 실행해 사전 점검만 확인한다. 파일 없이 실행해 성공으로 간주하지 않는다. 필수 설정은:

| 이름 | 용도 |
| --- | --- |
| `REGISTRY_IROS_PILOT_CONFIG` | 승인 내역과 한정된 시험 대상을 담은 운영자 소유의 비공개 JSON 경로. |
| `REGISTRY_IROS_SESSION_FILE` | 승인된 수동 로그인 후 별도 저장한 제한된 브라우저 세션 파일 경로. 쿠키·토큰을 포함할 수 있다. |
| `REGISTRY_IROS_SUPABASE_URL` | 제한된 파일럿과 검증에 사용하는 Supabase URL. |
| `REGISTRY_IROS_SERVICE_ROLE_KEY` | 서버 전용 DB 키. 플랫폼 비밀 변수로 주입한다. |
| `REGISTRY_IROS_RUN_STATE_DIR` | 회차 기록 전용 영속 디렉터리. 컨테이너 UID 소유, 모드 `0700`, 컨테이너 간 동일 경로로 연결. |
| `REGISTRY_IROS_RUN_MODE` | 기본 `preflight`. 승인 및 검증 전에는 `tick`을 설정하지 않는다. |

JSON 승인·세션 파일은 운영 호스트의 Git 외부 경로에서 관리한다. 컨테이너 계정(기본 `node`, UID 1000)만 읽도록 권한을 제한하고 읽기 전용으로 마운트한다. 세션 원문과 DB 키를 로그, 작업 인자, Git, 채팅, 이미지 레이어에 넣지 않는다. 명령 예시의 환경 파일도 저장소 밖에 권한을 제한해 보관하며, 실제 플랫폼에서는 가능하면 관리형 비밀 주입을 쓴다.

## 실제 예약 작업을 켜기 전

1. 운영기관이 허용한 자동 조회 방법, 파일럿 대상, 호출 한도를 확인한다. 접근 제한·세션 만료·보안 요청을 우회하지 않는다.
2. 조회 권한이 있는 범위에서 0건 응답과 사건 포함 응답 구조 및 상태를 확인한다. 문서 기반 모의 응답과 실제 응답을 구분하고, 운영 공개 대상과 별개로 승인된 시험 대상만 사용한다.
3. 승인된 비공개 설정·세션으로 `preflight`를 통과시키고, 격리된 DB에서 승인된 조회 결과가 중복 없이 알림까지 연결되는지 확인한다. 서비스 관리자에게 실패·세션 만료·조회 중단을 알리는 경로도 검증한다.
4. 비로소 승인 범위 내 원격 통신만 가능한 별도 작업 네트워크와 세션 관리 절차를 준비한다. `--network none`인 preflight 예제를 실제 운영 명령으로 그대로 복사하지 않는다. 승인된 실행 환경에서 운영자가 `tick`으로 바꾸고 평일 첫 회차를 확인한다.

## 단건 진단에서 예약 실행으로

1. 허용된 단건 진단 기록과 **정확한 물건 1건**을 비공개 파일에 준비한다(`version: 1`, `propertyUid`, `ownerName`, `authorization`). 승인에는 `origin: "https://www.iros.go.kr"`, `approvedByOperator: true`, 근거를 가리키는 `approvalReference`, 유효기간 `expiresAt`, 그리고 실제로 승인된 범위(`allowsSingleDiagnostic` / `allowsWeekdayScheduledLookup`)가 있어야 한다. 파일 자체가 운영기관의 승인을 증명하지 않으므로, 허용을 확인하기 전에는 만들어 가동하지 않는다.
2. 허용된 Linux 운영자 환경에서 별도의 Chrome 창으로 직접 로그인한다. 비공개 세션 디렉터리를 준비하고 `node --experimental-strip-types scripts/registry-iros-session-setup.ts`를 실행하면, 확인 후 새 세션 파일을 0600으로 저장한다. 기존 파일을 덮어쓰지 않고 자동 로그인이나 보안문자 처리도 하지 않는다.
3. 승인된 `probe`는 1건을 조회하고 0건 여부 또는 필드 이름·형식만 확인한다. 원시 값·성명은 기록하지 않고 DB에 저장하거나 알림을 보내지 않는다. 명령: `node --experimental-strip-types scripts/registry-iros-authorized.ts probe`.
4. 실제 사건 포함 응답에서 확인한 규칙을 `verifiedCaseContract`에 명시한다(`verifiedResponseReference`, `successResult`, 필요한 경우 `successMessage`; `fields`의 `office`, `receiptDate`, `receiptNo`, `purpose`, `status`; 확인된 원본 상태→내부 상태 `statuses`). 모의 응답의 성공 코드나 추정 필드를 운영 계약으로 재사용하지 않는다. 최초 구현은 단일 페이지·사건 100건 이내이고 더 많은 페이지는 완전한 조회로 채택하지 않는다.
5. 운영 승인에 정기 조회가 포함된 경우에만, 테스트 DB의 해당 사용자 관심 물건에 관리자가 같은 `scope-...` 조건을 연결하고 비공개 계획의 `conditionKey`도 일치시킨다. 기본 조건 등록은 예약 대상이 아니다. 처음 정상 확인은 기준선, 다음 확인부터 해당 스코프 구독자에게만 알림을 만든다. 차단·만료·해석 실패가 발생하면 운영자가 원인을 해결한 뒤 스코프 중지를 해제해야 하며 같은 날 회차는 지우지 않는다.

실행기 시험은 `node --test test/registry-scheduled-runner.integration.mjs`로 실행한다. 가짜 시간·가짜 CLI를 사용해 사전점검 기본값, 평일 KST 창, 휴일, 제한된 영속 상태, 실패·동시 실행 중복 방지를 검증한다. Docker 이미지나 실제 스케줄러의 운영 상태를 검증하는 시험은 아니다.

배포 환경 참고: [Playwright Chrome 설치](https://playwright.dev/docs/browsers) · [Dockerfile별 빌드 컨텍스트 제외](https://docs.docker.com/build/concepts/context#filename-and-location).

## 관심 목록 일괄 실행 (검증용)
- 선택적 `version: 2` 비공개 설정을 쓰면 기존 `tick`이 일괄 처리한다. 기존 v1 단건·진단은 그대로다. v2에는 검증된 공통 `verifiedCaseContract`, 승인받은 회차 상한 `maxLookups`, 조회 간 최소 대기 시간 `minimumIntervalMs`(1,000~60,000), 그리고 `targets`(최대 1,000건)가 필요하다. 각 대상은 `propertyUid`, `ownerName`, `conditionKey`, 해당 조합의 `authorization`을 갖는다. 전체 운영기관 한도와 대상별 허용 범위가 함께 확인되어야 한다. v1과 v2를 같은 환경에서 동시에 예약하지 않는다.
- 0016 마이그레이션 적용 후에는 승인된 조합과 현재 관심 목록을 교차한다. 알림이 만료됐거나, 구독이 없거나, 일시 중단됐거나, 이전에 오늘 조회한 조합은 제외한다. 기본 조건이나 주소만 있는 등록은 자동 조회하지 않는다. 같은 물건·같은 조건은 한 번만 조회하고, 구독자가 여럿이면 기존 알림 경로로 각자에게 전달한다.
- 평일 18:30 창에서 가장 오래 확인을 시도하지 않은 대상부터 순서대로 처리한다. 일일 회차는 DB에서 한 번만 시작한다. 예산 안에서 가능한 만큼 진행하며 `remaining`에 미처리 건수를 남긴다. 실패는 조회 성공으로 바뀌지 않고, 세션 만료·차단·속도 제한·공급처 오류가 나면 다음 물건으로 계속 요청하지 않는다. 100건의 실제 처리시간과 호출 한도는 운영 검증 전 미확정이다.
- 실행 제한은 기본 300초, 일괄 실행은 설정상 120~840초다. 실제 가동 전에 격리 DB와 가짜 공급자로 확인한다. 외부 요청 활성화나 일정 변경은 이 변경에 포함하지 않는다.
