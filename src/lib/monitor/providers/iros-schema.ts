import { normalizeApplicationStatus } from '../iros-parser.ts';
import { parseIrosPage } from './iros-response.ts';

// Diagnostic output is intentionally separate from Collector results. Never copy row values.
function shape(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value !== 'string') return typeof value;
  const text = value.trim();
  if (!text) return 'blank';
  if (/^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(text)) return 'date-like';
  if (/^(19|20)\d{2}(0[1-9]|1[012])(0[1-9]|[12]\d|3[01])$/.test(text)) return 'compact-date-like';
  if (/^\d+$/.test(text)) return 'digits';
  if (normalizeApplicationStatus(text) !== 'unknown') return 'status-like';
  return 'string';
}

const identifier = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const excluded = /\d{4}|password|passwd|cookie|session|token|secret|authorization|email|phone|address|owner|jumin|resident/i;

export function inspectIrosSchema(body: unknown) {
  // Admit an unverified non-FAIL envelope for structural inspection only. Keep all
  // pagination, known error and empty-result checks shared with the normal parser.
  let marker = 'other';
  let hasMessageCode = false;
  const page = parseIrosPage(body, 1, ({ result, messageCode }) => {
    if (['SUCCESS', 'OK', 'SUCC', 'S'].includes(result)) marker = result;
    hasMessageCode = Boolean(messageCode);
    return Boolean(result.trim());
  });
  if (page.kind === 'failure') return { result: page.reason };
  if (page.kind === 'empty') return { result: 'ok_empty' };

  const fields = new Map<string, { types: Set<string>; seen: number }>();
  let omitted = false;
  for (const row of page.rows) {
    if (row === null || typeof row !== 'object' || Array.isArray(row) || !Object.keys(row).length) {
      return { result: 'schema_changed' };
    }
    for (const [name, value] of Object.entries(row)) {
      if (!identifier.test(name) || excluded.test(name) || (fields.size >= 128 && !fields.has(name))) {
        omitted = true;
        continue;
      }
      const field = fields.get(name) ?? { types: new Set<string>(), seen: 0 };
      field.types.add(shape(value));
      field.seen++;
      fields.set(name, field);
    }
  }
  return {
    result: 'unverified_rows',
    marker, hasMessageCode, omitted,
    pagination: page.pagination,
    morePages: page.pagination.pages > 1,
    fields: Array.from(fields, ([name, field]) => ({
      name, types: [...field.types].sort(), optional: field.seen !== page.rows.length,
    })),
  };
}
