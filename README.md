# 등기로 (Deunggiro)

부동산 등기부등본을 **공유·열람**하여 중복 발급 수수료를 줄이고, 관심 등록한 부동산의 **등기변동 알림**을 받는 웹 서비스입니다.  
**Next.js (App Router) + Supabase (PostgreSQL · Auth · Storage)** 기반으로 구성되어 있습니다.

## 핵심 기능

- **개인:** 주소·건물명·부동산 고유번호로 회원이 공유한 등기 요약을 열람하고, 관심 물건의 새 등기신청과 처리 완료를 앱 알림함에서 확인합니다. 신청 접수는 등기 완료나 권리관계 확정과 다릅니다. 공유본이 없어도 정확한 부동산 고유번호로 내 집을 등록할 수 있고, 첫 정상 조회 전에는 확인 대기로 표시합니다.
- **금융·법인 실무:** 공유할 권한이 있는 PDF를 일괄 등록하고, 고객 정보가 담긴 원문 대신 선택된 요약만 공유합니다. 14자리 고유번호를 한 줄에 하나씩 일괄 등록하고 물건별 메모·변동 상태를 확인할 수 있습니다. 기업 내 팀 좌석이나 고객별 접근권한은 이 버전 범위에 포함되지 않습니다.
- **포인트:** 실제 최신 등기 요약 공유 시 +100P. 가입 포인트 100P는 한 번만 지급합니다. 새 요약 열람은 KST 기준 하루 10건 무료, 이후 10P이며 이미 열람한 버전에는 재차감하지 않습니다. 첫 관심 물건의 앱 알림은 무료, 추가 물건은 30P로 30일간 알림을 켭니다. 만료되면 목록·메모는 남고, 회원이 명시적으로 연장해야 다시 포인트가 차감됩니다.
- **운영 경계:** 제목과 종류를 구분한 앱 알림 및 관리자 수동 확인 기능과 함께, 격리 시험용 하루 1회 수집기가 들어 있습니다. 실제 인터넷등기소 자동 조회, 문자/카카오 발송은 아직 켜지 않았습니다.

## 로컬 실행

```powershell
Copy-Item .env.example .env.local
# .env.local에 Supabase 키를 입력합니다. (미설정 시 내장 데모 데이터로 체험 가능)
npm install
npm run dev
```

`http://localhost:4173`에서 열립니다.

## 환경변수 설정 (`.env.local` 및 Vercel)

| 변수명 | 용도 | 필수 여부 |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase 프로젝트 URL | 회원·영구 저장 사용 시 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase Anon Public Key | 회원·영구 저장 사용 시 |
| `SUPABASE_SERVICE_ROLE_KEY` | 문서 저장·포인트 적립·관리자 모니터링에 사용하는 서버 전용 키 | 등기 요약 공유·관리자 확인 사용 시 |

## Supabase 초기 설정

1. [Supabase](https://supabase.com)에서 프로젝트를 생성합니다.
2. **SQL Editor**에서 아래 마이그레이션 파일을 순서대로 실행합니다:
   - [0001_initial_schema.sql](supabase/migrations/0001_initial_schema.sql)
   - [0002_properties_insert_policy.sql](supabase/migrations/0002_properties_insert_policy.sql)
   - [0003_points_and_pdf_viewer.sql](supabase/migrations/0003_points_and_pdf_viewer.sql)
   - [0004_monitor_states.sql](supabase/migrations/0004_monitor_states.sql)
   - [0005_manual_registry_monitor.sql](supabase/migrations/0005_manual_registry_monitor.sql)
   - [0006_documents_delete_policy.sql](supabase/migrations/0006_documents_delete_policy.sql)
   - [0007_registry_collection.sql](supabase/migrations/0007_registry_collection.sql)
   - [0009_document_sharing_safety.sql](supabase/migrations/0009_document_sharing_safety.sql)
   - [0010_watchlist_registration_points.sql](supabase/migrations/0010_watchlist_registration_points.sql)
   - [0011_member_registry_inbox.sql](supabase/migrations/0011_member_registry_inbox.sql)
   - [0012_registry_wallet_and_alert_coverage.sql](supabase/migrations/0012_registry_wallet_and_alert_coverage.sql)
   - [0013_atomic_registry_summary_publication.sql](supabase/migrations/0013_atomic_registry_summary_publication.sql)
   - [0014_registry_catalog_and_alert_purpose.sql](supabase/migrations/0014_registry_catalog_and_alert_purpose.sql)
   - [0017_registry_legacy_publication.sql](supabase/migrations/0017_registry_legacy_publication.sql)

   Service-only release: versions 0015 and 0016 belong to the independent collector branch. Keep the existing migration history; when integrating those versions later, explicitly include the earlier missing migrations (Supabase CLI --include-all after reviewing the migration list), rather than renumbering applied migrations.

   Before promoting this service release on Vercel, verify the target Supabase database, take a recoverable backup, and run the outstanding service migrations in order during a coordinated release window. The old frontend uses direct writes that the new policies intentionally revoke, and the new frontend requires the new RPCs. Existing private originals remain owner-only, unconsented legacy summaries stay private, and existing watchlist rows are grandfathered without another charge. Do not enable the live collector as part of the web release.

3. **Authentication > Providers**에서 Email 인증을 활성화하고 Redirect URL에 `http://localhost:4173/auth/callback`을 등록합니다.

## 고유번호와 소유자명으로 단건 자동 조회 시험

`npm run registry:transport -- auto-local`을 실행하고 가상 고유번호와 가상 이름을 입력합니다. Chrome이 로컬 화면에서 메뉴부터 최종 조회까지 수행합니다. 응답은 고정된 예시 0건이며 실제 인터넷등기소 요청·회원 DB 저장·알림 발송은 없습니다. [단건 실행 방법 및 실사이트 연결 범위](docs/registry-monitoring/IROS_ONCE.md)

## 인터넷등기소 조회 결과 등록

1. Supabase SQL Editor에서 지정 계정에 `monitor_admin` 권한을 부여합니다. 아래 UUID를 Authentication의 해당 사용자 ID로 바꿉니다.

   ```sql
   update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"monitor_admin": true}'::jsonb
   where id = '00000000-0000-0000-0000-000000000000'::uuid;
   ```

2. 관리자 계정으로 로그인한 뒤 **내 관리 물건 → 조회 결과 등록**을 엽니다. 경로는 `/admin/monitor`입니다.
3. 관심 등록 목록에서 고유번호를 선택하고 인터넷등기소에서 해당 부동산의 신청사건을 확인합니다. 실제 조회 시각과 결과를 입력하고 번호 일치를 확인한 뒤 등록합니다. 접수일·접수번호·신청 목적·처리상태가 있는 표를 붙여넣을 수 있습니다.
4. 첫 성공 결과는 비교 기준으로 저장합니다. 이후 확인된 신규 접수와 완료는 활성 구독자의 앱 알림함에 기록됩니다. 인터넷등기소 조회는 관리자가 직접 실행합니다.

## 운영 반영 전

1. 운영 DB와 별도의 Supabase 프로젝트에 마이그레이션을 순서대로 적용한 뒤 테스트 계정으로 교차 확인합니다.
2. 공유 자료는 기존 원문을 공개하지 않습니다. 기존 동의 기록이 없는 문서는 업로더만 접근하며, 공유 요약을 올리기 전 권한과 개인정보를 확인해야 합니다. 기존 발급된 서명 링크가 남아 있는지, 과거 원장에 조작·중복 적립 기록이 있는지는 운영자가 점검합니다.
3. 기존 관심 물건은 소급 차감하거나 삭제하지 않습니다. 새 유료 관심 물건은 30일 뒤 알림만 만료합니다.
4. 실제 하루 1회 자동 조회는 운영기관의 허용 범위, 조회 조건별 권한, 실제 사건 응답 파싱, 접근 거부·세션 만료 처리, 별도 예약 실행 환경을 검증한 후 연결합니다. 문서 기반 가상 응답을 실제 응답으로 취급하지 않습니다.

## 검증 명령

```powershell
npm test
npm run build
# 별도 로컬 Next 서버와 브라우저로 UI 스모크 테스트 (API 응답은 모의)
REGISTRY_BROWSER_TEST_URL=http://127.0.0.1:4173 node test/registry-mvp-browser.integration.mjs
```

마이그레이션을 적용한 테스트 DB에서 [수동 모니터링 SQL 검수](test/manual-monitor.sql)를 실행하면 구독자 전달, 중복 방지, 저장 실패 시 복구 및 접근 권한을 확인할 수 있습니다.

독립 Mock 수집 워커의 실행 절차, 테스트 증거와 실제 연동 조건은 [수집기 작업 현황](docs/registry-monitoring/PROGRESS.md)을 참고하세요.
