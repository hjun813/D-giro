'use client';

import Link from 'next/link';
import { POINTS_CONFIG } from '@/lib/points-config';

interface LandingPageProps {
  requireAuth?: boolean;
  onStartApp?: () => void;
  onStartSignup?: () => void;
  onStartLogin?: () => void;
}

export default function LandingPage({
  requireAuth = false,
  onStartApp,
  onStartSignup,
  onStartLogin,
}: LandingPageProps) {
  return (
    <div className="landing-shell">
      <header className="landing-header landing-header-light">
        <div className="landing-header-inner">
          <div className="brand-wordmark">
            <span className="brand-symbol-wrap" aria-hidden="true">
              <img src="/assets/images/app_icon_light.png" width={30} height={30} alt="" />
            </span>
            <span className="brand-mark-text">등기로</span>
          </div>
          <div className="landing-header-actions">
            {requireAuth || !onStartLogin ? (
              <Link href="/login" className="landing-link-btn-dark">
                로그인
              </Link>
            ) : (
              <button type="button" className="landing-link-btn-dark" onClick={onStartLogin}>
                로그인
              </button>
            )}
            {requireAuth || !onStartSignup ? (
              <Link href="/register" className="btn btn-primary btn-sm">
                무료로 시작하기
              </Link>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={onStartSignup}>
                무료로 시작하기
              </button>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="landing-hero">
          <div className="landing-container landing-hero-grid">
            <div className="landing-hero-copy">
              <span className="landing-badge">등기부등본 공유 · 실시간 변동 알림</span>
              <h1>
                등기부등본,
                <br />
                매번 돈 내고
                <br />
                떼지 마세요
              </h1>
              <p className="landing-lead">
                이미 공유된 등기부등본 PDF를 바로 확인하고,
                <br />
                내 부동산에 변동이 생기면 즉시 알림을 받으세요.
              </p>
              <div className="landing-cta-row">
                {requireAuth || !onStartSignup ? (
                  <Link href="/register" className="btn btn-primary btn-xl">
                    무료로 시작하기
                  </Link>
                ) : (
                  <button type="button" className="btn btn-primary btn-xl" onClick={onStartSignup}>
                    무료로 시작하기
                  </button>
                )}
                {requireAuth || !onStartApp ? (
                  <Link href="/login" className="btn btn-secondary btn-xl">
                    로그인
                  </Link>
                ) : (
                  <button type="button" className="btn btn-secondary btn-xl" onClick={onStartApp}>
                    먼저 둘러보기
                  </button>
                )}
              </div>
              <p className="landing-sub-note">
                가입 시 <strong>+{POINTS_CONFIG.welcomeBonus}{POINTS_CONFIG.unit}</strong> 즉시 지급 · 하루{' '}
                <strong>{POINTS_CONFIG.dailyFreeViews}회 무료 열람</strong> · 관심 물건{' '}
                <strong>{POINTS_CONFIG.freeWatchlistCount}건 무료 알림</strong>
              </p>
            </div>

            {/* Toss-style clean preview cards */}
            <div className="landing-preview" aria-hidden="true">
              <div className="preview-card preview-card-main">
                <div className="preview-card-head">
                  <span className="badge badge-info">집합건물</span>
                  <span className="preview-mono">1150-2024-001002</span>
                </div>
                <strong className="preview-title">반포리버아파트 105동 1503호</strong>
                <span className="preview-sub">서울특별시 서초구 신반포로11길 40</span>
                <div className="preview-meta">
                  <div>
                    <small>최신 발급일시</small>
                    <b>2026. 11. 25. 14:30</b>
                  </div>
                  <div>
                    <small>열람 상태</small>
                    <b className="text-primary-accent">PDF 원문 바로 보기</b>
                  </div>
                </div>
              </div>

              <div className="preview-card preview-card-alert">
                <div className="preview-alert-dot" />
                <div>
                  <strong>등기신청 접수 감지</strong>
                  <p>관심 등록한 물건에 새로운 등기신청이 접수되었어요.</p>
                </div>
              </div>

              <div className="preview-card preview-card-points">
                <span>등기 PDF 10건 대량 공유 완료</span>
                <strong className="text-primary-accent">+{(POINTS_CONFIG.uploadReward * 10).toLocaleString('ko-KR')}{POINTS_CONFIG.unit}</strong>
              </div>
            </div>
          </div>
        </section>

        {/* Target personas */}
        <section className="landing-section landing-section-gray">
          <div className="landing-container">
            <div className="landing-sec-head">
              <span className="landing-sec-kicker">누구에게 필요할까요?</span>
              <h2>
                200건을 관리하는 실무자도,
                <br />
                전세집 1건을 지키는 세입자도
              </h2>
            </div>

            <div className="persona-grid">
              <article className="persona-card">
                <span className="persona-tag">금융업 · 부동산 실무자</span>
                <h3>
                  매번 나가는 열람 수수료와
                  <br />
                  200건 담보 관리, 한 번에 끝내세요
                </h3>
                <p>
                  보유한 등기 PDF를 수십~수백 건 한 번에 드래그해서 공유하면 포인트가 쌓입니다.
                  담보 물건 고유번호를 일괄 등록해 두고 변동이 생긴 물건만 바로 확인하세요.
                </p>
                <ul className="persona-list">
                  <li>PDF 최대 200건 드래그&드롭 일괄 등록</li>
                  <li>최신 등기 공유 시 건당 +{POINTS_CONFIG.uploadReward}{POINTS_CONFIG.unit} 적립</li>
                  <li>고유번호 일괄 등록 및 메모·채널별 알림 관리</li>
                </ul>
              </article>

              <article className="persona-card">
                <span className="persona-tag persona-tag-green">개인 · 전월세 임차인</span>
                <h3>
                  내가 사는 전세집에 근저당이 잡히면
                  <br />
                  가장 먼저 알아야 합니다
                </h3>
                <p>
                  계약 후에도 등기부등본은 언제든 바뀔 수 있습니다. 내 집 1건은 무료로 변동 알림을
                  켜 두고, 새로운 등기신청이나 압류가 감지되면 즉시 확인하세요.
                </p>
                <ul className="persona-list">
                  <li>관심 부동산 {POINTS_CONFIG.freeWatchlistCount}건 변동 알림 영구 무료</li>
                  <li>하루 {POINTS_CONFIG.dailyFreeViews}회 공유 등기 PDF 원문 무료 열람</li>
                  <li>가압류·신탁·임차권등기 등 주의 키워드 즉시 표시</li>
                </ul>
              </article>
            </div>
          </div>
        </section>

        {/* How it works - Flywheel */}
        <section className="landing-section">
          <div className="landing-container">
            <div className="landing-sec-head">
              <span className="landing-sec-kicker">이용 방법</span>
              <h2>복잡한 절차 없이 딱 3단계</h2>
            </div>

            <div className="steps-grid">
              <div className="step-card">
                <span className="step-num">01</span>
                <h3>주소나 고유번호로 검색</h3>
                <p>이미 공유된 등기부등본을 찾고, 새 창에서 PDF 원문을 오차 없이 직접 확인하세요.</p>
              </div>
              <div className="step-card">
                <span className="step-num">02</span>
                <h3>등기 PDF 공유하고 포인트 적립</h3>
                <p>보유 중인 전자발급 PDF를 올리면 고유번호와 발급일을 자동 인식하고 포인트를 드려요.</p>
              </div>
              <div className="step-card">
                <span className="step-num">03</span>
                <h3>변동 알림 켜고 안심하기</h3>
                <p>관심 물건에 등기신청이 접수되거나 완료되면 알림과 함께 PDF 갱신 시점을 알려드려요.</p>
              </div>
            </div>

            <div className="safety-banner">
              <div className="safety-icon" aria-hidden="true">✓</div>
              <div>
                <strong>개인정보 보호를 최우선으로 설계했습니다</strong>
                <p>
                  주민등록번호 13자리가 노출된 PDF는 업로드 단계에서 자동으로 차단되며, 공유 PDF는 비공개 스토리지에서 서명된 임시 링크로만 안전하게 열람됩니다.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="landing-bottom-cta">
          <div className="landing-container landing-bottom-inner">
            <h2>
              지금 등기로에서
              <br />
              가장 간편하게 등기를 관리해 보세요
            </h2>
            <div className="landing-cta-row landing-cta-center">
              {requireAuth || !onStartSignup ? (
                <Link href="/register" className="btn btn-primary btn-xl">
                  무료 회원가입 (+{POINTS_CONFIG.welcomeBonus}{POINTS_CONFIG.unit})
                </Link>
              ) : (
                <button type="button" className="btn btn-primary btn-xl" onClick={onStartSignup}>
                  무료 회원가입 (+{POINTS_CONFIG.welcomeBonus}{POINTS_CONFIG.unit})
                </button>
              )}
              {requireAuth || !onStartApp ? (
                <Link href="/login" className="btn btn-ghost-light btn-xl">
                  로그인하기
                </Link>
              ) : (
                <button type="button" className="btn btn-ghost-light btn-xl" onClick={onStartApp}>
                  등기 검색 바로가기
                </button>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
