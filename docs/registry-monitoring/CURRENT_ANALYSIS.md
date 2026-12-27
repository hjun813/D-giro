# 기존 등기로 프로젝트 분석

| 기능 | 현재 구조 | 수집기 연동 지점 |
| --- | --- | --- |
| 웹 서비스 | Next.js App Router, TypeScript, React, Supabase JS | 별도 Node.js 명령 및 기존 Supabase DB |
| 인증 | Supabase Auth와 서버 세션 쿠키. 수동 조회 등록은 `app_metadata.monitor_admin`을 서버에서 검증 | 워커 전용 서버 자격증명과 서비스 역할 RPC |
| 부동산 식별 | `properties.registry_unique_no`, `iros:<고유번호>`, 내부 `target_id` | `monitor_watch_subscriptions`의 정규화된 고유번호 |
| PDF 흐름 | `registry-parser.ts` 및 문서 API가 고유번호·발급일·권리 요약을 추출하고 `registry_documents.owner_masked`에 마스킹 값을 저장 | PDF가 없어도 관심 등록된 유효 고유번호를 수집 대상으로 삼는다. 소유자명 확인과 PDF의 권리관계 확인은 별도 업무다. |
| 관심 등록 | `watchlists(user_id, target_id)`, 등록 삭제가 해제. 앱에 채널 선택 필드가 있다. | 실시간 구독 뷰와 불투명 조건 매핑, 알림 직전 회원 재검증 |
| 수동 모니터링 | `/admin/monitor` → `/api/monitor/ingest` → 기존 비교 및 `commit_manual_registry_check` RPC | 수동 기준선과 UI를 유지한다. 새 수집기는 로컬 Mock 전용 기준선과 작업 이력을 갖는다. |
| 기존 모의 기능 | `RegistryMonitorProvider`, `MockMonitorProvider`, 메모리 배치와 평일 KST 스케줄 유틸리티 | 공급자·Mock·슬롯 정책 재사용. 공급자 응답 완전성, DB 버전, 임대 및 오류 유형을 보강한다. |
| 알림 | `change_events` 및 사용자별 앱 `notifications`, 소유자만 조회하며 읽음 표시 지원 | 같은 이벤트·알림 테이블에 Mock 표시와 버전 세부사항을 추가한다. RLS가 일반 회원에게 Mock을 숨긴다. |

기존 상태는 고유번호 단위 JSON 스냅샷이며, 접수일과 접수번호를 사용한다. 수동 운영과 별도로 외부 수집의 조회 범위·등기소·관측 시각·버전·작업 실패 원인을 보존할 저장소가 필요했다. 문서 공유만으로 모니터링을 시작하지 않는다. 소유자 실명을 다시 확보하거나 기존 마스킹 데이터를 조회 조건으로 복원하는 흐름은 운영 명세와 처리 근거 확인이 필요하다.
