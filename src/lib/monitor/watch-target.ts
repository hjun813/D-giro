import { normalizePropertyUid } from './scheduler.ts';

// Match monitor_property_uid in PostgreSQL. Do not strip letters from arbitrary addresses.
export function watchTargetId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!/^(?:iros:)?(?:\d{14}|\d{4}[- ]\d{4}[- ]\d{6})$/.test(value)) return null;
  return 'iros:' + normalizePropertyUid(value);
}

export function newWatchTargets<T extends { targetId: string }>(
  entries: T[], existing: { targetId: string }[],
): T[] | null {
  if (!entries.length || entries.length > 500) return null;
  const seen = new Set(existing.map(item => watchTargetId(item.targetId)));
  const result: T[] = [];
  for (const entry of entries) {
    const targetId = watchTargetId(entry?.targetId);
    if (!targetId) return null;
    if (seen.has(targetId)) continue;
    seen.add(targetId);
    result.push({ ...entry, targetId });
  }
  return result;
}

type BulkWatchInput = { targetId: string; memo: string };
type BulkWatchResult = { ok: true; entries: BulkWatchInput[] } | { ok: false; message: string };

/** Validate the entire paste before saving anything. Preserve source line numbers and memo punctuation. */
export function parseWatchlistBulkText(text: string): BulkWatchResult {
  const lines = text.split(/\r?\n/).map((value, index) => ({ value: value.trim(), line: index + 1 }))
    .filter(({ value }) => Boolean(value));
  if (!lines.length || lines.length > 500) return { ok: false, message: '1건 이상 500건 이하로 입력해 주세요.' };
  const entries: BulkWatchInput[] = [];
  for (const { value, line } of lines) {
    const separator = value.search(/[,\t]/);
    const targetId = watchTargetId(separator < 0 ? value : value.slice(0, separator));
    if (!targetId) return { ok: false, message: `${line}번째 줄의 부동산 고유번호 14자리를 확인해 주세요.` };
    const memo = separator < 0 ? '' : value.slice(separator + 1).trim();
    if (memo.length > 120) return { ok: false, message: `${line}번째 줄의 메모를 120자 이내로 입력해 주세요.` };
    entries.push({ targetId, memo });
  }
  return { ok: true, entries: newWatchTargets(entries, [])! };
}
