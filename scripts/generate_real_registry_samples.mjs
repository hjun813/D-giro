import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'samples');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const BROWSER = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!BROWSER) {
  throw new Error('Chrome 또는 Edge 브라우저를 찾지 못했습니다.');
}

const SAMPLES = [
  {
    file: 'real-01.pdf',
    uniqueNo: '1146-2024-001001',
    type: '집합건물',
    fullAddress: '서울특별시 강남구 역삼동 858 테헤란오피스텔 제101동 제12층 제1201호',
    roadAddress: '서울특별시 강남구 강남대로 396',
    structure: '철근콘크리트구조',
    area: '48.20㎡',
    floorInfo: '철근콘크리트구조 평스라브지붕 15층 업무시설',
    owner: '주식회사 테헤란자산',
    ownerId: '110111-*******',
    ownerAddr: '서울특별시 강남구 테헤란로 152',
    causeDate: '2023년8월10일',
    cause: '매매',
    receiptDate: '2023년8월10일 제142810호',
    gapExtra: [],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2023년8월10일 제142811호',
        cause: '2023년8월10일 설정계약',
        detail: '채권최고액 금320,000,000원<br>채무자 주식회사 테헤란자산<br>근저당권자 주식회사 신한은행 서울특별시 중구 세종대로9길 20',
      },
    ],
    issuedAt: '2026년 11월 24일 10시 15분 22초',
  },
  {
    file: 'real-02.pdf',
    uniqueNo: '1150-2024-001002',
    type: '집합건물',
    fullAddress: '서울특별시 서초구 반포동 115-5 반포리버아파트 제105동 제15층 제1503호',
    roadAddress: '서울특별시 서초구 신반포로11길 40',
    structure: '철근콘크리트구조',
    area: '84.98㎡',
    floorInfo: '철근콘크리트구조 평지붕 28층 공동주택(아파트)',
    owner: '김민수',
    ownerId: '850412-*******',
    ownerAddr: '서울특별시 서초구 신반포로11길 40, 105동 1503호',
    causeDate: '2024년5월3일',
    cause: '매매',
    receiptDate: '2024년5월3일 제88412호',
    gapExtra: [],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2024년5월3일 제88413호',
        cause: '2024년5월3일 설정계약',
        detail: '채권최고액 금650,000,000원<br>채무자 김민수<br>근저당권자 주식회사 국민은행 서울특별시 영등포구 국제금융로8길 26',
      },
    ],
    issuedAt: '2026년 11월 25일 14시 30분 05초',
  },
  {
    file: 'real-03.pdf',
    uniqueNo: '1156-2023-001003',
    type: '집합건물',
    fullAddress: '서울특별시 영등포구 여의도동 2 여의도금융오피스 제A동 제14층 제1402호',
    roadAddress: '서울특별시 영등포구 여의공원로 68',
    structure: '철골철근콘크리트구조',
    area: '105.20㎡',
    floorInfo: '철골철근콘크리트구조 22층 업무시설',
    owner: '여의도인베스트 주식회사',
    ownerId: '110111-*******',
    ownerAddr: '서울특별시 영등포구 여의대로 108',
    causeDate: '2023년6월30일',
    cause: '매매',
    receiptDate: '2023년6월30일 제112045호',
    gapExtra: [],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2023년6월30일 제112046호',
        cause: '2023년6월30일 설정계약',
        detail: '채권최고액 금620,000,000원<br>채무자 여의도인베스트 주식회사<br>근저당권자 주식회사 신한은행 서울특별시 중구 세종대로9길 20',
      },
    ],
    issuedAt: '2026년 11월 23일 09시 10분 41초',
  },
  {
    file: 'real-04.pdf',
    uniqueNo: '1171-2024-001004',
    type: '집합건물',
    fullAddress: '서울특별시 송파구 신천동 29 잠실시그니처 제201동 제21층 제2104호',
    roadAddress: '서울특별시 송파구 올림픽로 300',
    structure: '철근콘크리트구조',
    area: '98.40㎡',
    floorInfo: '철근콘크리트구조 35층 주상복합',
    owner: '박서연',
    ownerId: '910820-*******',
    ownerAddr: '서울특별시 송파구 올림픽로 300, 201동 2104호',
    causeDate: '2023년11월20일',
    cause: '분양',
    receiptDate: '2023년11월20일 제204118호',
    gapExtra: [],
    eulRecords: [],
    issuedAt: '2026년 11월 22일 16시 40분 12초',
  },
  {
    file: 'real-05.pdf',
    uniqueNo: '1168-2022-001005',
    type: '건물',
    fullAddress: '서울특별시 강남구 삼성동 159 삼성업무빌딩',
    roadAddress: '서울특별시 강남구 영동대로 513',
    structure: '철골철근콘크리트구조',
    area: '2450.00㎡',
    floorInfo: '철골철근콘크리트구조 평지붕 8층 업무시설 및 근린생활시설',
    owner: '삼성자산운용 주식회사',
    ownerId: '110111-*******',
    ownerAddr: '서울특별시 서초구 서초대로74길 11',
    causeDate: '2022년3월22일',
    cause: '매매',
    receiptDate: '2022년3월22일 제54120호',
    gapExtra: [],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2022년3월22일 제54121호',
        cause: '2022년3월22일 설정계약',
        detail: '채권최고액 금1,200,000,000원<br>채무자 삼성자산운용 주식회사<br>근저당권자 한국산업은행 서울특별시 영등포구 은행로 14',
      },
      {
        rank: '2',
        purpose: '근저당권설정',
        receipt: '2024년1월15일 제11024호',
        cause: '2024년1월15일 설정계약',
        detail: '채권최고액 금1,850,000,000원<br>채무자 삼성자산운용 주식회사<br>근저당권자 주식회사 하나은행 서울특별시 중구 을지로 35',
      },
    ],
    issuedAt: '2026년 11월 20일 11시 05분 33초',
  },
  {
    file: 'real-06.pdf',
    uniqueNo: '1120-2023-001006',
    type: '건물',
    fullAddress: '서울특별시 성동구 성수동2가 300-1 성수리모델링빌딩',
    roadAddress: '서울특별시 성동구 아차산로 100',
    structure: '철근콘크리트구조',
    area: '530.40㎡',
    floorInfo: '철근콘크리트구조 4층 근린생활시설',
    owner: '주식회사 한국자산신탁',
    ownerId: '110111-*******',
    ownerAddr: '서울특별시 강남구 테헤란로 306',
    causeDate: '2023년7월19일',
    cause: '신탁',
    receiptDate: '2023년7월19일 제99310호',
    gapExtra: [
      {
        rank: '2',
        purpose: '소유권이전 및 신탁',
        receipt: '2023년7월19일 제99311호',
        cause: '2023년7월19일 신탁계약',
        detail: '수탁자 주식회사 한국자산신탁 (신탁원부 제2023-418호)',
      },
    ],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2023년7월19일 제99312호',
        cause: '2023년7월19일 설정계약',
        detail: '채권최고액 금1,120,000,000원<br>채무자 성수디벨롭먼트 주식회사<br>근저당권자 주식회사 우리은행 서울특별시 중구 소공로 51',
      },
    ],
    issuedAt: '2026년 11월 21일 15시 20분 08초',
  },
  {
    file: 'real-07.pdf',
    uniqueNo: '1144-2024-001007',
    type: '집합건물',
    fullAddress: '서울특별시 마포구 공덕동 256 공덕파크뷰 제102동 제11층 제1102호',
    roadAddress: '서울특별시 마포구 마포대로 92',
    structure: '철근콘크리트구조',
    area: '59.95㎡',
    floorInfo: '철근콘크리트구조 20층 공동주택(아파트)',
    owner: '이지영',
    ownerId: '880215-*******',
    ownerAddr: '서울특별시 마포구 마포대로 92, 102동 1102호',
    causeDate: '2024년3월14일',
    cause: '매매',
    receiptDate: '2024년3월14일 제41205호',
    gapExtra: [
      {
        rank: '2',
        purpose: '가압류',
        receipt: '2026년10월02일 제167220호',
        cause: '2026년10월01일 서울서부지방법원 가압류결정(2026카단10234)',
        detail: '청구금액 금85,000,000원<br>채권자 주식회사 서울캐피탈',
      },
    ],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2024년3월14일 제41206호',
        cause: '2024년3월14일 설정계약',
        detail: '채권최고액 금290,000,000원<br>채무자 이지영<br>근저당권자 주식회사 신한은행 서울특별시 중구 세종대로9길 20',
      },
    ],
    issuedAt: '2026년 11월 25일 09시 50분 19초',
  },
  {
    file: 'real-08.pdf',
    uniqueNo: '1117-2024-001008',
    type: '집합건물',
    fullAddress: '서울특별시 용산구 한강로3가 40-999 용산센트럴파크 제103동 제16층 제1602호',
    roadAddress: '서울특별시 용산구 한강대로23길 55',
    structure: '철근콘크리트구조',
    area: '92.30㎡',
    floorInfo: '철근콘크리트구조 32층 주상복합',
    owner: '용산프라퍼티 주식회사',
    ownerId: '110111-*******',
    ownerAddr: '서울특별시 용산구 한강대로 92',
    causeDate: '2023년10월12일',
    cause: '매매',
    receiptDate: '2023년10월12일 제178540호',
    gapExtra: [],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2023년10월12일 제178541호',
        cause: '2023년10월12일 설정계약',
        detail: '채권최고액 금720,000,000원<br>채무자 용산프라퍼티 주식회사<br>근저당권자 주식회사 국민은행 서울특별시 영등포구 국제금융로8길 26',
      },
    ],
    issuedAt: '2026년 11월 19일 13시 10분 50초',
  },
  {
    file: 'real-09.pdf',
    uniqueNo: '1147-2023-001009',
    type: '토지',
    fullAddress: '서울특별시 양천구 목동 916',
    roadAddress: '서울특별시 양천구 목동서로 159-2',
    structure: '대지',
    area: '360.50㎡',
    floorInfo: '지목: 대 · 제2종일반주거지역',
    owner: '최현우',
    ownerId: '790703-*******',
    ownerAddr: '서울특별시 양천구 목동동로 293',
    causeDate: '2022년12월19일',
    cause: '매매',
    receiptDate: '2022년12월19일 제221034호',
    gapExtra: [],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2022년12월19일 제221035호',
        cause: '2022년12월19일 설정계약',
        detail: '채권최고액 금480,000,000원<br>채무자 최현우<br>근저당권자 주식회사 하나은행 서울특별시 중구 을지로 35',
      },
    ],
    issuedAt: '2026년 11월 18일 17시 00분 11초',
  },
  {
    file: 'real-10.pdf',
    uniqueNo: '1150-2024-001010',
    type: '집합건물',
    fullAddress: '서울특별시 강서구 마곡동 812 마곡테크타워 제101동 제10층 제1004호',
    roadAddress: '서울특별시 강서구 마곡동로 161',
    structure: '철근콘크리트구조',
    area: '76.50㎡',
    floorInfo: '철근콘크리트구조 14층 지식산업센터',
    owner: '마곡바이오 주식회사',
    ownerId: '110111-*******',
    ownerAddr: '서울특별시 강서구 마곡중앙로 161-8',
    causeDate: '2023년6월15일',
    cause: '분양',
    receiptDate: '2023년6월15일 제101980호',
    gapExtra: [],
    eulRecords: [
      {
        rank: '1',
        purpose: '근저당권설정',
        receipt: '2023년6월15일 제101981호',
        cause: '2023년6월15일 설정계약',
        detail: '채권최고액 금390,000,000원<br>채무자 마곡바이오 주식회사<br>근저당권자 중소기업은행 서울특별시 중구 을지로 79',
      },
      {
        rank: '2',
        purpose: '주택임차권(임차권등기명령)',
        receipt: '2026년09월12일 제153002호',
        cause: '2026년09월10일 서울남부지방법원 임차권등기명령(2026카임4412)',
        detail: '임차보증금 금180,000,000원<br>임차권등기 권리자 정*훈',
      },
    ],
    issuedAt: '2026년 11월 24일 11시 45분 00초',
  },
];

function renderHtml(s) {
  const titleSectionName =
    s.type === '집합건물'
      ? '【 표 제 부 】 (전유부분의 건물의 표시)'
      : s.type === '건물'
        ? '【 표 제 부 】 (건물의 표시)'
        : '【 표 제 부 】 (토지의 표시)';

  const gapExtraRows = s.gapExtra
    .map(
      (r) => `
      <tr>
        <td class="center">${r.rank}</td>
        <td>${r.purpose}</td>
        <td>${r.receipt}</td>
        <td>${r.cause}</td>
        <td>${r.detail}</td>
      </tr>`,
    )
    .join('');

  const eulRows =
    s.eulRecords.length === 0
      ? `<tr><td colspan="5" class="center empty-row">-- 기록사항 없음 --</td></tr>`
      : s.eulRecords
          .map(
            (r) => `
      <tr>
        <td class="center">${r.rank}</td>
        <td>${r.purpose}</td>
        <td>${r.receipt}</td>
        <td>${r.cause}</td>
        <td>${r.detail}</td>
      </tr>`,
          )
          .join('');

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4; margin: 14mm 12mm; }
  body {
    font-family: 'Malgun Gothic', '맑은 고딕', sans-serif;
    color: #111;
    font-size: 10.5px;
    line-height: 1.45;
    margin: 0;
  }
  .watermark {
    position: fixed;
    top: 42%;
    left: 50%;
    transform: translate(-50%, -50%) rotate(-24deg);
    font-size: 46px;
    font-weight: 700;
    color: rgba(180, 30, 30, 0.08);
    white-space: nowrap;
    pointer-events: none;
    z-index: 0;
  }
  .doc {
    position: relative;
    z-index: 1;
    border: 1.5px solid #222;
    padding: 14px 16px;
  }
  .top-meta {
    display: flex;
    justify-content: space-between;
    font-size: 9.5px;
    color: #444;
    margin-bottom: 6px;
  }
  .title {
    text-align: center;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: 3px;
    margin: 4px 0 2px;
  }
  .subtitle {
    text-align: center;
    font-size: 11px;
    color: #333;
    margin-bottom: 12px;
  }
  .header-box {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    border-top: 2px solid #111;
    border-bottom: 1px solid #111;
    padding: 7px 6px;
    margin-bottom: 12px;
    background: #fafafa;
  }
  .header-addr {
    font-size: 12px;
    font-weight: 700;
  }
  .header-unique {
    font-size: 11px;
    font-weight: 700;
    white-space: nowrap;
    margin-left: 12px;
  }
  .sec-title {
    font-size: 11.5px;
    font-weight: 700;
    margin: 12px 0 5px;
    padding-left: 4px;
    border-left: 3px solid #111;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 8px;
  }
  th, td {
    border: 1px solid #555;
    padding: 5px 6px;
    vertical-align: top;
    word-break: keep-all;
  }
  th {
    background: #f0f2f5;
    text-align: center;
    font-weight: 700;
    font-size: 10px;
  }
  .center { text-align: center; }
  .empty-row { padding: 14px; color: #555; font-weight: 600; }
  .footer {
    margin-top: 14px;
    border-top: 1.5px solid #222;
    padding-top: 8px;
    display: flex;
    justify-content: space-between;
    font-size: 9.5px;
    color: #333;
  }
  .notice {
    margin-top: 8px;
    font-size: 9px;
    color: #666;
    text-align: center;
  }
</style>
</head>
<body>
  <div class="watermark">등기로 테스트용 가상 등기부등본</div>
  <div class="doc">
    <div class="top-meta">
      <span>[열람용 · 테스트 샘플]</span>
      <span>고유번호 ${s.uniqueNo}</span>
    </div>
    <div class="title">등기사항전부증명서</div>
    <div class="subtitle">(현재유효사항)</div>

    <div class="header-box">
      <div class="header-addr">[${s.type}] ${s.fullAddress}</div>
      <div class="header-unique">고유번호 ${s.uniqueNo}</div>
    </div>

    <div class="sec-title">${titleSectionName}</div>
    <table>
      <thead>
        <tr>
          <th style="width:9%">표시번호</th>
          <th style="width:18%">접 수</th>
          <th style="width:31%">소재지번 / 건물명칭 및 번호</th>
          <th style="width:28%">건물내역 / 면적</th>
          <th style="width:14%">등기원인 및 기타사항</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="center">1</td>
          <td>${s.receiptDate}</td>
          <td>${s.fullAddress}<br>[도로명주소] ${s.roadAddress}</td>
          <td>${s.floorInfo}<br>${s.structure} ${s.area}</td>
          <td>전자발급 테스트 양식</td>
        </tr>
      </tbody>
    </table>

    <div class="sec-title">【 갑 구 】 (소유권에 관한 사항)</div>
    <table>
      <thead>
        <tr>
          <th style="width:9%">순위번호</th>
          <th style="width:17%">등 기 목 적</th>
          <th style="width:19%">접 수</th>
          <th style="width:19%">등 기 원 인</th>
          <th style="width:36%">권리자 및 기타사항</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="center">1</td>
          <td>소유권이전</td>
          <td>${s.receiptDate}</td>
          <td>${s.causeDate} ${s.cause}</td>
          <td>소유자 ${s.owner} ${s.ownerId}<br>${s.ownerAddr}</td>
        </tr>
        ${gapExtraRows}
      </tbody>
    </table>

    <div class="sec-title">【 을 구 】 (소유권 이외의 권리에 관한 사항)</div>
    <table>
      <thead>
        <tr>
          <th style="width:9%">순위번호</th>
          <th style="width:17%">등 기 목 적</th>
          <th style="width:19%">접 수</th>
          <th style="width:19%">등 기 원 인</th>
          <th style="width:36%">권리자 및 기타사항</th>
        </tr>
      </thead>
      <tbody>
        ${eulRows}
      </tbody>
    </table>

    <div class="footer">
      <span>열람일시 : ${s.issuedAt}</span>
      <span>관할등기소 : 서울중앙지방법원 등기국 (테스트 양식)</span>
    </div>
    <div class="notice">
      * 본 문서는 등기로 서비스의 실제 PDF 파싱·등록 기능 검증을 위해 대법원 인터넷등기소 양식을 참고해 제작한 가상 테스트 파일입니다. (법적 효력 없음)
    </div>
  </div>
</body>
</html>`;
}

mkdirSync(OUT_DIR, { recursive: true });
const tmpDir = path.join(os.tmpdir(), `deunggiro-pdf-${Date.now()}`);
mkdirSync(tmpDir, { recursive: true });

try {
  for (const sample of SAMPLES) {
    const htmlPath = path.join(tmpDir, sample.file.replace(/\.pdf$/, '.html'));
    const outPath = path.join(OUT_DIR, sample.file);
    writeFileSync(htmlPath, renderHtml(sample), 'utf8');
    execFileSync(
      BROWSER,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-pdf-header-footer',
        `--print-to-pdf=${outPath}`,
        pathToFileURL(htmlPath).href,
      ],
      { stdio: 'pipe' },
    );
    console.log(`Generated ${sample.file}`);
  }
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
