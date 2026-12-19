-- No default or unverified watch may enter the live queue. The worker intersects
-- operator-authorized private plans with eligible subscriptions; no names go to the DB.
create table public.registry_approved_batch_slots (
  kst_day date primary key
);
alter table public.registry_approved_batch_slots enable row level security;
revoke all on public.registry_approved_batch_slots from public,anon,authenticated;

create function public.claim_approved_registry_batch(p_allowed jsonb)
returns table(property_uid text,condition_key text)
language plpgsql security definer set search_path = '' as $$
declare
  kst timestamp := pg_catalog.clock_timestamp() at time zone 'Asia/Seoul';
begin
  if extract(isodow from kst)>5 or kst::time<time '18:30' or kst::time>=time '18:45' then return; end if;
  if p_allowed is null or jsonb_typeof(p_allowed)<>'array' then
    raise exception 'invalid approved batch keys';
  end if;
  if jsonb_array_length(p_allowed)>1000 then raise exception 'approved batch too large'; end if;

  -- One batch owns the day's limit across hosts, even after interruption.
  insert into public.registry_approved_batch_slots values(kst::date) on conflict do nothing;
  if not found then return; end if;

  return query
  select due.property_uid,due.condition_key from (
    select distinct a.property_uid,a.condition_key, h.last_attempt
    from jsonb_to_recordset(p_allowed) as a(property_uid text,condition_key text)
    left join lateral (
      select max(r.kst_day) as last_attempt
      from public.registry_approved_live_runs r
      where r.property_uid=a.property_uid and r.condition_key=a.condition_key
    ) h on true
    where a.property_uid ~ '^[0-9]{4}-[0-9]{4}-[0-9]{6}$' and a.condition_key ~ '^scope-[a-z0-9]{1,48}$'
      and h.last_attempt is distinct from kst::date
      and not exists (select 1 from public.registry_approved_live_holds x
        where x.property_uid=a.property_uid and x.condition_key=a.condition_key)
      and exists (select 1 from public.registry_collection_subscriptions s
        where s.property_uid=a.property_uid and s.condition_key=a.condition_key)
  ) due
  order by due.last_attempt nulls first, due.property_uid,due.condition_key;
end;
$$;
revoke all on function public.claim_approved_registry_batch(jsonb) from public,anon,authenticated;
grant execute on function public.claim_approved_registry_batch(jsonb) to service_role;
