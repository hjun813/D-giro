# PostgreSQL 데이터 변경

| 대상 | 변경 |
| --- | --- |
| `properties`, `watchlists` | 기존 정규화 뷰와 가입·해제 동작 재사용 |
| `registry_watch_conditions` | 관심 등록에 공동명의 등 별도 조회 조건을 할당할 때 쓰는 불투명 `scope-…` 참조. 기본값은 `default`. 회원명·토큰을 참조값에 넣지 않는다. |
| `registry_collection_targets` | 고유번호와 조건당 한 행. 예정·시도·성공 시각, 연속 실패, 임대 토큰·만료, 소유자 정보 갱신 플래그 |
| `registry_collection_runs` | 회차, 임대, 시작·종료·관측 시각, 정형 결과, 행 수 및 생성 이벤트 수 |
| `registry_collected_cases` | 조회 대상, 접수 등기소, 접수일자, 접수번호 복합 유일키. 최신 목적·상태, 우선순위, 첫·마지막 관측, 미관측 시작 시각, 사건 버전 |
| `change_events` | 기존 고유 제약을 재사용하고 수집 전용 이벤트 유형과 이전·현재 값, 사건 버전, 우선순위 등 JSON 메타데이터 추가 |
| `registry_notification_deliveries` | 이벤트·회원별 유일키. 발송대기, 성공, 해제, 재시도 시각·횟수, 최종 실패 |
| `notifications` | `registry_mock` 표시와 일반 회원 조회·수정 제한 RLS. 기존 수동 알림은 기본값 `false`. |
| `registry_collection_control` | 공급자 인증·한도·접근 거부 중단 및 일시 장애 쿨다운 |

마이그레이션 `0007_registry_collection.sql`을 0001~0006 이후 실행한다. 새 내부 테이블과 RPC는 일반 회원 권한에서 차단된다. 수동 조회 스냅샷을 자동 조회의 기준선으로 승계하려면 나중에 양쪽 조회 범위와 식별키가 같은지 검증해야 한다. 만료된 데이터의 보관·파기는 실제 데이터 운영 전 결정한다.
