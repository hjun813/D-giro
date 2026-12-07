import { extractText, getDocumentProxy } from 'unpdf';

export async function extractPdfText(buffer: Uint8Array): Promise<string> {
  // pdf.js(getDocumentProxy)는 전달된 Uint8Array의 ArrayBuffer를 detach(0바이트화)하므로
  // 반드시 복사본을 전달해 원본 업로드 버퍼가 손상되지 않도록 보호한다.
  const copy = new Uint8Array(buffer);
  const pdf = await getDocumentProxy(copy);
  try {
    const { text } = await extractText(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join('\n') : String(text || '');
  } finally {
    const disposable = pdf as unknown as { destroy?: () => Promise<void> };
    if (typeof disposable.destroy === 'function') {
      await disposable.destroy();
    }
  }
}
