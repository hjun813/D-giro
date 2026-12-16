-- Real one-time welcome credit. Existing recorded grants are not paid again.
create unique index if not exists registry_one_welcome_v1
  on public.point_ledger(user_id) where reason = 'welcome' and ref_id = 'welcome:v1';

create function public.registry_grant_welcome()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.point_ledger(user_id, delta, reason, ref_id, note)
  values(new.id, 100, 'welcome', 'welcome:v1', '가입 웰컴 포인트')
  on conflict do nothing;
  return new;
end;
$$;

revoke execute on function public.registry_grant_welcome() from public, anon, authenticated;
create trigger registry_wallet_welcome_after_signup
  after insert on auth.users for each row execute function public.registry_grant_welcome();

insert into public.point_ledger(user_id, delta, reason, ref_id, note)
select u.id, 100, 'welcome', 'welcome:v1', '가입 웰컴 포인트'
from auth.users u
where not exists (select 1 from public.point_ledger p where p.user_id = u.id and p.reason = 'welcome')
on conflict do nothing;

create function public.registry_member_balance()
returns bigint language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(delta),0) from public.point_ledger where user_id = auth.uid();
$$;
revoke execute on function public.registry_member_balance() from public, anon, authenticated;
grant execute on function public.registry_member_balance() to authenticated;

-- A paused property remains on the member's watchlist. No automatic or retroactive charges.
create function public.renew_registry_alerts(p_target_id text, p_expected_count integer)
returns table(renewed integer, points_charged integer)
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  ts timestamptz := pg_catalog.transaction_timestamp();
  targets text[];
  cost integer;
  available bigint;
begin
  if actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_expected_count is null or p_expected_count not between 1 and 10000
     or (p_target_id is not null and pg_catalog.length(p_target_id) not between 1 and 128) then
    raise exception 'invalid renewal scope' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('points-wallet:' || actor::text,0));
  select pg_catalog.array_agg(target_id order by target_id) into targets
  from (select w.target_id from public.watchlists w where w.user_id = actor and w.alert_plan = 'paid'
          and w.alert_paid_until <= ts and (p_target_id is null or w.target_id = p_target_id)
        order by w.target_id for update) scoped;
  if coalesce(pg_catalog.cardinality(targets),0) <> p_expected_count then
    raise exception 'watchlist_renew_scope_changed' using errcode = 'P0001';
  end if;
  cost := p_expected_count * 30;
  select coalesce(sum(delta),0) into available from public.point_ledger where user_id = actor;
  if available < cost then
    raise exception 'watchlist_points_insufficient' using errcode = 'P0001',
      detail = pg_catalog.jsonb_build_object('required',cost,'available',available)::text;
  end if;
  update public.watchlists set alert_paid_until = ts + interval '30 days'
  where user_id = actor and target_id = any(targets);
  insert into public.point_ledger(user_id,delta,reason,note)
  values(actor,-cost,'monitor_subscribe','추가 관심 물건 알림 30일 연장');
  return query select p_expected_count,cost;
end;
$$;
revoke execute on function public.renew_registry_alerts(text, integer) from public, anon, authenticated;
grant execute on function public.renew_registry_alerts(text, integer) to authenticated;

-- Collection queue/fan-out ignores expired entitlements. Registered rows remain available for renewal.
create or replace view public.registry_collection_subscriptions as
select w.user_id, w.target_id, w.property_uid, w.created_at, coalesce(c.condition_key, 'default') as condition_key
from public.monitor_watch_subscriptions w
join public.watchlists entitlement using (user_id, target_id)
left join public.registry_watch_conditions c using (user_id, target_id)
where w.property_uid is not null
  and (entitlement.alert_plan <> 'paid' or entitlement.alert_paid_until > pg_catalog.transaction_timestamp());

-- The already-approved manual ingestion path also honors expiry at delivery.
create function public.registry_enforce_manual_alert_coverage()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.change_events e where e.id = new.event_id and e.provider = 'iros-manual')
    and not exists (
      select 1 from public.monitor_watch_subscriptions w join public.watchlists membership using (user_id, target_id)
      where w.user_id = new.user_id and w.property_uid = new.property_id
        and (membership.alert_plan <> 'paid' or membership.alert_paid_until > pg_catalog.transaction_timestamp())
    ) then
    return null;
  end if;
  return new;
end;
$$;
revoke execute on function public.registry_enforce_manual_alert_coverage() from public, anon, authenticated;
create trigger registry_manual_alert_coverage_before_insert before insert on public.notifications
for each row execute function public.registry_enforce_manual_alert_coverage();
