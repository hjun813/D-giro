-- Member-only inbox projection. Never return source text, owners or case identifiers.
create index if not exists registry_inbox_member_cursor
  on public.notifications (user_id, created_at desc, id desc) where not registry_mock;

create function public.registry_member_inbox(
  p_before_at timestamptz default null, p_before_id uuid default null, p_limit integer default 51
)
returns table (
  id uuid, property_id text, kind text, read boolean, created_at timestamptz,
  event_type text, purpose_code text, observed_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select n.id, n.property_id, n.kind, n.read, n.created_at,
    case
      when e.registry_event_type in ('NEW_CASE', 'STATUS_CHANGED', 'PURPOSE_CHANGED') then e.registry_event_type
      when n.kind = 'completed' then 'STATUS_CHANGED'
      else 'NEW_CASE'
    end,
    case regexp_replace(coalesce(e.registry_details #>> '{current,purpose}', ''), '[[:space:]]+', '', 'g')
      when '근저당권설정' then 'mortgage_registration'
      when '근저당권말소' then 'mortgage_cancellation'
      when '소유권이전' then 'ownership_transfer'
      when '가압류' then 'provisional_seizure'
      else null
    end,
    e.observed_at
  from public.notifications n
  left join public.change_events e on e.id = n.event_id and e.property_id = n.property_id
  where n.user_id = auth.uid()
    and not n.registry_mock
    and ((p_before_at is null and p_before_id is null) or
         (p_before_at is not null and p_before_id is not null and
          (n.created_at, n.id) < (p_before_at, p_before_id)))
  order by n.created_at desc, n.id desc
  limit least(101, greatest(1, coalesce(p_limit, 51)));
$$;

revoke execute on function public.registry_member_inbox(timestamptz, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.registry_member_inbox(timestamptz, uuid, integer) to authenticated;
