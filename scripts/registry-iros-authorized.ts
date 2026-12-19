import { createClient } from '@supabase/supabase-js';
import { approvedIrosOrigin, parseApprovedIrosPlan, parseApprovedIrosProbe, readPrivateIrosPlan, runApprovedIrosDay } from '../src/lib/monitor/authorized-iros-pilot.ts';
import { parseApprovedIrosBatch, runApprovedIrosBatch } from '../src/lib/monitor/authorized-iros-batch.ts';
import type { AuthorizedIrosPlan } from '../src/lib/monitor/authorized-iros-pilot.ts';
import type { RegistryRpc } from '../src/lib/monitor/collection-worker.ts';
import { PlaywrightIrosTransport } from '../src/lib/monitor/providers/iros-browser-transport.ts';
import { lookupIrosOnce } from '../src/lib/monitor/providers/iros-once.ts';
import { loadProtectedIrosSessionState } from '../src/lib/monitor/providers/iros-session-state.ts';

function summary(status: string, alerts = 0) {
  console.log(JSON.stringify({ status, alerts }));
}

async function main() {
  const [command, extra] = process.argv.slice(2);
  if (extra || !['preflight','tick','probe'].includes(command)) { summary('invalid_command'); process.exitCode=2; return; }
  const { REGISTRY_IROS_PILOT_CONFIG:configPath, REGISTRY_IROS_SESSION_FILE:sessionPath,
    REGISTRY_IROS_SUPABASE_URL:rawSupabaseUrl, REGISTRY_IROS_SERVICE_ROLE_KEY:key } = process.env;
  if (!configPath || !sessionPath || (command!=='probe' && (!rawSupabaseUrl || !key))) { summary('pilot_not_configured'); process.exitCode=2; return; }
  let privatePlan:unknown;
  try {
    privatePlan=await readPrivateIrosPlan(configPath);
    await loadProtectedIrosSessionState(sessionPath,approvedIrosOrigin);
  } catch { summary('approval_contract_or_session_invalid'); process.exitCode=2; return; }
  if (command==='probe') {
    const probe=parseApprovedIrosProbe(privatePlan);
    if (!probe) { summary('single_diagnostic_not_approved'); process.exitCode=2; return; }
    const transport=await PlaywrightIrosTransport.launchAuthorizedSession({storageStatePath:sessionPath,authorization:probe.authorization});
    try {
      const result=await lookupIrosOnce(transport,probe,40_000);
      // Diagnostic contains only structural field names/types and counts; no record values or IDs.
      console.log(JSON.stringify(result));
      if (!['ok_empty','unverified_rows'].includes(result.result)) process.exitCode=3;
    } finally { await transport.close(); }
    return;
  }
  const plan=parseApprovedIrosPlan(privatePlan);
  const batch=plan ? null : parseApprovedIrosBatch(privatePlan);
  if (!plan && !batch) { summary('approval_contract_or_session_invalid'); process.exitCode=2; return; }
  let url:URL;
  try {
    url=new URL(rawSupabaseUrl!);
    if (url.protocol!=='https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname) ||
        url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash) throw new Error();
  } catch { summary('database_configuration_invalid'); process.exitCode=2; return; }
  const budgetSeconds=Number(process.env.REGISTRY_IROS_RUN_TIMEOUT_SECONDS ?? 300);
  if (batch && (!Number.isInteger(budgetSeconds) || budgetSeconds<120 || budgetSeconds>840)) { summary('batch_timeout_invalid'); process.exitCode=2; return; }
  if (command==='preflight') { summary('configuration_valid_not_connected'); return; }

  const client = createClient(url.origin,key!,{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(20_000)})},
  });
  const rpc: RegistryRpc = async <T>(name: string,args?: Record<string,unknown>) => {
    const response=await client.rpc(name,args);
    if (response.error) throw new Error('database_operation_failed');
    return response.data as T;
  };
  const launch=async (target:AuthorizedIrosPlan)=>{
    const transport=await PlaywrightIrosTransport.launchAuthorizedSession({
      storageStatePath:sessionPath,authorization:target.authorization,
    });
    return {transport,close:()=>transport.close()};
  };
  if (batch) {
    const now=new Date();
    const end=new Date(now);
    // The existing 18:45 KST cutoff is 09:45 UTC (no daylight saving).
    end.setUTCHours(9,45,0,0);
    const budgetMs=Math.min((budgetSeconds-10)*1000,+end - +now);
    if (budgetMs<90_000) { summary('batch_outside_budget'); process.exitCode=3; return; }
    const result=await runApprovedIrosBatch(batch,rpc,launch,{budgetMs});
    console.log(JSON.stringify(result));
    if (result.status!=='batch_complete') process.exitCode=3;
    return;
  }
  const result=await runApprovedIrosDay(plan!,rpc,()=>launch(plan!));
  summary(result.status,result.alerts);
  if (result.status!=='ok' && result.status!=='no_eligible_claim') process.exitCode=3;
}

main().catch(()=>{summary('pilot_execution_failed');process.exitCode=3;});
