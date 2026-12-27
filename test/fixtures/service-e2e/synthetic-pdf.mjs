// Tiny synthetic PDF for upload parser testing. The fixture uses a ToUnicode map
// and intentionally does not attempt to look like an official document.
export function syntheticRegistryPdf() {
  const lines = [
    'SYNTHETIC TEST ONLY',
    '[집합건물] 테스트특별시 모의동 99 모의아파트 제101동 제101호',
    '고유번호 9000-0000-000001',
    '발급일시 2025-12-01 10:15',
    '갑구 소유권에 관한 사항',
    '2025년 1월 1일 매매',
    '을구 소유권 이외의 권리',
    '채권최고액 금 50,000,000원',
  ];
  const chars = [...new Set(lines.join(''))];
  const code = char => (chars.indexOf(char) + 32).toString(16).padStart(2,'0');
  const mapping = chars.map(c => '<' + code(c) + '> <' + c.charCodeAt(0).toString(16).padStart(4,'0') + '>').join('\n');
  const cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Test) /Ordering (Unicode) /Supplement 0 >> def\n/CMapName /Synthetic def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n' + chars.length + ' beginbfchar\n' + mapping + '\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
  const contents = 'BT\n/F1 13 Tf\n50 780 Td\n' + lines.map((l,i)=> (i ? '0 -23 Td\n':'') + '<' + [...l].map(code).join('') + '> Tj').join('\n') + '\nET\n';
  const stream = data => '<< /Length ' + Buffer.byteLength(data) + ' >>\nstream\n' + data + 'endstream';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 5 0 R >>',
    stream(cmap),
    stream(contents),
  ];
  let output = '%PDF-1.4\n';
  const offsets = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(output));
    output += (i+1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = Buffer.byteLength(output);
  output += 'xref\n0 ' + (objects.length+1) + '\n0000000000 65535 f \n' +
    offsets.map(o => String(o).padStart(10,'0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length+1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(output,'ascii');
}
