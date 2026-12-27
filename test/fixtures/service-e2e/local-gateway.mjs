import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const uid = n => '00000000-0000-0000-0000-' + String(n).padStart(12,'0');
export const people = {
  publisher: { id: uid(1), email:'publisher@example.invalid', app_metadata:{} },
  personal: { id: uid(2), email:'personal@example.invalid', app_metadata:{} },
  corporate: { id: uid(3), email:'corporate@example.invalid', app_metadata:{} },
  outsider: { id: uid(4), email:'outsider@example.invalid', app_metadata:{} },
  admin: { id: uid(5), email:'admin@example.invalid', app_metadata:{ monitor_admin:true } },
};
const tokens = new Map(Object.values(people).map((user,n) => ['fixture-access-token-' + n, user]));
export const keys = { anon: 'e2e-stub-anon-key', service: 'e2e-stub-service-key' };
export function sessionCookie(user) {
  const access = [...tokens.keys()].find(k => tokens.get(k) === user);
  assert.ok(access);
  return 'base64-' + Buffer.from(JSON.stringify({
    access_token: access, refresh_token: 'fixture-only', expires_at:Math.floor(Date.now()/1000)+3600, user,
  })).toString('base64url');
}

const tables = {
  watchlists: 'user_id target_id memo notify_channel created_at alert_plan alert_paid_until',
  registry_documents: 'id property_id storage_path uploaded_by file_sha256 status issued_at owner_masked ownership_cause mortgage_amount creditor rank_label reflected_event_id created_at pii_safe summary_shared_at',
  properties: 'id pnu registry_unique_no location_name address property_type building_name unit_name area_text structure created_at',
  point_ledger: 'id user_id delta reason ref_id note created_at',
  monitor_states: 'property_uid revision last_success_at known_applications',
  notifications: 'id user_id read',
};
const rpc = {
  list_shared_registry_summaries: { args: [['p_property_id','text']] },
  open_shared_registry_summary: { args: [['p_document_id','uuid']], scalar:true },
  publish_registry_summary: { args: [['p_document','jsonb']], scalar:true, service:true },
  registry_member_balance: { args: [], scalar:true },
  search_member_registry_catalog: { args: [['p_query','text'],['p_limit','integer']] },
  registry_member_inbox: { args: [['p_before_at','timestamptz'],['p_before_id','uuid'],['p_limit','integer']] },
  monitor_my_watch_status: { args: [] },
  monitor_admin_targets: { args: [['p_query','text'],['p_after','text'],['p_limit','integer']], service:true },
  commit_manual_registry_check: { args: [['p_property_uid','text'],['p_revision','bigint'],['p_checked_at','timestamptz'],
    ['p_status','text'],['p_known_applications','jsonb'],['p_events','jsonb']], service:true },
  register_watchlist_items: { args: [['p_items','jsonb']] },
};
const body = async req => {
  const chunks=[];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
};

export async function startFixtureGateway() {
  const db=await PGlite.create({extensions:{pgcrypto}});
  await db.exec(await readFile(new URL('../../registry-test-platform.sql',import.meta.url),'utf8'));
  const migrations=new URL('../../../supabase/migrations/',import.meta.url);
  for(const name of (await readdir(migrations)).filter(n=>n.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(name,migrations),'utf8'));
  }
  await db.exec(`
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, service_role;
    grant select on storage.objects to authenticated;
    grant select, insert, delete on storage.objects to service_role;
    grant update on public.notifications to authenticated;
    grant select on public.monitor_states to service_role;
    grant usage on schema auth to service_role;
  `);
  for(const user of Object.values(people)) await db.query('insert into auth.users values($1)',[user.id]);
  // Synthetic funded business actor; no policy override or externally loaded balances.
  await db.query("insert into public.point_ledger (user_id,delta,reason,note) values ($1,2900,'adjustment','isolated fixture funding')",[people.corporate.id]);
  const requests=[];
  const originals=new Map();

  const server=createServer(async (req,res) => {
    const url=new URL(req.url,'http://127.0.0.1');
    const path=url.pathname;
    const token=req.headers.authorization?.replace(/^Bearer /,'');
    const service=token===keys.service;
    const actor=tokens.get(token);
    const role=service ? 'service_role' : actor ? 'authenticated' : 'anon'; // fixed identifiers
    const method=req.method || 'GET';
    requests.push({path,method,actor:actor?.id,service});
    const answer=(code,data) => {
      res.statusCode=code;
      res.setHeader('content-type','application/json');
      res.end(code===204 || method==='HEAD' ? undefined : JSON.stringify(data));
    };
    const asRole=fn=>db.transaction(async tx=>{
      await tx.exec('set local role '+role);
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[actor?.id || '']);
      return fn(tx);
    });
    try{
      if(path==='/auth/v1/user') return actor
        ? answer(200,{...actor,aud:'authenticated',role:'authenticated',user_metadata:{}})
        : answer(401,{message:'No fixture session'});
      if(path.startsWith('/storage/v1/object/registry-originals/') && method==='POST') {
        if(!service) return answer(403,{message:'Not service'});
        const name=path.slice('/storage/v1/object/registry-originals/'.length);
        const bytes=await body(req);
        assert.equal(bytes.subarray(0,4).toString(),'%PDF');
        await asRole(tx=>tx.query('insert into storage.objects(bucket_id,name) values($1,$2)',['registry-originals',name]));
        originals.set(name,bytes);
        return answer(200,{Key:'registry-originals/'+name});
      }
      if(path.startsWith('/rest/v1/rpc/')) {
        const name=path.split('/').at(-1);
        const contract=rpc[name];
        if(!contract || method!=='POST' || (contract.service && !service)) return answer(404,{message:'Unsupported RPC'});
        const input=JSON.parse((await body(req)).toString() || '{}');
        const args=contract.args.map(([key,type])=>type==='jsonb'?JSON.stringify(input[key]):input[key]);
        const params=contract.args.map(([,type],index)=>'$'+(index+1)+'::'+type).join(',');
        const expression='public.'+name+'('+params+')';
        const {rows}=await asRole(tx=>tx.query(contract.scalar?'select '+expression+' as result':'select * from '+expression,args));
        if(contract.scalar) return answer(200,rows[0]?.result ?? null);
        return req.headers.accept?.includes('vnd.pgrst.object+json')
          ? (rows.length===1?answer(200,rows[0]):answer(406,{code:'PGRST116',details:'The result contains '+rows.length+' rows'}))
          : answer(200,rows);
      }
      if(path.startsWith('/rest/v1/')) {
        const table=path.split('/').at(-1);
        if(!Object.hasOwn(tables,table)) return answer(404,{message:'Unsupported table'});
        const allowed=new Set(tables[table].split(' '));
        const ident=key=>{if(!allowed.has(key)) throw Error('Unsupported column '+table+'.'+key);return '"'+key+'"';};
        if(method==='POST' && table==='properties' && service) {
          const row=JSON.parse((await body(req)).toString());
          const fields=Object.keys(row);
          await asRole(tx=>tx.query('insert into public.properties ('+fields.map(ident).join(',')+') values ('+
            fields.map((_,i)=>'$'+(i+1)).join(',')+') on conflict(id) do nothing',fields.map(k=>row[k])));
          return answer(201,{});
        }
        const params=[];
        const value=v=>{params.push(v);return '$'+params.length;};
        const conditions=[];
        for (const [key,filter] of url.searchParams) {
          if(['select','order','limit','offset','on_conflict'].includes(key)) continue;
          const name=ident(key);
          if(filter.startsWith('eq.')) conditions.push(name+' = '+value(filter.slice(3)));
          else if(filter.startsWith('gte.')) conditions.push(name+' >= '+value(filter.slice(4)));
          else if(filter.startsWith('lt.')) conditions.push(name+' < '+value(filter.slice(3)));
          else if(filter==='not.is.null') conditions.push(name+' is not null');
          else if(filter.startsWith('in.(') && filter.endsWith(')')) conditions.push(name+' in ('+filter.slice(4,-1).split(',').map(value).join(',')+')');
          else throw Error('Unsupported filter '+filter);
        }
        const where=conditions.length?' where '+conditions.join(' and '):'';
        if(method==='PATCH' && table==='notifications') {
          const input=JSON.parse((await body(req)).toString());
          assert.deepEqual(input,{read:true});
          await asRole(tx=>tx.query('update public.notifications set read=true'+where,params));
          return answer(204,null);
        }
        if(!['GET','HEAD'].includes(method)) return answer(404,{message:'Unsupported method'});
        const cols=(url.searchParams.get('select')||'id').split(',').map(ident);
        const order=url.searchParams.get('order')?.split(',').map(term=>{
          const [col,direction,nulls]=term.split('.');
          return ident(col)+(direction==='desc'?' desc':' asc')+(nulls==='nullsfirst'?' nulls first':nulls==='nullslast'?' nulls last':'');
        }).join(',');
        const source=' from public.'+table+where;
        if(method==='HEAD'){
          const {rows}=await asRole(tx=>tx.query('select count(*)::int as count'+source,params));
          res.setHeader('content-range','*/'+rows[0].count);
          return answer(200,null);
        }
        const limit=Number(url.searchParams.get('limit')||10000);
        assert.ok(Number.isInteger(limit) && limit >= 0 && limit <= 10000);
        const {rows}=await asRole(tx=>tx.query('select '+cols.join(',')+source+(order?' order by '+order:'')+' limit '+limit,params));
        if(req.headers.accept?.includes('vnd.pgrst.object+json')) {
          return rows.length===1?answer(200,rows[0]):answer(406,{code:'PGRST116',details:'The result contains '+rows.length+' rows'});
        }
        return answer(200,rows);
      }
      return answer(404,{message:'Unimplemented fixture gateway route'});
    } catch(error) {
      console.error('fixture gateway',method,path,error.message);
      return answer(error.code==='42501'?403:500,{message:error.message,code:error.code,details:error.detail});
    }
  });
  await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
  return {
    origin:'http://127.0.0.1:'+server.address().port,db,requests,originals,
    async close() {await new Promise(resolve=>server.close(resolve));await db.close();},
  };
}
