-- Search the authorized catalog, not just the first browser page.
create function public.search_member_registry_catalog(p_query text, p_limit integer default 40)
returns table (
  id text, registry_unique_no text, address text, property_type text, building_name text,
  unit_name text, area_text text, structure text,
  document_id uuid, issued_at timestamptz, document_created_at timestamptz,
  uploaded_by_me boolean, has_pdf boolean
)
language sql stable security definer set search_path = ''
as $$
  with input as (
    select btrim(coalesce(p_query,'')) as search,
      public.monitor_property_uid(btrim(coalesce(p_query,''))) as property_uid
  )
  select p.id,p.registry_unique_no,p.address,p.property_type,p.building_name,p.unit_name,p.area_text,p.structure,
    latest.id,latest.issued_at,latest.created_at,
    latest.uploaded_by = auth.uid(),
    latest.uploaded_by = auth.uid() and latest.storage_path is not null
  from input cross join public.properties p
  join lateral (
    select d.id,d.issued_at,d.created_at,d.uploaded_by,d.storage_path
    from public.registry_documents d
    where d.property_id = p.id and d.status = 'published'
      and (d.uploaded_by = auth.uid() or (d.summary_shared_at is not null and d.uploaded_by is not null and d.pii_safe))
    order by d.issued_at desc nulls last,d.created_at desc,d.id desc limit 1
  ) latest on true
  where auth.uid() is not null and char_length(input.search) between 2 and 100
    and case when input.property_uid is not null then
      p.registry_unique_no = input.property_uid or p.id = 'iros:' || input.property_uid
      or p.registry_unique_no = replace(input.property_uid,'-','')
    else not exists (
      select 1 from regexp_split_to_table(lower(input.search), '[[:space:]]+') as word(term)
      where strpos(lower(concat_ws(' ',p.address,p.building_name,p.unit_name,p.registry_unique_no)), word.term) = 0
    ) end
  order by latest.issued_at desc nulls last, latest.created_at desc, p.id
  limit least(50, greatest(1, coalesce(p_limit,40)));
$$;
revoke execute on function public.search_member_registry_catalog(text, integer) from public, anon, authenticated;
grant execute on function public.search_member_registry_catalog(text, integer) to authenticated;

-- Keep only a small normalized purpose enum for manually observed alerts.
-- The existing RPC's moderation/lease behavior, owner entitlement guard and
-- caller permissions remain unchanged. Never persist pasted text as an alert.
create or replace function public.commit_manual_registry_check(
  p_property_uid text, p_revision bigint, p_checked_at timestamptz, p_status text,
  p_known_applications jsonb, p_events jsonb
)
returns table (outcome text, events_created bigint, notifications_created bigint)
language plpgsql security definer
set search_path = ''
as $$
declare
  snapshot public.monitor_states%rowtype;
  event_count bigint;
  notification_count bigint;
begin
  if not exists (select 1 from public.monitor_watch_subscriptions w where w.property_uid = p_property_uid) then
    return query select 'not_watched'::text, 0::bigint, 0::bigint;
    return;
  end if;

  insert into public.monitor_states (property_uid) values (p_property_uid) on conflict do nothing;
  select * into strict snapshot from public.monitor_states s where s.property_uid = p_property_uid for update;

  if snapshot.revision > 0 and p_checked_at < snapshot.last_attempt_at then
    return query select 'stale'::text, 0::bigint, 0::bigint;
    return;
  end if;
  if snapshot.revision <> p_revision then
    return query select 'conflict'::text, 0::bigint, 0::bigint;
    return;
  end if;

  with new_events as (
    insert into public.change_events (property_id, external_event_key, kind, provider, observed_at,
      registry_event_type, registry_details)
    select p_property_uid, 'iros-manual:' || event.event_key, event.kind, 'iros-manual', p_checked_at,
      case when event.kind = 'completed' then 'STATUS_CHANGED' else 'NEW_CASE' end,
      case when event.purpose_code in ('mortgage_registration','mortgage_cancellation','ownership_transfer','provisional_seizure')
        then jsonb_build_object('current', jsonb_build_object('purpose', case event.purpose_code
          when 'mortgage_registration' then '근저당권 설정'
          when 'mortgage_cancellation' then '근저당권 말소'
          when 'ownership_transfer' then '소유권 이전'
          when 'provisional_seizure' then '가압류'
        end))
      end
    from jsonb_to_recordset(p_events) as event(event_key text, kind text, purpose_code text)
    on conflict (property_id, external_event_key, kind) do nothing
    returning id, kind
  ), delivered as (
    insert into public.notifications (user_id, property_id, event_id, kind)
    select distinct w.user_id, p_property_uid, e.id, e.kind
    from new_events e
    join public.monitor_watch_subscriptions w on w.property_uid = p_property_uid
    on conflict (user_id, event_id) do nothing
    returning id
  )
  select (select count(*) from new_events), (select count(*) from delivered)
    into event_count, notification_count;

  update public.monitor_states s
  set revision = s.revision + 1,
      last_attempt_at = p_checked_at,
      last_success_at = case when p_status = 'ok' then p_checked_at when s.revision > 0 then s.last_success_at end,
      last_status = p_status,
      known_applications = case when p_status = 'ok' then p_known_applications
                                when s.revision > 0 then s.known_applications else '{}'::jsonb end,
      provider = 'iros-manual',
      updated_at = now()
  where s.property_uid = p_property_uid;

  return query select 'applied'::text, event_count, notification_count;
end;
$$;
