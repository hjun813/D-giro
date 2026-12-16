-- Store original PDFs privately. Only consented, allowlisted excerpts are shared.
-- Existing uploads are not assumed to have consented to this policy.
alter table public.registry_documents add column summary_shared_at timestamptz;
-- These fixed synthetic examples may be used for local previews, never earned/posted.
alter table public.registry_documents add constraint no_shared_registry_demo_check
  check (summary_shared_at is null or property_id not in (
    'iros:1146-2024-001001', 'iros:1150-2024-001002', 'iros:1156-2023-001003',
    'iros:1171-2024-001004', 'iros:1168-2022-001005', 'iros:1120-2023-001006',
    'iros:1144-2024-001007', 'iros:1147-2023-001008', 'iros:1117-2024-001009',
    'iros:1150-2024-001010'
  ));
alter table public.registry_documents alter column status set default 'review';

drop policy if exists "documents_published_read" on public.registry_documents;
create policy "documents_owner_read" on public.registry_documents
  for select to authenticated using (auth.uid() = uploaded_by);
drop policy if exists "documents_auth_insert" on public.registry_documents;
revoke insert, update on public.registry_documents from public, anon, authenticated;
grant insert, select on public.registry_documents to service_role;

-- Supplying a storage object name is never enough to read another member's PDF.
update storage.buckets set public = false where id = 'registry-originals';
drop policy if exists "registry_originals_published_select" on storage.objects;
drop policy if exists "registry_originals_owner_insert" on storage.objects;

-- Return only fields needed to see an approved excerpt. No user identity,
-- signatures, object keys, document hashes, creditor or owner names leave the owner view.
create function public.list_shared_registry_summaries(p_property_id text default null)
returns table (
  id uuid, property_id text, issued_at timestamptz, created_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select d.id, d.property_id, d.issued_at, d.created_at
  from public.registry_documents d
  where (select auth.uid()) is not null and d.status = 'published'
    and d.summary_shared_at is not null and d.uploaded_by is not null and d.pii_safe
    and (p_property_id is null or d.property_id = p_property_id)
  order by d.issued_at desc nulls last, d.created_at desc, d.id
  limit 300;
$$;
revoke all on function public.list_shared_registry_summaries(text) from public, anon;
grant execute on function public.list_shared_registry_summaries(text) to authenticated;

create function public.visible_registry_property(p_property_id text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.registry_documents d where d.property_id = p_property_id
    and (d.uploaded_by = (select auth.uid()) or (
      d.status = 'published' and d.summary_shared_at is not null
      and d.uploaded_by is not null and d.pii_safe
    ))
  );
$$;
revoke all on function public.visible_registry_property(text) from public, anon;
grant execute on function public.visible_registry_property(text) to authenticated;

drop policy if exists "properties_public_read" on public.properties;
create policy "properties_permitted_document_read" on public.properties
  for select to authenticated using (public.visible_registry_property(id));
drop policy if exists "properties_auth_insert" on public.properties;
drop policy if exists "properties_auth_update" on public.properties;
drop policy if exists "properties_test_sample_delete" on public.properties;
revoke insert, update, delete on public.properties from public, anon, authenticated;
grant insert, select, update on public.properties to service_role;

create unique index registry_one_shared_summary_per_file
  on public.registry_documents(property_id, file_sha256)
  where status = 'published' and summary_shared_at is not null and pii_safe;

-- Only audited server procedures may issue or spend points.
drop policy if exists "point_ledger_owner_insert" on public.point_ledger;
drop policy if exists "point_ledger_owner_delete" on public.point_ledger;
revoke insert, update, delete on public.point_ledger from public, anon, authenticated;

create function public.open_shared_registry_summary(p_document_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  doc public.registry_documents%rowtype;
  local_day date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  daily_used integer;
  points_cost integer := 0;
  wallet bigint;
begin
  if actor is null then return jsonb_build_object('outcome', 'unauthenticated'); end if;
  select * into doc from public.registry_documents d
  where d.id = p_document_id and d.status = 'published' and d.summary_shared_at is not null
    and d.uploaded_by is not null and d.pii_safe;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('points-wallet:' || actor::text, 0));
  select count(distinct l.ref_id)::integer into daily_used
  from public.point_ledger l where l.user_id = actor and l.reason = 'document_view'
    and l.created_at >= local_day::timestamp at time zone 'Asia/Seoul'
    and l.created_at < (local_day + 1)::timestamp at time zone 'Asia/Seoul';
  if doc.uploaded_by <> actor and not exists (
    select 1 from public.point_ledger l
    where l.user_id = actor and l.reason = 'document_view' and l.ref_id = doc.id::text
  ) then
    if daily_used >= 10 then
      points_cost := 10;
      select coalesce(sum(l.delta), 0) into wallet from public.point_ledger l where l.user_id = actor;
      if wallet < points_cost then return jsonb_build_object('outcome', 'insufficient_points'); end if;
    end if;
    insert into public.point_ledger(user_id, delta, reason, ref_id, note)
      values (actor, -points_cost, 'document_view', doc.id::text, '공유 등기 요약 열람');
    daily_used := daily_used + 1;
  end if;
  return jsonb_build_object('outcome', 'ok', 'issuedAt', doc.issued_at,
    'ownershipCause', doc.ownership_cause, 'mortgageAmount', doc.mortgage_amount,
    'rankLabel', doc.rank_label, 'pointsCharged', points_cost, 'dailyViewsUsed', daily_used, 'dailyFreeViews', 10);
end;
$$;
revoke all on function public.open_shared_registry_summary(uuid) from public, anon;
grant execute on function public.open_shared_registry_summary(uuid) to authenticated;

-- Retain reward high water even after an owner withdraws a shared summary.
create table public.registry_summary_reward_state (
  property_id text primary key,
  latest_issued_at timestamptz not null
);
alter table public.registry_summary_reward_state enable row level security;
revoke all on public.registry_summary_reward_state from public, anon, authenticated;
insert into public.registry_summary_reward_state (property_id, latest_issued_at)
select property_id, max(issued_at) from public.registry_documents
where status = 'published' and issued_at is not null and issued_at <= now() group by property_id;

create function public.reward_registry_summary(p_document_id uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  doc public.registry_documents%rowtype;
  before_at timestamptz;
begin
  select * into doc from public.registry_documents d where d.id = p_document_id
    and d.status = 'published' and d.summary_shared_at is not null and d.pii_safe
    and d.uploaded_by is not null and d.issued_at is not null and d.issued_at <= now();
  if not found then return 0; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('registry-reward:' || doc.property_id, 0));
  select latest_issued_at into before_at from public.registry_summary_reward_state where property_id = doc.property_id;
  if before_at >= doc.issued_at then return 0; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('points-wallet:' || doc.uploaded_by::text, 0));
  insert into public.registry_summary_reward_state(property_id, latest_issued_at) values(doc.property_id, doc.issued_at)
    on conflict(property_id) do update set latest_issued_at = excluded.latest_issued_at;
  insert into public.point_ledger(user_id, delta, reason, ref_id, note)
    values(doc.uploaded_by, 100, 'upload_reward', doc.id::text, '최신 등기 요약 공유');
  return 100;
end;
$$;
revoke all on function public.reward_registry_summary(uuid) from public, anon, authenticated;
grant execute on function public.reward_registry_summary(uuid) to service_role;
