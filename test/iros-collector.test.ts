import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collect } from '../src/lib/monitor/collection-result.ts';
import { createMonitorProvider, IrosRegistryCollector } from '../src/lib/monitor/providers/index.ts';
import { fixtureTransport, json, readIrosFixtures, syntheticCaseContract } from './fixtures/iros/support.ts';

const request = { propertyUid: '9000-0000-000001', ownerName: '가상 소유자' };
const { empty, pages } = await readIrosFixtures();

test('표시용 마스킹 이름이나 미확인 값은 세션 확인과 사건 조회 전에 차단한다', async () => {
  const { transport, requestedPages } = fixtureTransport([json(empty)]);
  let inspections = 0;
  transport.inspectSession = async () => { inspections++; return 'authenticated'; };
  for (const ownerName of ['가*명', '가＊＊', '소유자 미확인', '미확인', ' ']) {
    const result = await new IrosRegistryCollector(transport).checkApplications({ ...request, ownerName });
    assert.equal(result.errorCode, 'parse_error');
    assert.equal(result.complete, false);
  }
  assert.equal(inspections, 0);
  assert.deepEqual(requestedPages, []);
});

test('사용자가 확인한 FAIL 메시지 코드와 페이지 조건을 완전한 정상 빈 결과로 변환한다', async () => {
  const { transport, requestedPages } = fixtureTransport([json(empty)]);
  const collector = new IrosRegistryCollector(transport);
  const output = await collector.checkApplications(request);
  assert.equal(output.provider, 'iros');
  assert.equal(output.status, 'ok');
  assert.equal(output.complete, true);
  assert.deepEqual(output.applications, []);
  assert.equal(output.errorCode, undefined);
  assert.doesNotMatch(JSON.stringify(output), /가상 소유자|msg_cd/);
  assert.deepEqual(requestedPages, [1]);
});

test('다른 FAIL 코드, 코드 없는 FAIL, 검증되지 않은 성공 빈 배열은 정상 빈 결과로 통과하지 않는다', async () => {
  const samples = [
    [{ ...empty, msg_cd: 'unknown-code' }, 'server_error'],
    [{ ...empty, msg_cd: undefined }, 'server_error'],
    [{ ...empty, result: 'FIXTURE_ONLY_SUCCESS', msg_cd: undefined }, 'schema_changed'],
    [{ ...empty, result: 'FIXTURE_ONLY_SUCCESS' }, 'schema_changed'],
    [{ ...empty, applCsprCsList: undefined }, 'schema_changed'],
    [{ ...empty, applCsprCsList: [{}] }, 'partial_response'],
  ] as const;
  for (const [body, reason] of samples) {
    const { transport } = fixtureTransport([json(body)]);
    const output = await new IrosRegistryCollector(transport, syntheticCaseContract).checkApplications(request);
    assert.equal(output.errorCode, reason);
    assert.equal(output.complete, false);
    assert.deepEqual(output.applications, []);
  }
});

test('정상 빈 코드가 있어도 페이지 번호·크기·총 건수·총 페이지가 일치해야 한다', async () => {
  const variants = [
    undefined,
    { ...empty.paginationInfo, currentPageNo: 2 },
    { ...empty.paginationInfo, recordCountPerPage: 0 },
    { ...empty.paginationInfo, totalRecordCount: 1 },
    { ...empty.paginationInfo, totalRecordCount: '0' },
    { ...empty.paginationInfo, totalPageCount: 2 },
  ];
  for (const paginationInfo of variants) {
    const { transport } = fixtureTransport([json({ ...empty, paginationInfo })]);
    assert.deepEqual(await collect(new IrosRegistryCollector(transport), request, 200), { result: 'partial_response' });
  }
});

test('로그인 필요·만료·확인 불가·접근 제한 상태에서는 조회를 시작하지 않는다', async () => {
  for (const reason of ['auth_required', 'session_expired', 'schema_changed', 'access_denied', 'rate_limited'] as const) {
    const { transport, requestedPages } = fixtureTransport([json(empty)], reason);
    assert.deepEqual(await collect(new IrosRegistryCollector(transport), request, 200), { result: reason });
    assert.deepEqual(requestedPages, []);
  }
  const { transport, requestedPages } = fixtureTransport([json(empty)]);
  assert.deepEqual(await collect(new IrosRegistryCollector(transport), { propertyUid: request.propertyUid }, 200),
    { result: 'parse_error' });
  assert.deepEqual(requestedPages, []);
});

test('사건 원본 매핑이 없어도 확인된 빈 응답을 처리하며 미확인 사건 페이지에서는 즉시 멈춘다', async () => {
  const { transport, requestedPages } = fixtureTransport(pages.map(json));
  const collector = new IrosRegistryCollector(transport);
  assert.deepEqual(await collect(collector, request, 200), { result: 'schema_changed' });
  assert.deepEqual(requestedPages, [1]);
  assert.throws(() => createMonitorProvider('iros'), /아직 계약·연동되지 않았습니다/);
});

test('합성 성공 계약으로 검증한 두 페이지를 순서대로 수집해 전체 사건을 반환한다', async () => {
  const { transport, requestedPages } = fixtureTransport(pages.map(json));
  const collector = new IrosRegistryCollector(transport, syntheticCaseContract);
  const result = await collect(collector, request, 200);
  assert.equal(result.result, 'ok');
  if (result.result !== 'ok') return;
  assert.deepEqual(result.cases.map(item => item.receipt_no), ['1', '2']);
  assert.deepEqual(requestedPages, [1, 2]);
});

test('후속 페이지 누락·반복·변동된 합계·행 누락·정상 빈 코드·정규화 중복을 불완전으로 처리한다', async () => {
  const [first, last] = pages;
  const variants = [
    undefined,
    json(null),
    json(first),
    json(empty),
    json({ ...last, paginationInfo: { ...last.paginationInfo, totalRecordCount: 3, totalPageCount: 3 } }),
    json({ ...last, applCsprCsList: [] }),
    json({ ...last, applCsprCsList: [{
      syntheticCase: { ...first.applCsprCsList[0].syntheticCase, receiptNo: '００１' },
    }] }),
  ];
  for (const variant of variants) {
    const { transport, requestedPages } = fixtureTransport(variant ? [json(first), variant] : [json(first)]);
    const output = await new IrosRegistryCollector(transport, syntheticCaseContract).checkApplications(request);
    assert.equal(output.errorCode, 'partial_response');
    assert.equal(output.complete, false);
    assert.deepEqual(output.applications, []);
    assert.deepEqual(requestedPages, [1, 2]);
  }
});

test('조회 중 세션 만료를 전파하며 매핑 실패·네트워크 예외와 원문을 분리한다', async () => {
  const [first, last] = pages;
  const duringLookup = fixtureTransport([json(first), { kind: 'failure', reason: 'session_expired' }]);
  assert.deepEqual(await collect(new IrosRegistryCollector(duringLookup.transport, syntheticCaseContract), request, 200),
    { result: 'session_expired' });
  const malformed = fixtureTransport([json(first), json({ ...last, applCsprCsList: [{}] })]);
  assert.deepEqual(await collect(new IrosRegistryCollector(malformed.transport, syntheticCaseContract), request, 200),
    { result: 'parse_error' });
  const exception = new IrosRegistryCollector({
    inspectSession: async () => 'authenticated',
    queryPage: async () => { throw new Error('test secret'); },
  });
  const rejected = await exception.checkApplications(request);
  assert.equal(rejected.errorCode, 'network_error');
  assert.equal(rejected.complete, false);
  assert.doesNotMatch(JSON.stringify(rejected), /test secret/);
});

test('수집 타임아웃에서 조회 중단 신호를 전달한다', async () => {
  let received = false;
  const collector = new IrosRegistryCollector({
    inspectSession: async () => 'authenticated',
    queryPage: ({ signal }) => new Promise(resolve => {
      signal.addEventListener('abort', () => {
        received = true;
        resolve({ kind: 'failure', reason: 'timeout' });
      }, { once: true });
    }),
  });
  assert.deepEqual(await collect(collector, request, 15), { result: 'timeout' });
  assert.equal(received, true);
});
