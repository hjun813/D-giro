import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newWatchTargets, parseWatchlistBulkText } from '../src/lib/monitor/watch-target.ts';

test('법인의 관심 물건 100건을 정규화하고 같은 고유번호는 처음 등록만 남긴다', () => {
  const rows = Array.from({ length: 100 }, (_, i) =>
    `9000-0000-${String(i + 1).padStart(6, '0')}, 거래처 ${i + 1}, 동·호수 확인`);
  const parsed = parseWatchlistBulkText([...rows, 'iros:90000000000001\t덮어쓰지 않음'].join('\r\n'));
  assert.ok(parsed.ok);
  assert.equal(parsed.entries.length, 100);
  assert.deepEqual(parsed.entries[0], { targetId: 'iros:9000-0000-000001', memo: '거래처 1, 동·호수 확인' });
  assert.equal(newWatchTargets(parsed.entries, [{ targetId: '90000000000001' }])?.length, 99);
  assert.equal(newWatchTargets(parsed.entries, parsed.entries)?.length, 0);
});

test('개인 관심 등록 일괄 입력에서 잘못된 줄과 너무 긴 메모를 저장 전에 알려준다', () => {
  assert.deepEqual(parseWatchlistBulkText('9000-0000-000001\n\n서울 123번지'), {
    ok: false, message: '3번째 줄의 부동산 고유번호 14자리를 확인해 주세요.',
  });
  assert.deepEqual(parseWatchlistBulkText(''), { ok: false, message: '1건 이상 500건 이하로 입력해 주세요.' });
  assert.deepEqual(parseWatchlistBulkText('9000-0000-000001\t' + 'x'.repeat(121)), {
    ok: false, message: '1번째 줄의 메모를 120자 이내로 입력해 주세요.',
  });
});
