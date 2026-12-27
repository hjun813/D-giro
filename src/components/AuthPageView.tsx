'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { POINTS_CONFIG } from '@/lib/points-config';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

export type AuthView = 'login' | 'register' | 'reset' | 'update-password';

interface AuthPageViewProps {
  initialMode?: AuthView;
  supabaseConfigured: boolean;
  nextPath?: string;
  initialError?: string;
  idleSignedOut?: boolean;
}

function sanitizeNextPath(raw?: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/search';
  return raw;
}

function mapAuthError(raw?: string): string {
  const msg = (raw || '').toLowerCase();
  if (msg.includes('invalid login credentials')) return '이메일 또는 비밀번호가 일치하지 않아요.';
  if (msg.includes('email not confirmed')) return '이메일 인증이 아직 완료되지 않았어요. 메일함을 확인하거나 인증 메일을 다시 받아주세요.';
  if (msg.includes('user already registered') || msg.includes('already exists')) {
    return '이미 가입된 이메일이에요. 로그인하거나 비밀번호 재설정을 이용해 주세요.';
  }
  if (msg.includes('password should be at least')) return '비밀번호는 6자 이상으로 입력해 주세요.';
  if (msg.includes('over_email_send_rate_limit') || msg.includes('rate limit')) {
    return '인증 메일 발송 횟수 제한을 초과했어요. 잠시 후 다시 시도하거나 Supabase 커스텀 SMTP 설정을 확인해 주세요.';
  }
  if (msg.includes('error sending confirmation email') || msg.includes('smtp')) {
    return '인증 메일 발송에 실패했어요. Supabase 대시보드의 이메일/SMTP 설정과 Redirect URL을 확인해 주세요.';
  }
  if (msg.includes('email address') && msg.includes('invalid')) {
    return '유효한 이메일 주소를 입력해 주세요.';
  }
  if (msg.includes('signup is disabled') || msg.includes('signups not allowed')) {
    return '현재 회원가입이 비활성화되어 있어요.';
  }
  if (msg.includes('otp_expired') || msg.includes('expired')) {
    return '인증 링크가 만료되었어요. 인증 메일을 다시 요청해 주세요.';
  }
  return raw || '인증 처리 중 오류가 발생했어요. 잠시 뒤 다시 시도해 주세요.';
}

export default function AuthPageView({
  initialMode = 'login',
  supabaseConfigured,
  nextPath,
  initialError,
  idleSignedOut,
}: AuthPageViewProps) {
  const router = useRouter();
  const safeNext = sanitizeNextPath(nextPath);

  const [view, setView] = useState<AuthView>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);
  const [userType, setUserType] = useState<'finance' | 'personal'>('finance');
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState<string | null>(null);
  const [canResendFromLogin, setCanResendFromLogin] = useState(false);
  const [message, setMessage] = useState<{ type: 'error' | 'info' | 'success'; text: string } | null>(
    initialError ? { type: 'error', text: mapAuthError(initialError) }
      : idleSignedOut ? { type: 'info', text: '30분 동안 사용하지 않아 자동으로 로그아웃되었어요. 다시 로그인해 주세요.' } : null,
  );

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const passwordLongEnough = password.length >= 6;
  const passwordsMatch = password.length > 0 && password === passwordConfirm;

  function switchView(next: AuthView) {
    setView(next);
    setMessage(null);
    setPassword('');
    setPasswordConfirm('');
    setShowPassword(false);
    setShowPasswordConfirm(false);
    setPendingConfirmEmail(null);
    setCanResendFromLogin(false);

    if (typeof window !== 'undefined' && (next === 'login' || next === 'register')) {
      const targetUrl = new URL(window.location.href);
      targetUrl.pathname = next === 'login' ? '/login' : '/register';
      targetUrl.searchParams.delete('error');
      targetUrl.searchParams.delete('mode');
      window.history.replaceState(null, '', targetUrl.pathname + targetUrl.search);
    }
  }

  async function handleResendConfirmation(targetEmail: string) {
    const trimmed = targetEmail.trim();
    if (!trimmed || resendCooldown > 0 || resendLoading) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setMessage({ type: 'error', text: 'Supabase 환경변수가 설정되지 않았습니다.' });
      return;
    }

    setResendLoading(true);
    setMessage(null);
    try {
      const emailRedirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: trimmed,
        options: { emailRedirectTo },
      });
      if (error) {
        setMessage({ type: 'error', text: mapAuthError(error.message) });
        return;
      }
      setResendCooldown(60);
      setMessage({
        type: 'success',
        text: `${trimmed} 주소로 인증 메일을 다시 보냈어요. 스팸함·프로모션함도 함께 확인해 주세요.`,
      });
    } finally {
      setResendLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setCanResendFromLogin(false);
    setShowPassword(false);
    setShowPasswordConfirm(false);

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setMessage({ type: 'error', text: 'Supabase 환경변수가 설정되지 않았습니다.' });
      return;
    }

    if (view === 'update-password') {
      if (!passwordLongEnough) {
        setMessage({ type: 'error', text: '새 비밀번호는 6자 이상 입력해 주세요.' });
        return;
      }
      if (!passwordsMatch) {
        setMessage({ type: 'error', text: '비밀번호 확인이 일치하지 않아요.' });
        return;
      }
      setLoading(true);
      try {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) {
          setMessage({ type: 'error', text: mapAuthError(error.message) });
          return;
        }
        setMessage({ type: 'success', text: '비밀번호가 변경되었어요. 서비스로 이동합니다...' });
        router.replace(safeNext);
        router.refresh();
      } finally {
        setLoading(false);
      }
      return;
    }

    const trimmedEmail = email.trim();

    if (view === 'reset') {
      if (!trimmedEmail) {
        setMessage({ type: 'error', text: '가입한 이메일 주소를 입력해 주세요.' });
        return;
      }
      setLoading(true);
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
          redirectTo: `${window.location.origin}/auth/callback?type=recovery`,
        });
        if (error) {
          setMessage({ type: 'error', text: mapAuthError(error.message) });
          return;
        }
        setMessage({ type: 'success', text: '비밀번호 재설정 링크를 이메일로 보냈어요. 메일함을 확인해 주세요.' });
      } finally {
        setLoading(false);
      }
      return;
    }

    if (view === 'register') {
      if (!passwordLongEnough) {
        setMessage({ type: 'error', text: '비밀번호는 6자 이상 입력해 주세요.' });
        return;
      }
      if (!passwordsMatch) {
        setMessage({ type: 'error', text: '비밀번호 확인이 일치하지 않아요.' });
        return;
      }
      if (!agreedTerms) {
        setMessage({ type: 'error', text: '필수 약관 및 개인정보 처리방침에 동의해 주세요.' });
        return;
      }
    }

    setLoading(true);
    try {
      if (view === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: trimmedEmail, password });
        if (error) {
          if (error.message.toLowerCase().includes('email not confirmed')) {
            setCanResendFromLogin(true);
          }
          setMessage({ type: 'error', text: mapAuthError(error.message) });
          return;
        }
        try {
          window.localStorage.setItem('deunggiro-landing-seen', '1');
          document.cookie = 'deunggiro_entered=1; path=/; max-age=31536000; samesite=lax';
        } catch {
          // ignore
        }
        router.replace(safeNext);
        router.refresh();
      } else {
        const emailRedirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo,
            data: { user_type: userType },
          },
        });
        if (error) {
          setMessage({ type: 'error', text: mapAuthError(error.message) });
          return;
        }

        // Supabase returns user with empty identities array when email is already registered (no email is sent)
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setMessage({
            type: 'error',
            text: '이미 가입된 이메일이에요. 로그인하거나 비밀번호 재설정을 이용해 주세요.',
          });
          return;
        }

        if (data.session) {
          try {
            window.localStorage.setItem('deunggiro-landing-seen', '1');
            document.cookie = 'deunggiro_entered=1; path=/; max-age=31536000; samesite=lax';
          } catch {
            // ignore
          }
          router.replace(safeNext);
          router.refresh();
        } else {
          setPendingConfirmEmail(trimmedEmail);
          setResendCooldown(60);
          setMessage({
            type: 'success',
            text: `${trimmedEmail} 주소로 인증 메일을 보냈어요. 메일함에서 인증 링크를 누른 뒤 로그인해 주세요.`,
          });
        }
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page-shell">
      <div className="auth-page-top">
        <Link href="/" className="auth-back-link">
          ← 서비스 소개로 돌아가기
        </Link>
      </div>

      <main className="auth-page-main">
        <section className="auth-modal auth-modal-v2 auth-page-card" aria-labelledby="auth-page-title">
          <header className="auth-v2-header">
            <Link href="/" className="auth-brand-mark" aria-label="등기로 소개 페이지로 이동">
              <img src="/assets/images/logo.png" width={88} height={38} alt="등기로" />
            </Link>
            <span className="auth-header-badge">회원 전용 서비스</span>
          </header>

          <div className="auth-v2-body">
            {(view === 'login' || view === 'register') && (
              <div className="auth-segment" role="tablist" aria-label="인증 모드 선택">
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'login'}
                  className={`auth-segment-btn ${view === 'login' ? 'is-active' : ''}`}
                  onClick={() => switchView('login')}
                >
                  로그인
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'register'}
                  className={`auth-segment-btn ${view === 'register' ? 'is-active' : ''}`}
                  onClick={() => switchView('register')}
                >
                  회원가입
                  <span className="auth-segment-pill">
                    +{POINTS_CONFIG.welcomeBonus}
                    {POINTS_CONFIG.unit}
                  </span>
                </button>
              </div>
            )}

            {view === 'reset' && (
              <div className="auth-reset-head">
                <h1 id="auth-page-title">비밀번호 재설정</h1>
                <p>가입하신 이메일로 재설정 링크를 보내드릴게요.</p>
              </div>
            )}

            {view === 'update-password' && (
              <div className="auth-reset-head">
                <h1 id="auth-page-title">새 비밀번호 설정</h1>
                <p>앞으로 사용할 새 비밀번호를 입력해 주세요.</p>
              </div>
            )}

            {(view === 'login' || view === 'register') && (
              <div className="auth-headline">
                <h1 id="auth-page-title">
                  {view === 'login' ? '로그인하고 등기로 시작하기' : '30초 만에 등기로 시작하기'}
                </h1>
                <p>
                  {view === 'login'
                    ? '로그인 후 공유 등기 PDF 열람과 변동 알림을 이용할 수 있어요.'
                    : `지금 가입하면 웰컴 포인트 +${POINTS_CONFIG.welcomeBonus}${POINTS_CONFIG.unit}와 무료 알림 ${POINTS_CONFIG.freeWatchlistCount}건을 드려요.`}
                </p>
              </div>
            )}

            {!supabaseConfigured && (
              <div className="alert-box alert-warning">
                Supabase 환경변수가 설정되지 않아 로그인 기능이 비활성화되어 있습니다.
              </div>
            )}

            {pendingConfirmEmail ? (
              <div className="auth-confirm-box">
                <div className="alert-box alert-success">
                  <strong>인증 메일을 발송했어요</strong>
                  <p className="auth-confirm-email">{pendingConfirmEmail}</p>
                  <p className="auth-confirm-desc">
                    메일함에서 인증 링크를 클릭하면 바로 로그인할 수 있어요. 메일이 보이지 않으면 스팸함·프로모션함을 확인해 주세요.
                  </p>
                </div>

                {message && message.type === 'error' && (
                  <div className="alert-box alert-danger">{message.text}</div>
                )}

                <div className="auth-confirm-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-block"
                    disabled={resendLoading || resendCooldown > 0}
                    onClick={() => void handleResendConfirmation(pendingConfirmEmail)}
                  >
                    {resendLoading
                      ? '다시 보내는 중...'
                      : resendCooldown > 0
                        ? `인증 메일 다시 보내기 (${resendCooldown}초)`
                        : '인증 메일 다시 보내기'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-block"
                    onClick={() => switchView('login')}
                  >
                    로그인 화면으로 이동
                  </button>
                </div>

                <p className="auth-confirm-hint">
                  인증 메일이 계속 오지 않으면 Supabase 대시보드의 SMTP 설정(기본 메일은 시간당 2건 제한) 및 Redirect URL 등록 여부를 확인해 주세요.
                </p>
              </div>
            ) : (
              <form className="auth-form" onSubmit={handleSubmit}>
                {view === 'register' && (
                  <div className="field">
                    <span>이용 유형</span>
                    <div className="role-selector" role="radiogroup" aria-label="이용 유형">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={userType === 'finance'}
                        className={`role-option ${userType === 'finance' ? 'is-active' : ''}`}
                        onClick={() => setUserType('finance')}
                      >
                        <strong>금융 · 부동산 실무자</strong>
                        <small>대량 등기 공유 · 다건 관리</small>
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={userType === 'personal'}
                        className={`role-option ${userType === 'personal' ? 'is-active' : ''}`}
                        onClick={() => setUserType('personal')}
                      >
                        <strong>개인 · 임차인</strong>
                        <small>내 전세집 1건 무료 알림</small>
                      </button>
                    </div>
                  </div>
                )}

                {view !== 'update-password' && (
                  <div className="field">
                    <label htmlFor="auth-email">이메일</label>
                    <input
                      id="auth-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      autoComplete="email"
                    />
                  </div>
                )}

                {view !== 'reset' && (
                  <div className="field">
                    <label htmlFor="auth-password">
                      {view === 'update-password' ? '새 비밀번호' : '비밀번호'}
                    </label>
                    <div className="password-input-wrap">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="6자 이상 입력"
                        autoComplete={view === 'login' ? 'current-password' : 'new-password'}
                        spellCheck={false}
                        autoCapitalize="none"
                      />
                      <button
                        type="button"
                        className="password-toggle-btn"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-pressed={showPassword}
                        aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                      >
                        {showPassword ? '숨김' : '보기'}
                      </button>
                    </div>
                  </div>
                )}

                {(view === 'register' || view === 'update-password') && (
                  <>
                    <div className="field">
                      <label htmlFor="auth-password-confirm">비밀번호 확인</label>
                      <div className="password-input-wrap">
                        <input
                          id="auth-password-confirm"
                          type={showPasswordConfirm ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={passwordConfirm}
                          onChange={(e) => setPasswordConfirm(e.target.value)}
                          placeholder="비밀번호를 한 번 더 입력"
                          autoComplete="new-password"
                          spellCheck={false}
                          autoCapitalize="none"
                        />
                        <button
                          type="button"
                          className="password-toggle-btn"
                          onClick={() => setShowPasswordConfirm((v) => !v)}
                          aria-pressed={showPasswordConfirm}
                          aria-label={showPasswordConfirm ? '비밀번호 확인 숨기기' : '비밀번호 확인 보기'}
                        >
                          {showPasswordConfirm ? '숨김' : '보기'}
                        </button>
                      </div>
                    </div>

                    <div className="password-rules" aria-live="polite">
                      <span className={passwordLongEnough ? 'rule-ok' : ''}>
                        {passwordLongEnough ? '✓' : '·'} 6자 이상
                      </span>
                      <span className={passwordsMatch ? 'rule-ok' : ''}>
                        {passwordsMatch ? '✓' : '·'} 비밀번호 일치
                      </span>
                    </div>
                  </>
                )}

                {view === 'register' && (
                  <label className="terms-check">
                    <input
                      type="checkbox"
                      checked={agreedTerms}
                      onChange={(e) => setAgreedTerms(e.target.checked)}
                    />
                    <span>
                      <strong>[필수]</strong> 서비스 이용약관 및 개인정보 처리방침에 동의합니다.
                    </span>
                  </label>
                )}

                {message && (
                  <div
                    className={`alert-box ${
                      message.type === 'error'
                        ? 'alert-danger'
                        : message.type === 'success'
                          ? 'alert-success'
                          : 'alert-info'
                    }`}
                  >
                    <div>{message.text}</div>
                    {canResendFromLogin && email.trim() && (
                      <button
                        type="button"
                        className="auth-inline-resend-btn"
                        disabled={resendLoading || resendCooldown > 0}
                        onClick={() => void handleResendConfirmation(email)}
                      >
                        {resendLoading
                          ? '인증 메일 발송 중...'
                          : resendCooldown > 0
                            ? `인증 메일 다시 보내기 (${resendCooldown}초)`
                            : '인증 메일 다시 보내기'}
                      </button>
                    )}
                  </div>
                )}

                <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={loading || !supabaseConfigured}>
                  {loading ? (
                    <>
                      <span className="btn-spinner" aria-hidden="true" />
                      <span>
                        {view === 'login'
                          ? '로그인 중...'
                          : view === 'register'
                            ? '가입 처리 중...'
                            : view === 'update-password'
                              ? '비밀번호 변경 중...'
                              : '메일 발송 중...'}
                      </span>
                    </>
                  ) : view === 'login' ? (
                    '로그인'
                  ) : view === 'register' ? (
                    `회원가입하고 +${POINTS_CONFIG.welcomeBonus}${POINTS_CONFIG.unit} 받기`
                  ) : view === 'update-password' ? (
                    '새 비밀번호 저장'
                  ) : (
                    '재설정 메일 보내기'
                  )}
                </button>
              </form>
            )}

            <div className="auth-modal-footer">
              {view === 'login' && (
                <button type="button" className="link-btn link-btn-muted" onClick={() => switchView('reset')}>
                  비밀번호를 잊으셨나요?
                </button>
              )}
              {(view === 'reset' || view === 'update-password') && (
                <button type="button" className="link-btn" onClick={() => switchView('login')}>
                  ← 로그인으로 돌아가기
                </button>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
