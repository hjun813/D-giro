import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { collect, type CollectionResult } from './collection-result.ts';
import { registryAlertPurposeCode } from './inbox.ts';
import { lookupConditions } from './providers/iros-once.ts';
import { IrosRegistryCollector, type IrosCaseContract, type IrosTransport } from './providers/iros-provider.ts';
import type { IrosOperatorAuthorization } from './providers/iros-session-state.ts';
import type { RegistryRpc } from './collection-worker.ts';
import type { ApplicationStatus } from './types.ts';

export const approvedIrosOrigin = 'https://www.iros.go.kr';

const acceptedStates = new Set<ApplicationStatus>(['received','in_progress','correction','completed','dismissed']);
const fieldNames = ['office','receiptDate','receiptNo','purpose','status'] as const;

type FieldName = typeof fieldNames[number];
export type AuthorizedIrosPlan = {
  authorization: IrosOperatorAuthorization;
  propertyUid: string;
  ownerName: string;
  conditionKey: string;
  caseContract: IrosCaseContract;
};

const object = (x: unknown): Record<string, unknown> | null =>
  x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : null;
const cleanString = (x: unknown, limit: number): x is string =>
  typeof x === 'string' && x.length <= limit && Boolean(x.trim()) && !/[\p{Cc}\p{Cf}]/u.test(x);
const own = (o: Record<string, unknown>, k: string) => Object.hasOwn(o, k) ? o[k] : undefined;

type ProbePlan = Omit<AuthorizedIrosPlan, 'conditionKey' | 'caseContract'>;
function readAuthorization(plan: Record<string,unknown> | null, mode: 'probe'|'daily', now: number): ProbePlan | null {
  const approval = object(plan?.authorization);
  const lookup = lookupConditions(plan);
  if (!plan || plan.version !== 1 || !approval || approval.origin !== approvedIrosOrigin ||
      approval.approvedByOperator !== true ||
      approval[mode === 'probe' ? 'allowsSingleDiagnostic' : 'allowsWeekdayScheduledLookup'] !== true ||
      !cleanString(approval.approvalReference,256) ||
      !cleanString(approval.expiresAt,40) || !(Date.parse(approval.expiresAt)>now) ||
      Date.parse(approval.expiresAt)>now+90*86_400_000 || !lookup) return null;
  return { ...lookup, authorization: { origin:approvedIrosOrigin, expiresAt:approval.expiresAt,
    approvedByOperator:true, approvalReference:approval.approvalReference.trim() } };
}

export function parseApprovedIrosProbe(value: unknown, now=Date.now()): ProbePlan | null {
  return readAuthorization(object(value),'probe',now);
}

export function parseApprovedIrosPlan(value: unknown, now = Date.now()): AuthorizedIrosPlan | null {
  const plan = object(value);
  const auth = readAuthorization(plan,'daily',now);
  const contract = object(plan?.verifiedCaseContract);
  const fields = object(contract?.fields);
  const statuses = object(contract?.statuses);
  if (!plan || !auth || typeof plan.conditionKey !== 'string' || !/^scope-[a-z0-9]{1,48}$/.test(plan.conditionKey) ||
      !contract || !cleanString(contract.verifiedResponseReference,150) ||
      !cleanString(contract.successResult,100) || contract.successResult === 'FAIL' ||
      (contract.successMessage !== undefined && !cleanString(contract.successMessage,100)) || !fields || !statuses) return null;
  const chosen = fieldNames.map(k=>own(fields,k));
  if (chosen.some(v=>typeof v!=='string' || !/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(v)) ||
      new Set(chosen).size!==fieldNames.length) return null;
  const statusMap = new Map<string,ApplicationStatus>();
  for (const [raw,canonical] of Object.entries(statuses)) {
    if (!cleanString(raw,60) || typeof canonical !== 'string' || !acceptedStates.has(canonical as ApplicationStatus)) return null;
    statusMap.set(raw, canonical as ApplicationStatus);
  }
  if (!statusMap.size) return null;
  const fieldMap = fields as Record<FieldName,string>;
  return {
    ...auth,
    conditionKey: plan.conditionKey,
    caseContract: {
      acceptsSuccess: ({ result, messageCode }) =>
        result === contract.successResult && (contract.successMessage === undefined || messageCode === contract.successMessage),
      mapCase(value) {
        const row = object(value);
        if (!row) return null;
        const office=own(row,fieldMap.office), date=own(row,fieldMap.receiptDate), number=own(row,fieldMap.receiptNo),
          purpose=own(row,fieldMap.purpose), rawStatus=own(row,fieldMap.status);
        const status = typeof rawStatus === 'string' ? statusMap.get(rawStatus) : undefined;
        if (!cleanString(office,100) || !cleanString(date,16) || !cleanString(number,40) ||
            !cleanString(purpose,120) || !status) return null;
        return { registryOffice:office, receiptDate:date, receiptNo:number, purpose, status };
      },
    },
  };
}

/** Read private operator data without accepting a symlink or printing its contents. */
export async function readPrivateIrosPlan(path: string): Promise<unknown> {
  if (!isAbsolute(path) || typeof process.getuid !== 'function' || !constants.O_NOFOLLOW) throw Error('private_config_invalid');
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.nlink!==1 || stat.uid !== process.getuid() || stat.mode & 0o077 || stat.size < 1 || stat.size > 1_048_576)
      throw Error('private_config_invalid');
    const buffer = Buffer.alloc(stat.size + 1);
    let offset=0;
    while (offset<buffer.length) {
      const {bytesRead}=await fd.read(buffer,offset,buffer.length-offset,offset);
      if (!bytesRead) break;
      offset+=bytesRead;
    }
    if (offset!==stat.size) throw Error('private_config_invalid');
    return JSON.parse(buffer.toString('utf8',0,offset));
  } finally { await fd.close(); }
}

type TransportResource = { transport:IrosTransport; close():Promise<void> };
// Claims are recorded before opening a browser. No automatic retry, multi-target search,
// or guessing a positive schema. The database prevents cross-scope notifications.
export async function runApprovedIrosDay(
  plan: AuthorizedIrosPlan, rpc: RegistryRpc, launch: () => Promise<TransportResource>,
  timeoutMs = 45_000,
) {
  if (Date.parse(plan.authorization.expiresAt) <= Date.now()) return { status:'authorization_expired', alerts:0 };
  const run = await rpc<string|null>('claim_approved_registry_day',{
    p_property_uid:plan.propertyUid,p_condition_key:plan.conditionKey,
  });
  if (!run) return {status:'no_eligible_claim',alerts:0};
  let browser:TransportResource|undefined;
  let result:CollectionResult;
  try {
    browser = await launch();
    result = await collect(new IrosRegistryCollector(browser.transport,plan.caseContract),{
      propertyUid:plan.propertyUid,ownerName:plan.ownerName,conditionKey:plan.conditionKey,
    },timeoutMs);
  } catch { result={result:'network_error'}; }
  finally { await browser?.close().catch(()=>{}); }
  if (result.result==='ok' && result.cases.length > 100) result={result:'partial_response'};
  const alerts=await rpc<number>('finish_approved_registry_day',{
    p_run:run,p_result:result.result,p_observed:result.result==='ok'?result.observedAt:null,
    p_cases:result.result==='ok'?result.cases.map(row=>({
      case_key:createHash('sha256').update(JSON.stringify([row.office,row.receipt_date,row.receipt_no])).digest('hex'),
      status:row.status,purpose_code:registryAlertPurposeCode(row.purpose),
    })):null,
  });
  return {status:result.result,alerts};
}
