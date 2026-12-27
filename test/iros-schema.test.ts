import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectIrosSchema } from '../src/lib/monitor/providers/iros-schema.ts';
import { parseIrosPage } from '../src/lib/monitor/providers/iros-response.ts';
import { readIrosFixtures } from './fixtures/iros/support.ts';

const { empty, pages } = await readIrosFixtures();

test('수동 구조 확인은 정상 0건, 잘못된 FAIL, 불완전 응답을 구분한다', () => {
  assert.deepEqual(inspectIrosSchema(empty), { result: 'ok_empty' });
  assert.deepEqual(inspectIrosSchema({ ...empty, msg_cd: 'unrecognized' }), { result: 'server_error' });
  assert.deepEqual(inspectIrosSchema({ ...empty, result: 'OK' }), { result: 'schema_changed' });
  assert.deepEqual(inspectIrosSchema({ ...pages[0], applCsprCsList: [] }), { result: 'partial_response' });
  assert.deepEqual(inspectIrosSchema(pages[1]), { result: 'partial_response' });
  for (const row of [null, [], {}, 'sample']) {
    assert.deepEqual(inspectIrosSchema({ ...pages[0], applCsprCsList: [row] }), { result: 'schema_changed' });
  }
});

test('첫 페이지 구조 진단이 실제 성공 계약이나 전체 수집으로 승격되지 않는다', () => {
  const report = inspectIrosSchema(pages[0]);
  assert.equal(report.result, 'unverified_rows');
  assert.equal(report.morePages, true);
  assert.equal(report.marker, 'other');
  assert.deepEqual(report.fields, [{ name: 'syntheticCase', types: ['object'], optional: false }]);
  assert.deepEqual(parseIrosPage(pages[0], 1), { kind: 'failure', reason: 'schema_changed' });
});

test('행 값·민감한 키·중첩 내용·오류 원문을 제외하고 자료형과 누락 여부만 보고한다', () => {
  const report = inspectIrosSchema({
    result: 'SENSITIVE_MARKER', msg_cd: 'SENSITIVE_CODE',
    paginationInfo: { ...empty.paginationInfo, totalRecordCount: 2 },
    applCsprCsList: [
      { alpha: '20261201', beta: '보정중', gamma: '987654321', delta: { sample: 'SENSITIVE' },
        ownerName: '가상성명', authToken: 'SENSITIVE', '이름': 'SENSITIVE', key123456: 'SENSITIVE' },
      { alpha: '2026-12-01', beta: null, delta: ['SENSITIVE'] },
    ],
  });
  assert.deepEqual(report.fields, [
    { name: 'alpha', types: ['compact-date-like', 'date-like'], optional: false },
    { name: 'beta', types: ['null', 'status-like'], optional: false },
    { name: 'gamma', types: ['digits'], optional: true },
    { name: 'delta', types: ['array', 'object'], optional: false },
  ]);
  assert.equal(report.omitted, true);
  assert.doesNotMatch(JSON.stringify(report), /2026|987654321|SENSITIVE|가상성명|이름|보정중|ownerName|authToken|key123456/);
});
