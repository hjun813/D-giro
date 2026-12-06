-- 0004: 본인 업로드 등기 문서 및 테스트 예시 PDF 삭제 정책

drop policy if exists "documents_owner_delete" on public.registry_documents;
create policy "documents_owner_delete" on public.registry_documents
  for delete to authenticated
  using (auth.uid() = uploaded_by);

drop policy if exists "properties_test_sample_delete" on public.properties;
create policy "properties_test_sample_delete" on public.properties
  for delete to authenticated
  using (
    id in (
      'iros:1146-2024-001001',
      'iros:1150-2024-001002',
      'iros:1156-2023-001003',
      'iros:1171-2024-001004',
      'iros:1168-2022-001005',
      'iros:1120-2023-001006',
      'iros:1144-2024-001007',
      'iros:1117-2024-001008',
      'iros:1147-2023-001009',
      'iros:1150-2024-001010'
    )
  );

drop policy if exists "point_ledger_owner_delete" on public.point_ledger;
create policy "point_ledger_owner_delete" on public.point_ledger
  for delete to authenticated
  using (auth.uid() = user_id);

drop policy if exists "registry_originals_owner_delete" on storage.objects;
create policy "registry_originals_owner_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'registry-originals' and (storage.foldername(name))[1] = auth.uid()::text);
