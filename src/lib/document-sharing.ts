/** Scope is explicit; absence, a truthy alternative or a duplicated multipart field is denied. */
export const REGISTRY_SHARE_MODE = 'authorized-registry-summary-v1';

export function hasRegistryShareAuthorization(form: FormData, field: 'previewScope' | 'shareScope') {
  const values = form.getAll(field);
  return values.length === 1 && values[0] === REGISTRY_SHARE_MODE;
}

/** A caller-supplied target is never used to replace the document's actual registry identifier. */
export function registryDocumentTarget(registryUniqueNo: string | null, requestedPropertyId = '') {
  if (!registryUniqueNo || !/^\d{4}-\d{4}-\d{6}$/.test(registryUniqueNo)) return null;
  const propertyId = `iros:${registryUniqueNo}`;
  return requestedPropertyId && requestedPropertyId !== propertyId ? null : propertyId;
}

/** Even a malformed database row must not sign a storage path outside the owner's PDF namespace. */
export function canReadRegistryOriginal(input: { uploaded_by: string | null; storage_path: string | null }, userId: string) {
  if (input.uploaded_by !== userId || !input.storage_path || !/^[0-9a-f-]{36}$/i.test(userId)) return false;
  const [folder, name, ...extra] = input.storage_path.split('/');
  return folder === userId && extra.length === 0
    && /^(?:[0-9a-f]{64}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.pdf$/i.test(name);
}
