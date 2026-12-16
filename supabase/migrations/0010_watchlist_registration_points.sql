-- Subscribe and debit in the same transaction. First active property is free;
-- each additional new property costs 30 points for 30 days.
-- Existing memberships are grandfathered without charging.
alter table public.watchlists
  add column alert_plan text not null default 'legacy'
    check (alert_plan in ('legacy', 'free', 'paid')),
  add column alert_paid_until timestamptz,
  add constraint watchlists_alert_coverage_valid check ((alert_plan = 'paid') = (alert_paid_until is not null));

create function public.register_watchlist_items(p_items jsonb)
returns table(added integer, points_charged integer)
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  has_free boolean;
  available_points bigint;
  item jsonb;
  raw_target text;
  uid text;
begin
  if actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid watchlist items' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_items) not between 1 and 500 then
    raise exception 'invalid watchlist item count' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('points-wallet:' || actor::text, 0));
  select exists(select 1 from public.watchlists where user_id = actor and alert_plan in ('free', 'legacy')) into has_free;
  added := 0;
  points_charged := 0;
  for item in select value from pg_catalog.jsonb_array_elements(p_items) loop
    raw_target := pg_catalog.btrim(item->>'target_id');
    if raw_target is null or pg_catalog.length(raw_target) > 128 then
      raise exception 'invalid watchlist target' using errcode = '22023';
    end if;
    uid := public.monitor_property_uid(raw_target);
    if uid is null then
      select public.monitor_property_uid(registry_unique_no) into uid
      from public.properties where id = raw_target;
    else
      raw_target := 'iros:' || uid;
    end if;
    if uid is null then raise exception 'invalid watchlist target' using errcode = '22023'; end if;
    if exists (select 1 from public.monitor_watch_subscriptions
               where user_id = actor and property_uid = uid) then continue; end if;
    insert into public.watchlists(user_id,target_id,memo,notify_channel,alert_plan,alert_paid_until)
    values(actor,raw_target,pg_catalog.left(coalesce(item->>'memo',''),120),'in_app',
      case when not has_free then 'free' else 'paid' end,
      case when not has_free then null else pg_catalog.transaction_timestamp() + interval '30 days' end)
    on conflict (user_id,target_id) do nothing;
    if found then
      added := added + 1;
      if has_free then points_charged := points_charged + 30; end if;
      has_free := true;
    end if;
  end loop;
  if points_charged > 0 then
    select coalesce(sum(delta),0) into available_points from public.point_ledger where user_id = actor;
    if available_points < points_charged then
      raise exception 'watchlist_points_insufficient' using errcode = 'P0001',
        detail = pg_catalog.jsonb_build_object('required', points_charged, 'available', available_points)::text;
    end if;
    insert into public.point_ledger(user_id,delta,reason,note)
    values(actor,-points_charged,'monitor_subscribe','추가 관심 물건 알림 30일');
  end if;
  return next;
end;
$$;

revoke all on function public.register_watchlist_items(jsonb) from public, anon, authenticated;
grant execute on function public.register_watchlist_items(jsonb) to authenticated;
-- Do not let signed-in clients bypass charging by inserting directly.
revoke insert on public.watchlists from anon, authenticated;
-- Do not allow updates to mutate a watch key into another property without registering it.
revoke update on public.watchlists from anon, authenticated;
grant update (memo, notify_channel) on public.watchlists to authenticated;
