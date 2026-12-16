-- A separate namespace for authorized direct lookups. Mock runs cannot publish actual alerts.
create table public.registry_approved_live_runs (
  id uuid primary key default gen_random_uuid(),
  property_uid text not null,
  condition_key text not null check (condition_key ~ '^scope-[a-z0-9]{1,48}$'),
  kst_day date not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  result text,
  unique(property_uid,condition_key,kst_day)
);
create table public.registry_approved_live_snapshots (
  property_uid text not null,
  condition_key text not null,
  observed_at timestamptz not null,
  last_success_at timestamptz,
  last_result text not null,
  case_states jsonb not null default '{}'::jsonb,
  primary key(property_uid,condition_key)
);
create table public.registry_approved_live_holds (
  property_uid text not null,
  condition_key text not null,
  reason text not null,
  held_at timestamptz not null default now(),
  primary key(property_uid,condition_key)
);
alter table public.registry_approved_live_holds enable row level security;
revoke all on public.registry_approved_live_holds from public,anon,authenticated;
alter table public.registry_approved_live_runs enable row level security;
alter table public.registry_approved_live_snapshots enable row level security;
revoke all on public.registry_approved_live_runs, public.registry_approved_live_snapshots from public,anon,authenticated;

create function public.claim_approved_registry_day(p_property_uid text,p_condition_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ts timestamptz := pg_catalog.clock_timestamp();
  kst timestamp;
  run_id uuid;
begin
  kst := ts at time zone 'Asia/Seoul';
  if p_property_uid is null or p_property_uid !~ '^[0-9]{4}-[0-9]{4}-[0-9]{6}$'
    or p_condition_key is null or p_condition_key !~ '^scope-[a-z0-9]{1,48}$'
    or extract(isodow from kst) > 5 or kst::time < time '18:30' or kst::time >= time '18:45' then
    return null;
  end if;
  if exists(select 1 from public.registry_approved_live_holds h
    where h.property_uid=p_property_uid and h.condition_key=p_condition_key) then return null; end if;
  -- Never run for an unbound property or the old, unverified default scope.
  if not exists(select 1 from public.registry_collection_subscriptions s
    where s.property_uid=p_property_uid and s.condition_key=p_condition_key) then return null; end if;
  insert into public.registry_approved_live_runs(property_uid,condition_key,kst_day,started_at)
  values(p_property_uid,p_condition_key,kst::date,ts)
  on conflict(property_uid,condition_key,kst_day) do nothing returning id into run_id;
  return run_id;
end;
$$;

create function public.finish_approved_registry_day(p_run uuid,p_result text,p_observed timestamptz,p_cases jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ts timestamptz := pg_catalog.clock_timestamp();
  run public.registry_approved_live_runs%rowtype;
  snapshot public.registry_approved_live_snapshots%rowtype;
  item record;
  next_states jsonb;
  prior jsonb;
  event_type text;
  current_kind text;
  purpose_label text;
  new_event_id uuid;
  inserted integer;
  owner_refresh boolean := false;
  sent integer := 0;
begin
  select * into run from public.registry_approved_live_runs where id=p_run for update;
  if not found or run.finished_at is not null then return 0; end if;
  if p_result is null or p_result not in ('ok','auth_required','session_expired','access_denied','rate_limited',
    'network_error','timeout','server_error','partial_response','parse_error','schema_changed') then
    raise exception 'invalid result';
  end if;
  if ts > run.started_at + interval '3 minutes' or (
      p_result='ok' and (p_observed is null or p_observed < run.started_at or p_observed > ts + interval '5 seconds')
  ) then
    update public.registry_approved_live_runs set finished_at=ts,result='stale' where id=p_run;
    return 0;
  end if;
  select * into snapshot from public.registry_approved_live_snapshots
  where property_uid=run.property_uid and condition_key=run.condition_key for update;
  next_states := coalesce(snapshot.case_states,'{}'::jsonb);
  if p_result='ok' then
    if p_cases is null or jsonb_typeof(p_cases) <> 'array' or jsonb_array_length(p_cases)>100
      or exists(select 1 from jsonb_array_elements(p_cases) c where jsonb_typeof(c)<>'object'
         or not coalesce(c->>'case_key' ~ '^[0-9a-f]{64}$',false)
         or coalesce(c->>'status','') not in ('received','in_progress','correction','completed','dismissed','withdrawn')
         or coalesce(c->>'purpose_code','') not in ('','mortgage_registration','mortgage_cancellation','ownership_transfer','provisional_seizure'))
      or (select count(distinct c->>'case_key') from jsonb_array_elements(p_cases) c) <> jsonb_array_length(p_cases) then
      raise exception 'unverified case collection';
    end if;
    for item in select * from jsonb_to_recordset(p_cases) as x(case_key text,status text,purpose_code text) loop
      prior := next_states->item.case_key;
      -- Unknown, late or transient sources must never undo a verified completion.
      if prior->>'status'='completed' and item.status<>'completed' then continue; end if;
      next_states := jsonb_set(next_states,array[item.case_key],
        jsonb_build_object('status',item.status,'purpose_code',item.purpose_code),true);
      event_type := case when prior is null then 'NEW_CASE'
        when prior->>'status' is distinct from item.status then 'STATUS_CHANGED'
        when prior->>'purpose_code' is distinct from item.purpose_code then 'PURPOSE_CHANGED' end;
      -- First successful observation is a baseline, not a historical alert.
      if snapshot.last_success_at is null or event_type is null then continue; end if;
      if event_type='NEW_CASE' and item.status in ('dismissed','withdrawn') then continue; end if;
      if item.purpose_code='ownership_transfer' and item.status='completed' then owner_refresh:=true; end if;
      current_kind := case when item.status='completed' then 'completed' else 'received' end;
      purpose_label := case item.purpose_code when 'mortgage_registration' then '근저당권 설정'
        when 'mortgage_cancellation' then '근저당권 말소'
        when 'ownership_transfer' then '소유권 이전'
        when 'provisional_seizure' then '가압류' end;
      insert into public.change_events(property_id,external_event_key,kind,provider,observed_at,registry_event_type,registry_details)
      values(run.property_uid,'approved-iros:'||run.id::text||':'||item.case_key,current_kind,'iros-approved-direct',p_observed,event_type,
        jsonb_build_object('current',jsonb_build_object('purpose',purpose_label,'status',item.status)))
      on conflict(property_id,external_event_key,kind) do nothing returning id into new_event_id;
      if new_event_id is null then continue; end if;
      insert into public.notifications(user_id,property_id,event_id,kind,registry_mock)
      select distinct s.user_id,run.property_uid,new_event_id,current_kind,false
      from public.registry_collection_subscriptions s
      where s.property_uid=run.property_uid and s.condition_key=run.condition_key and s.created_at <= p_observed
      on conflict(user_id,event_id) do nothing;
      get diagnostics inserted = row_count;
      sent := sent+inserted;
    end loop;
  end if;
  if owner_refresh or p_result in ('auth_required','session_expired','access_denied','rate_limited','partial_response','parse_error','schema_changed') then
    insert into public.registry_approved_live_holds(property_uid,condition_key,reason)
    values(run.property_uid,run.condition_key,case when owner_refresh then 'owner_review_required' else p_result end)
    on conflict(property_uid,condition_key) do nothing;
  end if;
  insert into public.registry_approved_live_snapshots(property_uid,condition_key,observed_at,last_success_at,last_result,case_states)
  values(run.property_uid,run.condition_key,ts,case when p_result='ok' then p_observed else snapshot.last_success_at end,p_result,next_states)
  on conflict(property_uid,condition_key) do update set
    observed_at=excluded.observed_at,last_success_at=excluded.last_success_at,last_result=excluded.last_result,case_states=excluded.case_states;
  update public.registry_approved_live_runs set finished_at=ts,result=p_result where id=p_run;
  return sent;
end;
$$;

-- Administrator uses this after resolving a hold. The day's existing claim is never reset.
create function public.resume_approved_registry_scope(p_property_uid text,p_condition_key text)
returns void language sql security definer set search_path = '' as $$
  delete from public.registry_approved_live_holds where property_uid=p_property_uid and condition_key=p_condition_key;
$$;
revoke execute on function public.resume_approved_registry_scope(text,text) from public,anon,authenticated;
grant execute on function public.resume_approved_registry_scope(text,text) to service_role;

revoke execute on function public.claim_approved_registry_day(text,text) from public,anon,authenticated;
revoke execute on function public.finish_approved_registry_day(uuid,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.claim_approved_registry_day(text,text) to service_role;
grant execute on function public.finish_approved_registry_day(uuid,text,timestamptz,jsonb) to service_role;

-- Same watchlist read API: show direct results only for the member's explicit scope.
create or replace function public.monitor_my_watch_status()
returns table (target_id text, property_uid text, last_attempt_at timestamptz, last_success_at timestamptz,
               last_status text, has_open_application boolean, has_completed_event boolean)
language sql stable security definer set search_path = ''
as $$
  select w.target_id,w.property_uid,
    case when direct.observed_at is not null then direct.observed_at else manual.last_attempt_at end,
    case when direct.observed_at is not null then direct.last_success_at else manual.last_success_at end,
    case when direct.observed_at is not null then direct.last_result else manual.last_status end,
    exists (
      select 1 from jsonb_each(coalesce(
        case when direct.observed_at is not null then direct.case_states else manual.known_applications end,'{}'::jsonb
      )) a where a.value->>'status' in ('received','in_progress','correction')
    ),
    exists (select 1 from public.notifications n join public.change_events e on e.id=n.event_id
      where n.user_id=w.user_id and n.property_id=w.property_uid and n.kind='completed' and not n.registry_mock
       and e.provider in ('iros-manual','iros-approved-direct') and n.created_at>=w.created_at)
  from public.monitor_watch_subscriptions w
  left join public.registry_watch_conditions c using(user_id,target_id)
  left join public.registry_approved_live_snapshots direct on direct.property_uid=w.property_uid and direct.condition_key=c.condition_key
  left join public.monitor_states manual on manual.property_uid=w.property_uid and manual.revision>0
  where w.user_id=auth.uid() and (direct.observed_at is not null or manual.last_attempt_at is not null);
$$;
