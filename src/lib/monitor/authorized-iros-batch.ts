import { performance } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { parseApprovedIrosPlan, runApprovedIrosDay } from './authorized-iros-pilot.ts';
import type { AuthorizedIrosPlan } from './authorized-iros-pilot.ts';
import type { RegistryRpc } from './collection-worker.ts';

const MAX_TARGETS = 1000;
const entry = (x:unknown): Record<string,unknown>|null =>
  x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string,unknown> : null;
type LookupKey = {property_uid:string; condition_key:string};
const pair = (uid:string,scope:string) => uid + ':' + scope;
export type ApprovedBatch = {plans:AuthorizedIrosPlan[]; maxLookups:number; minimumIntervalMs:number};
export function parseApprovedIrosBatch(input:unknown, now=Date.now()): ApprovedBatch|null {
  const data=entry(input);
  if (data?.version!==2 || !Array.isArray(data.targets) || data.targets.length<1 || data.targets.length>MAX_TARGETS ||
      typeof data.maxLookups!=='number' || !Number.isInteger(data.maxLookups) || data.maxLookups<1 || data.maxLookups>MAX_TARGETS ||
      typeof data.minimumIntervalMs!=='number' || !Number.isInteger(data.minimumIntervalMs) ||
      data.minimumIntervalMs<1000 || data.minimumIntervalMs>60_000) return null;
  const plans:AuthorizedIrosPlan[]=[];
  const keys=new Set<string>();
  for (const row of data.targets) {
    const target=entry(row);
    if (!target) return null;
    const plan=parseApprovedIrosPlan({
      version:1, propertyUid:target.propertyUid, ownerName:target.ownerName, conditionKey:target.conditionKey,
      authorization:target.authorization, verifiedCaseContract:data.verifiedCaseContract,
    },now);
    if (!plan) return null;
    const key=pair(plan.propertyUid,plan.conditionKey);
    if (keys.has(key)) return null; // Ambiguous or conflicting private configuration must not be queried.
    keys.add(key);
    plans.push(plan);
  }
  return {plans,maxLookups:data.maxLookups,minimumIntervalMs:data.minimumIntervalMs};
}

type Launch = Parameters<typeof runApprovedIrosDay>[2];
export async function runApprovedIrosBatch(
  batch:ApprovedBatch, rpc:RegistryRpc, launch:(plan:AuthorizedIrosPlan)=>ReturnType<Launch>,
  options:{ budgetMs:number; minimumRemainingMs?:number;
    elapsed?:()=>number; pause?:(ms:number)=>Promise<unknown> },
) {
  const elapsed=options.elapsed ?? (()=>performance.now());
  const pause=options.pause ?? wait;
  const started=elapsed();
  const allowed=new Map(batch.plans.map(p=>[pair(p.propertyUid,p.conditionKey),p]));
  // The database only receives pairs, not names, approvals or session data.
  const due=await rpc<LookupKey[]>('claim_approved_registry_batch',{
    p_allowed:batch.plans.map(p=>({property_uid:p.propertyUid,condition_key:p.conditionKey})),
  });
  const ordered:AuthorizedIrosPlan[]=[];
  const seen=new Set<string>();
  if (!Array.isArray(due) || due.length>allowed.size) throw Error('invalid_approved_batch_queue');
  for (const key of due) {
    const id=pair(key.property_uid,key.condition_key);
    const plan=allowed.get(id);
    if (!plan || seen.has(id)) throw Error('invalid_approved_batch_queue');
    seen.add(id); ordered.push(plan);
  }
  let examined=0,attempted=0,succeeded=0,failed=0,skipped=0,alerts=0;
  let stoppedBy:string|null=null;
  const canStart=()=>options.budgetMs-(elapsed()-started)>=(options.minimumRemainingMs ?? 90_000);
  for (const plan of ordered) {
    if (attempted>=batch.maxLookups) { stoppedBy='approved_limit'; break; }
    if (!canStart()) { stoppedBy='time_budget'; break; }
    if (attempted>0) {
      await pause(batch.minimumIntervalMs);
      if (!canStart()) { stoppedBy='time_budget'; break; }
    }
    const result=await runApprovedIrosDay(plan,rpc,()=>launch(plan));
    examined++;
    if (result.status==='no_eligible_claim') { skipped++; continue; }
    if (result.status==='authorization_expired') { failed++; continue; }
    attempted++;
    alerts+=result.alerts;
    if (result.status==='ok') { succeeded++; continue; }
    failed++;
    // Do not proceed after a provider/session-wide failure. An incomplete single
    // property's response is already held by the existing per-property RPC.
    if (result.status!=='partial_response') { stoppedBy=result.status; break; }
  }
  return {status:stoppedBy || failed ? 'batch_partial' : 'batch_complete',
    eligible:ordered.length,attempted,succeeded,failed,skipped,remaining:ordered.length-examined,alerts,stoppedBy};
}
