-- Storage upload is staged by the server. The subsequent DB publication and
-- its points reward commit together; failures let the server remove the staged original.
create function public.publish_registry_summary(p_document jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  input public.registry_documents%rowtype;
  saved public.registry_documents%rowtype;
  reward integer;
begin
  select * into input from pg_catalog.jsonb_populate_record(null::public.registry_documents, p_document);
  if input.uploaded_by is null or input.issued_at is null or input.issued_at > pg_catalog.transaction_timestamp()
    or input.pii_safe is distinct from true or input.file_sha256 is null or input.file_sha256 !~ '^[a-f0-9]{64}$'
    or input.storage_path is null
    or input.storage_path !~ ('^' || input.uploaded_by::text || '/[a-f0-9-]{36}[.]pdf$')
    or public.monitor_property_uid(input.property_id) is null then
    raise exception 'invalid registry publication' using errcode = '22023';
  end if;
  insert into public.registry_documents
    (property_id, uploaded_by, file_sha256, storage_path, status, summary_shared_at,
     pii_safe, issued_at, owner_masked, ownership_cause, mortgage_amount, creditor, rank_label)
  values
    (input.property_id,input.uploaded_by,input.file_sha256,input.storage_path,'published',pg_catalog.transaction_timestamp(),
     true,input.issued_at,input.owner_masked,input.ownership_cause,input.mortgage_amount,input.creditor,input.rank_label)
  returning * into saved;
  reward := public.reward_registry_summary(saved.id);
  return pg_catalog.jsonb_build_object('document',pg_catalog.to_jsonb(saved) - 'storage_path' - 'file_sha256' - 'original_filename',
    'pointsAwarded', reward);
end;
$$;
revoke execute on function public.publish_registry_summary(jsonb) from public, anon, authenticated;
grant execute on function public.publish_registry_summary(jsonb) to service_role;
