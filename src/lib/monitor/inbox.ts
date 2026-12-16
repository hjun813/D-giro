export type RegistryInboxEventType = 'NEW_CASE' | 'STATUS_CHANGED' | 'PURPOSE_CHANGED';
const purposes = {
  mortgage_registration: '근저당권 설정',
  mortgage_cancellation: '근저당권 말소',
  ownership_transfer: '소유권 이전',
  provisional_seizure: '가압류',
} as const;

const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export type InboxCursor = { createdAt: string; id: string };

export function parseInboxCursor(value: string): InboxCursor | null {
  const [createdAt, id, extra] = value.split('~');
  if (extra !== undefined || !timestampPattern.test(createdAt) ||
      !Number.isFinite(Date.parse(createdAt)) || !uuidPattern.test(id ?? '')) return null;
  // Preserve the source timestamp's microseconds for the database comparison.
  return { createdAt, id };
}

export function encodeInboxCursor({ createdAt, id }: InboxCursor): string {
  return `${createdAt}~${id}`;
}

export function describeRegistryAlert(
  kind: 'received' | 'completed',
  eventType?: RegistryInboxEventType,
  purposeCode?: unknown,
) {
  const prefix = typeof purposeCode === 'string' && Object.hasOwn(purposes, purposeCode)
    ? `${purposes[purposeCode as keyof typeof purposes]} · `
    : '';
  if (eventType === 'PURPOSE_CHANGED') {
    return { label: '신청 목적 변경', message: `${prefix}등기신청 사건의 목적이 바뀌었어요.` };
  }
  if (kind === 'completed') {
    return { label: '등기 처리 완료', message: `${prefix}등기 처리가 완료됐어요. 최신 권리관계는 공식 등기부로 확인해 주세요.` };
  }
  if (eventType === 'STATUS_CHANGED') {
    return { label: '처리 상태 변경', message: `${prefix}등기신청 사건의 처리 상태가 바뀌었어요.` };
  }
  return { label: '신청 접수', message: `${prefix}새 등기신청 사건이 확인됐어요. 접수만으로 등기가 완료된 것은 아니에요.` };
}

/** Only exact known purposes may be projected from imported manual source text. */
export function registryAlertPurposeCode(value: unknown): keyof typeof purposes | null {
  if (typeof value !== 'string' || value.length > 100) return null;
  const normalized = value.normalize('NFKC').replace(/\s+/g, '');
  for (const [key, label] of Object.entries(purposes)) {
    if (normalized === label.replace(/\s+/g, '')) return key as keyof typeof purposes;
  }
  return null;
}
