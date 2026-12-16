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
