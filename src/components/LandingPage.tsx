'use client';

import Link from 'next/link';
import styles from './LandingPage.module.css';

interface LandingPageProps {
  requireAuth?: boolean;
  onStartApp?: () => void;
  onStartSignup?: () => void;
  onStartLogin?: () => void;
}

const steps = [
  { title: '필요한 등기를 찾아요', body: '주소나 부동산 고유번호로 검색하고, 등기 요약과 발급일을 확인하세요.' },
  { title: '관심 물건을 등록해요', body: '내 집이나 전·월세집처럼 계속 확인하고 싶은 부동산을 한곳에서 관리하세요.' },
  { title: '확인된 변동을 받아요', body: '확인된 새 등기신청 사건과 처리 상태를 앱 알림에서 확인할 수 있어요. 자동 조회는 준비 중이에요.' },
];

export default function LandingPage({ requireAuth = false, onStartApp, onStartSignup, onStartLogin }: LandingPageProps) {
  const login = requireAuth ? undefined : onStartLogin;
  const signup = requireAuth ? undefined : onStartSignup;
  const search = requireAuth ? undefined : onStartApp;
  const action = (label: string, href: string, handler: (() => void) | undefined, className: string) =>
    handler ? <button type="button" className={className} onClick={handler}>{label}</button>
      : <Link className={className} href={href}>{label}</Link>;

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/" aria-label="등기로 홈">
          <img src="/assets/images/app_icon_light.png" alt="" width={34} height={34} />
          등기로
        </Link>
        <nav aria-label="등기로 안내" className={styles.navigation}>
          <a href="#how">이용 안내</a>
          {action('로그인', '/login', login, styles.navLink)}
        </nav>
      </header>
      <main>
        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.copy}>
            <p className={styles.kicker}>DEUNGGIRO · 등기 정보와 변동 알림</p>
            <h1 id="landing-title">살펴볼 등기,<br />챙겨볼 변동.</h1>
            <p className={styles.lead}>공유된 등기 요약은 쉽게 찾고,<br className={styles.desktopBreak} /> 관심 부동산의 등기신청 변화는 알림으로 확인하세요.</p>
            <div className={styles.actions}>
              {action('공유 등기 찾아보기 ↗', '/login?next=%2Fsearch', search, styles.primary)}
              {action('회원가입', '/register', signup, styles.secondary)}
            </div>
          </div>
          <div className={styles.art} aria-hidden="true">
            <span className={styles.artLabel}>등기를 한눈에</span>
            <svg className={styles.illustration} width="380" height="365" viewBox="0 0 380 365" fill="none">
              <path d="M10 283 177 206l192 88-166 62z" fill="#c6d7ff" />
              <path d="m44 280 133-60 159 75-132 52z" stroke="#b0c6ff" strokeWidth="2" strokeDasharray="7 9" />
              <path d="M82 53h192l28 29v192H82z" fill="#97b4fc" transform="rotate(10 192 160)" />
              <path d="M65 45h198l40 39v195H65z" fill="#fff" stroke="#253c72" strokeWidth="2" />
              <path d="M263 45v39h40" stroke="#253c72" strokeWidth="2" />
              <rect x="88" y="69" width="63" height="12" rx="6" fill="#dbe6ff" />
              <path d="m125 162 58-49 59 49v61H125z" fill="#e2ebff" stroke="#253c72" strokeWidth="3" />
              <path d="m112 165 71-61 71 61" stroke="#2549a5" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M171 223v-39h24v39" fill="#9db8ff" stroke="#253c72" strokeWidth="2" />
              <path d="M89 247h89m13 0h45" stroke="#a9c0fb" strokeWidth="6" strokeLinecap="round" />
              <rect x="218" y="163" width="139" height="78" rx="18" fill="#244fc8" />
              <circle cx="245" cy="188" r="12" fill="#edf3ff" />
              <path d="m240 188 4 4 7-8m15 4h69m-69 22h51" stroke="#bdcfff" strokeWidth="3" strokeLinecap="round" />
              <path d="m240 188 4 4 7-8" stroke="#244fc8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className={styles.artIndex}>01 / 등기로</span>
          </div>
        </section>
        <section className={styles.guide} id="how" aria-labelledby="how-title">
          <p className={styles.kicker}>등기로 이용 안내</p>
          <h2 id="how-title">찾고, 등록하고, 확인해요.</h2>
          <ol>{steps.map((step, index) => <li key={step.title}>
            <span aria-hidden="true">0{index + 1}</span>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
          </li>)}</ol>
        </section>
        <section className={styles.cases} aria-labelledby="cases-title">
          <p className={styles.kicker}>개인과 팀을 위한 등기 관리</p>
          <h2 id="cases-title">내 집 하나부터,<br />팀의 관리 물건까지.</h2>
          <div className={styles.caseGrid}>
            <article><h3>개인 · 내 집과 전·월세집</h3><p>계약 전에 공유 요약을 살펴보고, 관심 물건에 등록해 확인된 등기신청을 챙겨보세요.</p></article>
            <article><h3>기업 · 여러 물건을 한 번에</h3><p>고유번호로 관심 물건을 100건도 한 번에 등록하고, 확인된 변동을 하나의 알림 목록에서 보세요.</p></article>
          </div>
          <div className={styles.sharing}><h3>권한이 있는 등기 정보를 나눠요</h3><p>PDF를 올린 뒤 공유 범위에 동의하면 원본이 아닌 등기 요약이 공개돼요. 적립 조건을 충족한 공유에는 포인트가 지급돼요.</p></div>
        </section>
      </main>
      <footer className={styles.footer}>
        <b>등기로</b>
        <p>공유 요약은 발급일 기준의 참고 정보입니다. 최신 권리관계는 공식 등기에서 확인하세요.</p>
        <a href="https://www.iros.go.kr/" target="_blank" rel="noreferrer">인터넷등기소 ↗</a>
      </footer>
    </div>
  );
}
