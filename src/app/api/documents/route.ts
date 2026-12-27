import { createHash, randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { isTestSamplePropertyId } from '@/lib/demo-catalog';
import { hasRegistryShareAuthorization, registryDocumentTarget } from '@/lib/document-sharing';
import { extractPdfText } from '@/lib/pdf-extract';
import { parseKoreanRegistryText } from '@/lib/registry-parser';
import { getSupabaseConfig } from '@/lib/supabase/config';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server';
import { maxSampleBytes } from '@/lib/uploads';

export const runtime = 'nodejs';
const noCache = { headers: { 'Cache-Control': 'private, no-store' } };

export async function GET(request: NextRequest) {
  const { configured } = getSupabaseConfig();
  const supabase = configured ? await createSupabaseServerClient() : null;
  if (!supabase) return NextResponse.json({ configured: false, documents: [], properties: [] }, noCache);

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ configured: true, documents: [], properties: [] }, { ...noCache, status: 401 });

  const propertyId = request.nextUrl.searchParams.get('propertyId')?.trim() || null;
  let ownerQuery = supabase
    .from('registry_documents')
    .select('id, property_id, storage_path, status, issued_at, owner_masked, ownership_cause, mortgage_amount, creditor, rank_label, reflected_event_id, created_at')
    .eq('uploaded_by', user.id)
    .eq('status', 'published')
    .order('issued_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false }).limit(300);
  let propertyQuery = supabase
    .from('properties')
    .select('id, pnu, registry_unique_no, location_name, address, property_type, building_name, unit_name, area_text, structure')
    .order('created_at', { ascending: false }).limit(300);
  if (propertyId) {
    ownerQuery = ownerQuery.eq('property_id', propertyId);
    propertyQuery = propertyQuery.eq('id', propertyId);
  }

  const [shared, own, properties] = await Promise.all([
    supabase.rpc('list_shared_registry_summaries', { p_property_id: propertyId }),
    ownerQuery,
    propertyQuery,
  ]);
  if (shared.error || own.error || properties.error) {
    return NextResponse.json(
      { configured: true, documents: [], properties: [], error: '등기 요약을 불러오지 못했어요.' },
      { ...noCache, status: 503 },
    );
  }

  // Do not send storage paths or document fingerprints, even for the owner.
  const summaries = (shared.data || []).map((row) => ({
    id: row.id,
    property_id: row.property_id,
    issued_at: row.issued_at,
    created_at: row.created_at,
    status: 'published',
    has_pdf: false,
    uploaded_by_me: false,
  }));
  const originals = (own.data || []).map(({ storage_path, ...row }) => ({
    ...row, has_pdf: Boolean(storage_path), uploaded_by_me: true,
  }));
  const documents = [...new Map([...summaries, ...originals].map((row) => [row.id, row])).values()]
    .sort((a, b) => Date.parse(b.issued_at || b.created_at) - Date.parse(a.issued_at || a.created_at))
    .slice(0, 300);
  return NextResponse.json({ configured: true, documents, properties: properties.data || [] }, noCache);
}

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ message: 'Supabase 연결 설정이 필요합니다.' }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ message: '등기 요약을 공유하려면 로그인해 주세요.' }, { status: 401 });

  const admin = createSupabaseAdminClient();
  if (!admin) return NextResponse.json({ message: '안전한 등기 공유 저장소가 설정되지 않았어요.' }, { status: 503 });

  try {
    const formData = await request.formData();
    if (!hasRegistryShareAuthorization(formData, 'shareScope')) {
      return NextResponse.json({ message: '공유 권한과 개인정보를 확인하고 요약 공유에 동의해 주세요.' }, { status: 422 });
    }
    const file = formData.get('file');
    const requestedPropertyId = String(formData.get('propertyId') || '').trim();
    if (!(file instanceof File) || file.size === 0 || !/\.pdf$/i.test(file.name)) {
      return NextResponse.json({ message: '등록할 PDF 파일을 선택해 주세요.' }, { status: 400 });
    }
    if (file.size > maxSampleBytes) {
      return NextResponse.json({ message: '5 MB 이하의 PDF 파일을 선택해 주세요.' }, { status: 400 });
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (Buffer.from(bytes.subarray(0, 4)).toString() !== '%PDF') {
      return NextResponse.json({ message: '올바른 PDF 파일이 아니에요.' }, { status: 400 });
    }
    // Extracting text can detach the PDF input buffer.
    const uploadBuffer = Buffer.from(bytes);
    const fileSha256 = createHash('sha256').update(uploadBuffer).digest('hex');
    const rawText = await extractPdfText(bytes);
    const parsed = parseKoreanRegistryText(rawText);
    if (!rawText.trim() || !parsed.issuedAt || !Number.isFinite(Date.parse(parsed.issuedAt)) || Date.parse(parsed.issuedAt) > Date.now()) {
      return NextResponse.json({ status: 'unreadable', message: 'PDF 내용이나 발급일을 확인하지 못했어요.' }, { status: 422 });
    }
    if (parsed.exposedRrnCount > 0) {
      return NextResponse.json(
        { status: 'pii_blocked', message: '주민등록번호 13자리가 노출된 파일은 등록할 수 없어요.' },
        { status: 422 },
      );
    }
    const canonicalId = registryDocumentTarget(parsed.registryUniqueNo, requestedPropertyId);
    if (!canonicalId || !parsed.address) {
      return NextResponse.json(
        { status: 'unreadable', message: 'PDF의 주소·부동산 고유번호를 확인하고 선택한 물건과 일치하는지 확인해 주세요.' },
        { status: 422 },
      );
    }

    if (isTestSamplePropertyId(canonicalId)) {
      return NextResponse.json({ message: '예시 PDF는 서비스에 공유하거나 포인트로 적립할 수 없어요.' }, { status: 422 });
    }

    // Preserve existing legacy/PNU primary keys and document/watchlist references.
    // Resolve only exact registry-number matches, never an address or a client-supplied alias.
    const { data: matches, error: matchError } = await admin.from('properties')
      .select('id, registry_unique_no')
      .in('registry_unique_no', [parsed.registryUniqueNo!, parsed.registryUniqueNo!.replaceAll('-', '')])
      .limit(2);
    if (matchError) throw new Error('property identity lookup failed');
    if ((matches?.length || 0) > 1) throw new Error('ambiguous existing registry identity');
    const propertyId = matches?.[0]?.id || canonicalId;
    if (isTestSamplePropertyId(propertyId)) throw new Error('test property identity');

    // Heal an orphaned document's property row before returning a duplicate.
    // Do not overwrite an existing property's metadata or change its primary key.
    const { error: propertyError } = matches?.length ? { error: null } : await admin.from('properties').upsert({
      id: propertyId,
      registry_unique_no: parsed.registryUniqueNo,
      location_name: parsed.buildingName || '등록 부동산',
      address: parsed.address,
      property_type: parsed.propertyType,
      building_name: parsed.buildingName || '등기 대상',
      unit_name: parsed.unitName || null,
      area_text: parsed.areaText || null,
      structure: parsed.structure || null,
    }, { onConflict: 'id', ignoreDuplicates: true });
    if (propertyError) throw new Error('property save failed');

    const { data: saved, error: savedError } = await admin.from('properties')
      .select('id, registry_unique_no').eq('id', propertyId).limit(1);
    if (savedError || saved?.length !== 1 ||
      saved[0].registry_unique_no?.replaceAll('-', '') !== parsed.registryUniqueNo!.replaceAll('-', '')) {
      throw new Error('property identity conflict');
    }

    // A duplicate check never discloses another uploader or the original file.
    // An older (unconsented) upload does not count as a published summary.
    const base = () => admin.from('registry_documents')
      .select('id, issued_at')
      .eq('property_id', propertyId).eq('status', 'published')
      .not('summary_shared_at', 'is', null).eq('pii_safe', true);
    const existing = await base().eq('file_sha256', fileSha256).limit(1);
    if (existing.error) throw new Error('summary schema unavailable');
    if (existing.data?.length) {
      return NextResponse.json({ status: 'duplicate', propertyId, pointsAwarded: 0, message: '이미 공유된 등기 요약이에요.' }, noCache);
    }

    const storagePath = `${user.id}/${randomUUID()}.pdf`;
    const { error: uploadError } = await admin.storage.from('registry-originals').upload(storagePath, uploadBuffer, {
      contentType: 'application/pdf',
      upsert: false,
    });
    if (uploadError) throw new Error('original storage failed');

    const { data: publication, error: insertError } = await admin.rpc('publish_registry_summary', {
      p_document: {
        property_id: propertyId,
        uploaded_by: user.id,
        file_sha256: fileSha256,
        storage_path: storagePath,
        pii_safe: true,
        issued_at: parsed.issuedAt,
        owner_masked: parsed.ownerMasked,
        ownership_cause: parsed.ownershipCause || null,
        mortgage_amount: parsed.mortgageAmount,
        creditor: parsed.creditor || null,
        rank_label: parsed.rankLabel || null,
      },
    });
    const inserted = publication?.document;
    if (insertError || !inserted) {
      // Only remove the object on a definitive database rejection. A gateway
      // timeout can hide an already-committed publication.
      if (insertError?.code === '23505' || insertError?.code === '22023' || insertError?.code === '23503') {
        await admin.storage.from('registry-originals').remove([storagePath]).catch(() => {});
      }
      if (insertError?.code === '23505') return NextResponse.json({
        status: 'duplicate', propertyId, pointsAwarded: 0, message: '이미 공유된 등기 요약이에요.',
      }, noCache);
      throw new Error('summary save failed');
    }

    const pointsAwarded = Number(publication.pointsAwarded) || 0;
    return NextResponse.json({
      status: 'published', propertyId, parsed,
      document: { ...inserted, has_pdf: true, uploaded_by_me: true },
      isLatestForProperty: pointsAwarded > 0, pointsAwarded,
    }, { ...noCache, status: 201 });
  } catch {
    // Never expose parser diagnostics, customer data or storage object names.
    console.error('Registry summary upload failed');
    return NextResponse.json({ message: '등기 요약을 등록하지 못했어요. 잠시 뒤 다시 시도해 주세요.' }, { status: 500 });
  }
}
