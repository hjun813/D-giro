'use client';

import { useEffect, useState } from 'react';
import { POINTS_CONFIG } from '@/lib/points-config';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  supabaseConfigured: boolean;
  onClose: () => void;
  onSuccess: (mode: 'login' | 'register') => void;
}

type AuthView = 'login' | 'register' | 'reset';

function mapAuthError(raw?: string): string {
  const msg = (raw || '').toLowerCase();
  if (msg.includes('invalid login credentials')) return '이메일 또는 비밀번호가 일치하지 않아요.';
  if (msg.includes('email not confirmed')) return '이메일 인증이 아직 완료되지 않았어요. 메일함을 확인해 주세요.';
  if (msg.includes('user already registered') || msg.includes('already exists')) {
    return '이미 가입된 이메일이에요. 로그인으로 이동해 주세요.';
  }
  if (msg.includes('password should be at least')) return '비밀번호는 6자 이상으로 입력해 주세요.';
  if (msg.includes('rate limit')) return '잠시 후 다시 시도해 주세요. (요청 횟수 제한)';
  return raw || '인증 처리 중 오류가 발생했어요. 잠시 뒤 다시 시도해 주세요.';
}

export default function AuthModal({
  open,
  initialMode = 'login',
  supabaseConfigured,
  onClose,
  onSuccess,
}: AuthModalProps) {
  const [view, setView] = useState<AuthView>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [userType, setUserType] = useState<'finance' | 'personal'>('finance');
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'error' | 'info' | 'success'; text: string } | null>(null);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setView(initialMode);
    setMessage(null);
    setPassword('');
    setPasswordConfirm('');
    setShowPassword(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, initialMode, onClose]);

  if (!open) return null;

  const passwordLongEnough = password.length >= 6;
  const passwordsMatch = password.length > 0 && password === passwordConfirm;

  function switchView(next: AuthView) {
    setView(next);
    setMessage(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setMessage({ type: 'error', text: 'Supabase 환경변수가 설정되지 않았습니다.' });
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
          redirectTo: `${window.location.origin}/auth/callback`,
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
          setMessage({ type: 'error', text: mapAuthError(error.message) });
          return;
        }
        onSuccess('login');
        onClose();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
            data: { user_type: userType },
          },
        });
        if (error) {
          setMessage({ type: 'error', text: mapAuthError(error.message) });
          return;
        }
        if (data.session) {
          onSuccess('register');
          onClose();
        } else {
          setMessage({
            type: 'success',
            text: '인증 메일을 보냈어요. 메일함에서 인증 링크를 누른 뒤 로그인해 주세요.',
          });
        }
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title" onClick={onClose}>
      <div className="auth-modal auth-modal-v2" onClick={(e) => e.stopPropagation()}>
        <header className="auth-v2-header">
          <div className="auth-brand-mark">
            <img src="/assets/images/logo.png" width={88} height={38} alt="등기로" />
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </header>

        <div className="auth-v2-body">
          {view !== 'reset' ? (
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
                <span className="auth-segment-pill">+{POINTS_CONFIG.welcomeBonus}{POINTS_CONFIG.unit}</span>
              </button>
            </div>
          ) : (
            <div className="auth-reset-head">
              <h2 id="auth-modal-title">비밀번호 재설정</h2>
              <p>가입하신 이메일로 재설정 링크를 보내드릴게요.</p>
            </div>
          )}

          {view !== 'reset' && (
            <div className="auth-headline">
              <h2 id="auth-modal-title">
                {view === 'login' ? '다시 오신 걸 환영해요' : '30초 만에 등기로 시작하기'}
              </h2>
              <p>
                {view === 'login'
                  ? '로그인하고 공유 등기 PDF 열람과 변동 알림을 이어서 이용하세요.'
                  : `지금 가입하면 웰컴 포인트 +${POINTS_CONFIG.welcomeBonus}${POINTS_CONFIG.unit}와 무료 알림 1건을 드려요.`}
              </p>
            </div>
          )}

          {!supabaseConfigured && (
            <div className="alert-box alert-warning">
              Supabase 키가 설정되지 않아 로그인 기능이 비활성화되어 있습니다.
            </div>
          )}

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

            <label className="field">
              <span>이메일</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                autoComplete="email"
              />
            </label>

            {view !== 'reset' && (
              <label className="field">
                <span>비밀번호</span>
                <div className="password-input-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="6자 이상 입력"
                    autoComplete={view === 'login' ? 'current-password' : 'new-password'}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                  >
                    {showPassword ? '숨김' : '보기'}
                  </button>
                </div>
              </label>
            )}

            {view === 'register' && (
              <>
                <label className="field">
                  <span>비밀번호 확인</span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    placeholder="비밀번호를 한 번 더 입력"
                    autoComplete="new-password"
                  />
                </label>

                <div className="password-rules" aria-live="polite">
                  <span className={passwordLongEnough ? 'rule-ok' : ''}>
                    {passwordLongEnough ? '✓' : '·'} 6자 이상
                  </span>
                  <span className={passwordsMatch ? 'rule-ok' : ''}>
                    {passwordsMatch ? '✓' : '·'} 비밀번호 일치
                  </span>
                </div>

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
              </>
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
                {message.text}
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
                        : '메일 발송 중...'}
                  </span>
                </>
              ) : view === 'login' ? (
                '로그인'
              ) : view === 'register' ? (
                `회원가입하고 +${POINTS_CONFIG.welcomeBonus}${POINTS_CONFIG.unit} 받기`
              ) : (
                '재설정 메일 보내기'
              )}
            </button>
          </form>

          <div className="auth-modal-footer">
            {view === 'login' && (
              <button type="button" className="link-btn link-btn-muted" onClick={() => switchView('reset')}>
                비밀번호를 잊으셨나요?
              </button>
            )}
            {view === 'reset' && (
              <button type="button" className="link-btn" onClick={() => switchView('login')}>
                ← 로그인으로 돌아가기
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
