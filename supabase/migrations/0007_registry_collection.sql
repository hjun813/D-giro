-- Independent mock worker. The iros-manual RPC and its snapshots remain separate.

alter table public.change_events
  add column registry_event_type text check (registry_event_type in ('NEW_CASE', 'STATUS_CHANGED', 'PURPOSE_CHANGED')),
  add column registry_details jsonb;
alter table public.notifications add column registry_mock boolean not null default false;
create policy registry_notifications_hide_mock on public.notifications as restrictive
  for all to authenticated using (not registry_mock) with check (not registry_mock);

create table public.registry_watch_conditions (
  user_id uuid not null,
  target_id text not null,
  condition_key text not null check (condition_key ~ '^scope-[a-z0-9]{1,48}$'),
  primary key (user_id, target_id),
  foreign key (user_id, target_id) references public.watchlists on delete cascade
);

create view public.registry_collection_subscriptions as
select w.user_id, w.target_id, w.property_uid, w.created_at, coalesce(c.condition_key, 'default') as condition_key
from public.monitor_watch_subscriptions w
left join public.registry_watch_conditions c using (user_id, target_id)
where w.property_uid is not null;

create table public.registry_collection_targets (
  id uuid primary key default gen_random_uuid(),
  property_uid text not null check (property_uid ~ '^[0-9]{4}-[0-9]{4}-[0-9]{6}$'),
  condition_key text not null check (condition_key = 'default' or condition_key ~ '^scope-[a-z0-9]{1,48}$'),
  slot_at timestamptz,
  next_attempt_at timestamptz,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_result text,
  failures integer not null default 0,
  attempts_in_slot integer not null default 0,
  owner_refresh_required boolean not null default false,
  lease_id uuid,
  lease_until timestamptz,
  unique (property_uid, condition_key)
);

create table public.registry_collection_control (
  singleton boolean primary key default true check (singleton),
  hold_reason text,
  hold_until timestamptz,
  consecutive_transient integer not null default 0
);
insert into public.registry_collection_control default values;

create table public.registry_collection_runs (
  id uuid primary key,
  target_id uuid not null references public.registry_collection_targets,
  slot_at timestamptz not null,
  next_slot_at timestamptz not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  observed_at timestamptz,
  result text,
  case_count integer,
  events_created integer,
  new_cases integer
);
create index registry_collection_runs_slot on public.registry_collection_runs (slot_at, started_at);

create table public.registry_collected_cases (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.registry_collection_targets,
  office text not null,
  receipt_date date not null,
  receipt_no text not null,
  purpose text not null,
  status text not null,
  priority text not null check (priority in ('normal', 'high', 'very_high')),
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  not_observed_since timestamptz,
  state_version bigint not null default 1,
  unique (target_id, office, receipt_date, receipt_no)
);

create table public.registry_notification_deliveries (
  event_id uuid not null references public.change_events on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  target_id uuid not null references public.registry_collection_targets,
  subscriber_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (event_id, user_id)
);
create index registry_delivery_pending on public.registry_notification_deliveries (next_attempt_at)
  where status = 'pending';

alter table public.registry_watch_conditions enable row level security;
alter table public.registry_collection_targets enable row level security;
alter table public.registry_collection_control enable row level security;
alter table public.registry_collection_runs enable row level security;
alter table public.registry_collected_cases enable row level security;
alter table public.registry_notification_deliveries enable row level security;
revoke all on public.registry_watch_conditions, public.registry_collection_subscriptions,
  public.registry_collection_targets, public.registry_collection_control, public.registry_collection_runs,
  public.registry_collected_cases, public.registry_notification_deliveries from public, anon, authenticated;

create function public.registry_collection_sync()
returns void language sql security definer set search_path = '' as $$
  insert into public.registry_collection_targets (property_uid, condition_key)
  select distinct property_uid, condition_key from public.registry_collection_subscriptions
  on conflict do nothing;
$$;

create function public.registry_collection_claim(p_slot timestamptz, p_next_slot timestamptz, p_spread integer)
returns table (run_id uuid, property_uid text, condition_key text)
language plpgsql security definer set search_path = '' as $$
declare
  ts timestamptz := clock_timestamp();
  control public.registry_collection_control%rowtype;
  target public.registry_collection_targets%rowtype;
  token uuid := gen_random_uuid();
begin
  if p_slot is null or p_next_slot is null or p_slot > ts or p_next_slot <= ts
     or p_spread is null or p_spread not between 0 and 1800 then
    return;
  end if;
  select * into strict control from public.registry_collection_control for update;
  if control.hold_reason is not null and (control.hold_until is null or control.hold_until > ts) then
    return;
  end if;

  select t.* into target
  from public.registry_collection_targets t
  where not t.owner_refresh_required and (t.lease_until is null or t.lease_until <= ts)
    and (t.slot_at is null or t.slot_at < p_slot
         or (t.slot_at = p_slot and t.attempts_in_slot < 3 and t.next_attempt_at <= ts))
    and ts >= p_slot + make_interval(secs =>
      mod(abs(hashtext(t.id::text)::bigint), p_spread + 1)::integer)
    and exists (select 1 from public.registry_collection_subscriptions w
                where w.property_uid = t.property_uid and w.condition_key = t.condition_key)
  order by t.last_attempt_at nulls first, t.id
  for update of t skip locked limit 1;
  if not found then return; end if;

  update public.registry_collection_runs r set finished_at = ts, result = 'abandoned'
  where r.id = target.lease_id and r.finished_at is null;
  insert into public.registry_collection_runs (id, target_id, slot_at, next_slot_at, started_at)
  values (token, target.id, p_slot, p_next_slot, ts);
  update public.registry_collection_targets t
  set lease_id = token, lease_until = ts + interval '90 seconds', slot_at = p_slot, last_attempt_at = ts,
      attempts_in_slot = case when t.slot_at = p_slot then t.attempts_in_slot + 1 else 1 end,
      next_attempt_at = least(ts + interval '90 seconds', p_next_slot)
  where t.id = target.id;
  return query select token, target.property_uid, target.condition_key;
end;
$$;

create function public.registry_collection_finish(
  p_run uuid, p_result text, p_observed timestamptz, p_cases jsonb
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  ts timestamptz := clock_timestamp();
  run public.registry_collection_runs%rowtype;
  target public.registry_collection_targets%rowtype;
  prior public.registry_collected_cases%rowtype;
  item record;
  event record;
  current_case public.registry_collected_cases%rowtype;
  event_id uuid;
  events integer := 0;
  new_case_count integer := 0;
  observed_completion boolean;
  refresh_required boolean := false;
  transient boolean := p_result in ('timeout', 'network_error', 'server_error');
begin
  if p_result is null or p_result not in ('ok', 'auth_required', 'session_expired', 'rate_limited', 'access_denied',
       'network_error', 'timeout', 'server_error', 'partial_response', 'parse_error', 'schema_changed') then
    raise exception 'invalid collection result';
  end if;
  -- Use the same lock order as claim so simultaneous claim/finish cannot deadlock.
  perform 1 from public.registry_collection_control for update;
  select * into run from public.registry_collection_runs r where r.id = p_run;
  if not found then return 'stale'; end if;
  if run.finished_at is not null then return 'already_finished'; end if;
  select * into strict target from public.registry_collection_targets t where t.id = run.target_id for update;
  if target.lease_id is distinct from p_run or target.lease_until <= ts then return 'stale'; end if;

  if not exists (select 1 from public.registry_collection_subscriptions w
                 where w.property_uid = target.property_uid and w.condition_key = target.condition_key) then
    p_result := 'not_watched';
  elsif p_result = 'ok' and
        (p_observed is null or p_observed > ts + interval '5 seconds'
         or p_observed < run.started_at - interval '5 seconds' or p_observed <= target.last_success_at) then
    p_result := 'stale';
  end if;

  if p_result = 'ok' then
    if p_cases is null or jsonb_typeof(p_cases) <> 'array' then raise exception 'invalid case list'; end if;
    for item in select * from jsonb_to_recordset(p_cases) as row(
      office text, receipt_date date, receipt_no text, purpose text, status text, priority text, ownership_transfer boolean
    ) loop
      observed_completion := item.status = 'completed';
      select * into prior from public.registry_collected_cases c
      where (c.target_id, c.office, c.receipt_date, c.receipt_no) =
            (target.id, item.office, item.receipt_date, item.receipt_no);
      if item.status = 'unknown' and prior.id is not null then item.status := prior.status; end if;

      insert into public.registry_collected_cases as c
        (target_id, office, receipt_date, receipt_no, purpose, status, priority, first_seen_at, last_seen_at)
      values (target.id, item.office, item.receipt_date, item.receipt_no, item.purpose, item.status, item.priority,
              p_observed, p_observed)
      on conflict (target_id, office, receipt_date, receipt_no) do update
      set purpose = excluded.purpose, status = excluded.status, priority = excluded.priority,
          last_seen_at = excluded.last_seen_at, not_observed_since = null,
          state_version = c.state_version +
            case when (c.status, c.purpose) is distinct from (excluded.status, excluded.purpose) then 1 else 0 end
      returning * into current_case;

      if target.last_success_at is null then continue; end if;
      if item.ownership_transfer and observed_completion and
         (prior.id is null or (prior.status, prior.purpose) is distinct from (item.status, item.purpose)) then
        refresh_required := true;
      end if;

      for event in
        select * from (values
          ('NEW_CASE', prior.id is null),
          ('STATUS_CHANGED', prior.id is not null and prior.status is distinct from item.status),
          ('PURPOSE_CHANGED', prior.id is not null and prior.purpose is distinct from item.purpose)
        ) as e(kind, changed) where e.changed
      loop
        insert into public.change_events
          (property_id, external_event_key, kind, provider, observed_at, registry_event_type, registry_details)
        values (target.property_uid,
                concat_ws(':', 'collector-mock', current_case.id::text, current_case.state_version::text, event.kind),
                case when item.status = 'completed' then 'completed' else 'received' end,
                'registry-collector-mock', p_observed, event.kind,
                jsonb_build_object('caseId', current_case.id, 'version', current_case.state_version,
                  'previous', case when prior.id is not null
                    then jsonb_build_object('status', prior.status, 'purpose', prior.purpose) end,
                  'current', jsonb_build_object('status', item.status, 'purpose', item.purpose),
                  'priority', item.priority,
                  'ownerRefreshRequired', item.ownership_transfer and observed_completion))
        on conflict (property_id, external_event_key, kind) do nothing returning id into event_id;
        if event_id is null then continue; end if;
        events := events + 1;
        if event.kind = 'NEW_CASE' then new_case_count := new_case_count + 1; end if;
        insert into public.registry_notification_deliveries (event_id, user_id, target_id, subscriber_at)
        select event_id, w.user_id, target.id, p_observed
        from public.registry_collection_subscriptions w
        where w.property_uid = target.property_uid and w.condition_key = target.condition_key
          and w.created_at <= p_observed group by w.user_id
        on conflict do nothing;
      end loop;
    end loop;

    update public.registry_collected_cases c set not_observed_since = p_observed
    where c.target_id = target.id and c.last_seen_at < p_observed and c.not_observed_since is null;
    update public.registry_collection_control set consecutive_transient = 0,
      hold_reason = case when hold_until <= ts then null else hold_reason end,
      hold_until = case when hold_until <= ts then null else hold_until end where singleton;
  elsif p_result in ('auth_required', 'session_expired', 'rate_limited', 'access_denied') then
    update public.registry_collection_control set hold_reason = p_result, hold_until = null where singleton;
  elsif transient then
    update public.registry_collection_control
    set consecutive_transient = consecutive_transient + 1,
        hold_reason = case when consecutive_transient >= 4 then 'upstream_failure' else hold_reason end,
        hold_until = case when consecutive_transient >= 4 then ts + interval '5 minutes' else hold_until end
    where singleton and (hold_reason is null or hold_until is not null);
  end if;

  update public.registry_collection_runs r set finished_at = ts, result = p_result,
    observed_at = case when p_result = 'ok' then p_observed end,
    case_count = case when p_result = 'ok' then jsonb_array_length(p_cases) end,
    events_created = events, new_cases = new_case_count
  where r.id = p_run;
  update public.registry_collection_targets t set
    lease_id = null, lease_until = null, last_result = p_result,
    last_success_at = case when p_result = 'ok' then p_observed else t.last_success_at end,
    failures = case when p_result = 'ok' then 0 when p_result = 'not_watched' then t.failures else t.failures + 1 end,
    owner_refresh_required = t.owner_refresh_required or refresh_required,
    next_attempt_at = case when transient and p_result not in ('stale', 'not_watched') and t.attempts_in_slot < 3
      then least(run.next_slot_at, ts + interval '1 minute' * (1 << (t.attempts_in_slot - 1)))
      else run.next_slot_at end
  where t.id = target.id;
  return p_result;
end;
$$;

create function public.registry_collection_deliver(p_limit integer)
returns table (sent integer, cancelled integer, failed integer)
language plpgsql security definer set search_path = '' as $$
declare
  delivery record;
  ts timestamptz := clock_timestamp();
begin
  sent := 0;
  cancelled := 0;
  failed := 0;
  for delivery in
    select d.*, t.property_uid, t.condition_key, e.kind
    from public.registry_notification_deliveries d
    join public.registry_collection_targets t on t.id = d.target_id
    join public.change_events e on e.id = d.event_id
    where d.status = 'pending' and d.next_attempt_at <= ts
    order by d.next_attempt_at, d.event_id, d.user_id
    for update of d skip locked limit least(greatest(coalesce(p_limit, 1), 1), 500)
  loop
    perform 1 from public.registry_collection_subscriptions w
    join public.watchlists membership using (user_id, target_id)
    where w.user_id = delivery.user_id and w.property_uid = delivery.property_uid
      and w.condition_key = delivery.condition_key and w.created_at <= delivery.subscriber_at
    for key share of membership;
    if not found then
      update public.registry_notification_deliveries d set status = 'cancelled'
      where d.event_id = delivery.event_id and d.user_id = delivery.user_id;
      cancelled := cancelled + 1;
      continue;
    end if;
    begin
      insert into public.notifications (user_id, property_id, event_id, kind, registry_mock)
      values (delivery.user_id, delivery.property_uid, delivery.event_id, delivery.kind, true)
      on conflict (user_id, event_id) do nothing;
      update public.registry_notification_deliveries d set status = 'sent', attempts = d.attempts + 1, sent_at = ts
      where d.event_id = delivery.event_id and d.user_id = delivery.user_id;
      sent := sent + 1;
    exception when others then
      -- The subtransaction rolls back both the inbox insert and the attempted acknowledgment.
      update public.registry_notification_deliveries d
      set status = case when d.attempts >= 4 then 'failed' else 'pending' end,
          attempts = d.attempts + 1, next_attempt_at = ts + interval '1 minute' * (1 << d.attempts)
      where d.event_id = delivery.event_id and d.user_id = delivery.user_id;
      failed := failed + 1;
    end;
  end loop;
  return next;
end;
$$;

create function public.registry_collection_resume()
returns void language sql security definer set search_path = '' as $$
  update public.registry_collection_control set hold_reason = null, hold_until = null, consecutive_transient = 0
  where singleton;
$$;

create function public.registry_collection_status(p_after uuid, p_limit integer)
returns table (id uuid, property_uid text, condition_key text, state text, last_attempt_at timestamptz,
               last_success_at timestamptz, next_attempt_at timestamptz, last_result text,
               has_important_open_case boolean, owner_refresh_required boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.property_uid, t.condition_key,
    case when not exists (select 1 from public.registry_collection_subscriptions w
               where w.property_uid = t.property_uid and w.condition_key = t.condition_key) then 'stopped'
         when t.owner_refresh_required then 'owner_refresh_required'
         when ctl.hold_reason is not null and (ctl.hold_until is null or ctl.hold_until > now()) then 'stopped'
         when t.lease_until > now() then 'checking'
         when t.next_attempt_at < now() then 'delayed'
         when t.last_result is null then 'pending'
         when t.last_result <> 'ok' then 'failed'
         when latest.new_cases > 0 then 'new_case'
         when latest.events_created = 0 then 'no_new_case'
         else 'normal' end,
    t.last_attempt_at, t.last_success_at, t.next_attempt_at, t.last_result,
    exists (select 1 from public.registry_collected_cases c where c.target_id = t.id
      and c.not_observed_since is null and c.priority <> 'normal' and c.status in ('received', 'in_progress', 'correction')),
    t.owner_refresh_required
  from public.registry_collection_targets t
  cross join public.registry_collection_control ctl
  left join lateral (
    select r.new_cases, r.events_created from public.registry_collection_runs r
    where r.target_id = t.id and r.result = 'ok' order by r.started_at desc limit 1
  ) latest on true
  where p_after is null or t.id > p_after
  order by t.id limit least(greatest(coalesce(p_limit, 1), 1), 500);
$$;

create index registry_collection_success_by_target on public.registry_collection_runs (target_id, started_at desc)
  where result = 'ok';

create function public.registry_collection_metrics(p_since timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'provider', 'mock',
    'targetCount', (select count(*) from public.registry_collection_targets),
    'activeTargetCount', (select count(*) from (select distinct property_uid, condition_key
                         from public.registry_collection_subscriptions) active),
    'ownerRefreshCount', (select count(*) from public.registry_collection_targets where owner_refresh_required),
    'overdueCount', (select count(*) from public.registry_collection_targets t
      where t.next_attempt_at < now() and (t.lease_until is null or t.lease_until <= now())
        and not t.owner_refresh_required and exists (
        select 1 from public.registry_collection_subscriptions w
        where w.property_uid = t.property_uid and w.condition_key = t.condition_key)),
    'lastSuccessAt', (select max(last_success_at) from public.registry_collection_targets),
    'hold', (select jsonb_build_object('reason', hold_reason, 'until', hold_until)
             from public.registry_collection_control),
    'rounds', coalesce((select jsonb_agg(to_jsonb(rounds) order by rounds.slot_at) from (
      select slot_at, count(*) filter (where result is not null) as finished,
        count(*) filter (where result = 'ok') as successes,
        count(*) filter (where result is not null and result <> 'ok') as failures,
        round(100.0 * count(*) filter (where result = 'ok') /
          nullif(count(*) filter (where result is not null), 0), 2) as success_pct,
        round(avg(extract(epoch from finished_at - started_at) * 1000), 2) as mean_ms,
        round(max(extract(epoch from finished_at - started_at) * 1000), 2) as max_ms
      from public.registry_collection_runs where started_at >= p_since group by slot_at
    ) rounds), '[]'::jsonb),
    'results', coalesce((select jsonb_object_agg(result, count) from (
      select result, count(*) from public.registry_collection_runs
      where started_at >= p_since and result is not null group by result) results), '{}'::jsonb),
    'events', coalesce((select jsonb_object_agg(registry_event_type, count) from (
      select registry_event_type, count(*) from public.change_events
      where provider = 'registry-collector-mock' and observed_at >= p_since group by registry_event_type) events), '{}'::jsonb),
    'deliveries', coalesce((select jsonb_object_agg(status, count) from (
      select d.status, count(*) from public.registry_notification_deliveries d
      join public.change_events e on e.id = d.event_id where e.observed_at >= p_since group by d.status
    ) deliveries), '{}'::jsonb)
  );
$$;

revoke execute on function public.registry_collection_sync(), public.registry_collection_claim(timestamptz, timestamptz, integer),
  public.registry_collection_finish(uuid, text, timestamptz, jsonb), public.registry_collection_deliver(integer),
  public.registry_collection_resume(), public.registry_collection_metrics(timestamptz),
  public.registry_collection_status(uuid, integer) from public, anon, authenticated;
grant execute on function public.registry_collection_sync(), public.registry_collection_claim(timestamptz, timestamptz, integer),
  public.registry_collection_finish(uuid, text, timestamptz, jsonb), public.registry_collection_deliver(integer),
  public.registry_collection_resume(), public.registry_collection_metrics(timestamptz),
  public.registry_collection_status(uuid, integer) to service_role;
