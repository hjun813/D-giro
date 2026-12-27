export interface RegistryProperty {
  id: string;
  registryUniqueNo: string;
  address: string;
  buildingName: string;
  unitName: string;
  propertyType: '집합건물' | '건물' | '토지';
  areaText: string;
  structure: string;
}

export interface RegistryDocumentItem {
  id: string;
  propertyId: string;
  issuedAt: string;
  createdAt: string;
  ownerMasked: string;
  ownershipCause: string;
  mortgageAmount: number | null;
  creditor: string;
  rankLabel: string;
  riskFlags: string[];
  pdfUrl: string | null;
  originalFilename: string;
  source: 'supabase' | 'local';
  uploadedByMe?: boolean;
}

export interface WatchItem {
  targetId: string;
  memo: string;
  notifyChannel: 'in_app' | 'kakao' | 'sms';
  alertPlan?: 'legacy' | 'free' | 'paid';
  alertPaidUntil?: string | null;
  createdAt: string;
  status: 'normal' | 'received' | 'completed' | 'failed';
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  needsUpdate: boolean;
}

export interface AlertItem {
  id: string;
  propertyId: string;
  title: string;
  kind: 'received' | 'completed';
  message: string;
  label?: string;
  observedAt?: string | null;
  createdAt: string;
  read: boolean;
}

export interface PointLedgerItem {
  id: string;
  delta: number;
  reason: 'welcome' | 'upload_reward' | 'document_view' | 'monitor_subscribe' | 'adjustment';
  refId?: string;
  note: string;
  createdAt: string;
}

/** 실제 대법원 등기사항전부증명서 양식 기반 테스트용 PDF 10종 */
export const REAL_SAMPLE_FILES = [
  { url: '/samples/real-01.pdf', name: '01_강남_테헤란오피스텔_1201호.pdf', uniqueNo: '1146-2024-001001' },
  { url: '/samples/real-02.pdf', name: '02_서초_반포리버아파트_1503호.pdf', uniqueNo: '1150-2024-001002' },
  { url: '/samples/real-03.pdf', name: '03_영등포_여의도금융오피스_1402호.pdf', uniqueNo: '1156-2023-001003' },
  { url: '/samples/real-04.pdf', name: '04_송파_잠실시그니처_2104호_무융자.pdf', uniqueNo: '1171-2024-001004' },
  { url: '/samples/real-05.pdf', name: '05_강남_삼성업무빌딩_다중근저당.pdf', uniqueNo: '1168-2022-001005' },
  { url: '/samples/real-06.pdf', name: '06_성동_성수리모델링빌딩_신탁.pdf', uniqueNo: '1120-2023-001006' },
  { url: '/samples/real-07.pdf', name: '07_마포_공덕파크뷰_1102호_가압류.pdf', uniqueNo: '1144-2024-001007' },
  { url: '/samples/real-08.pdf', name: '08_용산_용산센트럴파크_1602호.pdf', uniqueNo: '1117-2024-001008' },
  { url: '/samples/real-09.pdf', name: '09_양천_목동916_토지.pdf', uniqueNo: '1147-2023-001009' },
  { url: '/samples/real-10.pdf', name: '10_강서_마곡테크타워_1004호_임차권등기.pdf', uniqueNo: '1150-2024-001010' },
] as const;

export const REAL_SAMPLE_PROPERTY_IDS: string[] = REAL_SAMPLE_FILES.map((f) => `iros:${f.uniqueNo}`);

export function isTestSamplePropertyId(propertyId: string): boolean {
  return REAL_SAMPLE_PROPERTY_IDS.includes(propertyId);
}

export function formatKoreanMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '근저당 없음';
  const eok = Math.floor(value / 100000000);
  const man = Math.floor((value % 100000000) / 10000);
  const parts: string[] = [];
  if (eok > 0) parts.push(`${eok.toLocaleString('ko-KR')}억`);
  if (man > 0) parts.push(`${man.toLocaleString('ko-KR')}만`);
  return parts.length > 0 ? `${parts.join(' ')}원` : `${value.toLocaleString('ko-KR')}원`;
}

export function formatKstDateTime(value: string | null | undefined): string {
  if (!value) return '확인 이력 없음';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}
