'use client';
import Image from 'next/image';
import Link from 'next/link';
import styles from './LandingPage.module.css';

interface LandingPageProps {
  requireAuth?: boolean;
  onStartApp?: () => void;
  onStartSignup?: () => void;
  onStartLogin?: () => void;
}
const steps = [
  { number: '01', title: '등기 찾기', body: '주소로 부동산을 검색하고 공유된 등기 요약 정보를 살펴보세요.' },
  { number: '02', title: '관심 등록', body: '내 집부터 관리 중인 부동산까지 관심 목록에 저장하세요.' },
  { number: '03', title: '변동 확인', body: '확인된 등기신청 사건과 처리 상태를 알림으로 받아보세요.' },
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
        <div className={styles.headerInner}>
          <Link className={styles.brand} href="/" aria-label="등기로 홈">
            <img src="/assets/images/landing-logo.webp" alt="" width={34} height={34} />
            <span>등기로</span>
          </Link>
          <nav className={styles.navigation} aria-label="주요 메뉴">
            <a href="#service">서비스 소개</a><a href="#how">이용 방법</a>
          </nav>
          <div className={styles.account}>
            {action('로그인', '/login', login, styles.navLink)}
            {action('회원가입', '/register', signup, styles.navSignup)}
          </div>
        </div>
      </header>
      <main>
        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.heroInner}>
            <div className={styles.copy}>
              <h1 id="landing-title">등기 확인부터,<br/>변동 알림까지.</h1>
              <p className={styles.lead}>공유된 등기를 찾고 관심 부동산을 등록하세요.<br className={styles.desktopBreak}/> 확인된 등기신청 변동을 알림으로 받아볼 수 있어요.</p>
              {action('등기 확인하기', '/login?next=%2Fsearch', search, styles.primary)}
            </div>
            <div className={styles.heroArt}>
              <Image src="/assets/images/landing-architecture-blue.webp" alt="아파트와 등기 문서를 표현한 파란색 입체 일러스트" fill priority sizes="(max-width: 760px) 100vw, 58vw" />
            </div>
          </div>
        </section>
        <section className={styles.service} id="service" aria-labelledby="service-title">
          <div className={styles.serviceArt}>
            <Image src="/assets/images/landing-document-blue.webp" alt="등기 문서와 확인 알림을 표현한 입체 일러스트" fill sizes="(max-width: 760px) 100vw, 48vw" />
          </div>
          <div className={styles.serviceCopy}>
            <p className={styles.sectionLabel}>등기로가 하는 일</p>
            <h2 id="service-title">등기 정보를<br/>더 쉽게 확인하세요.</h2>
            <p>회원들이 공유한 등기 요약을 찾아보세요. PDF 원본은 비공개로 보관하고, 동의한 요약 정보만 공유할 수 있어요.</p>
            <p>등기 공유로 포인트를 모으고 관심 부동산의 변동을 확인하세요.</p>
            <a className={styles.inlineLink} href="#how">이용 방법 알아보기 <span aria-hidden="true">→</span></a>
          </div>
        </section>
        <section className={styles.how} id="how" aria-labelledby="how-title">
          <div className={styles.howInner}>
            <p className={styles.sectionLabel}>이용 방법</p>
            <h2 id="how-title">등기로 이용 방법</h2>
            <ol className={styles.steps}>{steps.map(step => <li key={step.number}>
              <span className={styles.number}>{step.number}</span><h3>{step.title}</h3><p>{step.body}</p>
            </li>)}</ol>
            <p className={styles.notice}>현재 확인된 변동은 앱 알림으로 제공하며, 인터넷등기소 자동 조회는 준비 중입니다.</p>
          </div>
        </section>
        <section className={styles.audience} aria-labelledby="audience-title">
          <h2 id="audience-title">개인부터 기업까지,<br/>한곳에서 관리하세요.</h2>
          <div>
            <article><h3>개인 회원</h3><p>전월세로 거주하는 집이나 내 부동산을 관심 등록하고 등기신청 변동을 확인하세요.</p></article>
            <article><h3>기업 회원</h3><p>관리하는 고객 부동산을 고유번호로 최대 100건까지 한 번에 등록하고 알림을 한곳에서 확인하세요.</p></article>
          </div>
        </section>
        <section className={styles.closing}>
          <div><h2>등기로를 시작해 보세요.</h2>{action('회원가입', '/register', signup, styles.closingButton)}</div>
        </section>
      </main>
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <Link className={styles.brand} href="/">등기로</Link>
          <p>등기 요약 및 변동 알림을 제공하는 참고용 서비스입니다.<br/>최신 권리 관계는 인터넷등기소의 공식 등기로 확인하세요.</p>
          <a href="https://www.iros.go.kr/" target="_blank" rel="noreferrer">인터넷등기소 ↗</a>
        </div>
      </footer>
    </div>
  );
}
