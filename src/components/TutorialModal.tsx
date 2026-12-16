'use client';

import { useEffect, useState } from 'react';
import { POINTS_CONFIG } from '@/lib/points-config';
import { useBodyScrollLock } from '@/lib/useBodyScrollLock';

interface TutorialModalProps {
  open: boolean;
  isNewSignup?: boolean;
  onClose: () => void;
  onGoTab?: (tab: 'search' | 'share' | 'watchlist') => void;
}

const STEPS = [
  {
    badge: 'STEP 1 · 등기 검색 & PDF 열람',
    title: '이미 공유된 등기부등본 PDF를 바로 확인하세요',
    desc: '주소, 건물명 또는 부동산 고유번호로 검색해 상세 보기에서 등기부등본 원문 PDF를 새 창으로 확인할 수 있어요.',
    bullets: [
      `하루 ${POINTS_CONFIG.dailyFreeViews}회까지 무료로 PDF 원문을 열람할 수 있어요.`,
      `${POINTS_CONFIG.dailyFreeViews + 1}회째부터는 건당 ${POINTS_CONFIG.viewCost}${POINTS_CONFIG.unit}가 차감되며, 이미 본 문서는 다시 봐도 무료예요.`,
      '소유권·근저당 등 정확한 권리관계는 항상 PDF 원문으로 직접 확인하세요.',
    ],
    ctaLabel: '등기 검색해 보기',
    ctaTab: 'search' as const,
  },
  {
    badge: 'STEP 2 · 등기 공유 (+P)',
    title: '등기 PDF를 공유하면 포인트가 쌓여요',
    desc: '보유 중인 인터넷등기소 전자발급 PDF를 1건부터 200건까지 한 번에 드래그&드롭으로 올릴 수 있어요.',
    bullets: [
      `해당 물건의 최신 등기 PDF를 공유하면 건당 +${POINTS_CONFIG.uploadReward}${POINTS_CONFIG.unit}가 적립돼요.`,
      '고유번호·주소·발급일시가 자동 인식되며, 중복 파일이나 구버전은 포인트가 중복 지급되지 않아요.',
      '주민등록번호 13자리가 노출된 PDF는 개인정보 보호를 위해 자동으로 차단돼요.',
    ],
    ctaLabel: '등기 공유하러 가기',
    ctaTab: 'share' as const,
  },
  {
    badge: 'STEP 3 · 변동 알림 (개인 1건 / 금융권 200건)',
    title: '관심 부동산의 신청사건을 앱에서 확인하세요',
    desc: '관리자가 확인한 결과를 기준으로 알려드려요. 자동 조회는 준비 중이며 조회 조건에 따라 일부 사건은 보이지 않을 수 있어요.',
    bullets: [
      `관심 물건 ${POINTS_CONFIG.freeWatchlistCount}건은 무료로 변동 알림을 받을 수 있어요.`,
      `추가 등록 물건은 건당 월 ${POINTS_CONFIG.monitorCost}${POINTS_CONFIG.unit}로 고유번호 일괄 등록과 메모 관리를 지원해요.`,
      '새로운 등기신청 접수나 등기 완료가 감지되면 알림과 PDF 갱신 안내를 보내드려요.',
    ],
    ctaLabel: '내 관리 물건 보기',
    ctaTab: 'watchlist' as const,
  },
  {
    badge: 'STEP 4 · 포인트 정책 한눈에 보기',
    title: '등기 공유로 얻고, 열람·알림에 쓰는 선순환',
    desc: '우측 상단의 ? 버튼을 누르면 언제든지 이 가이드를 다시 열어볼 수 있습니다.',
    bullets: [],
    ctaLabel: '등기로 시작하기',
    ctaTab: null,
  },
];

export default function TutorialModal({
  open,
  isNewSignup = false,
  onClose,
  onGoTab,
}: TutorialModalProps) {
  const [step, setStep] = useState(0);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tutorial-title" onClick={onClose}>
      <div className="tutorial-modal" onClick={(e) => e.stopPropagation()}>
        <header className="tutorial-header">
          <div>
            {isNewSignup && <span className="badge badge-success">가입 완료 · +{POINTS_CONFIG.welcomeBonus}{POINTS_CONFIG.unit} 지급</span>}
            <p className="tutorial-kicker">등기로 이용 가이드</p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="가이드 닫기">
            ×
          </button>
        </header>

        <div className="tutorial-stepper" role="tablist" aria-label="가이드 단계">
          {STEPS.map((s, idx) => (
            <button
              key={s.badge}
              type="button"
              role="tab"
              aria-selected={idx === step}
              className={`tutorial-step-dot ${idx === step ? 'is-active' : idx < step ? 'is-done' : ''}`}
              onClick={() => setStep(idx)}
            >
              <span>{idx + 1}</span>
            </button>
          ))}
        </div>

        <div className="tutorial-body">
          <span className="badge badge-info">{current.badge}</span>
          <h2 id="tutorial-title" className="tutorial-title">{current.title}</h2>
          <p className="tutorial-desc">{current.desc}</p>

          {current.bullets.length > 0 ? (
            <ul className="tutorial-bullets">
              {current.bullets.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <div className="tutorial-policy-grid">
              <div className="policy-tile">
                <span>가입 웰컴</span>
                <strong className="text-primary-accent">+{POINTS_CONFIG.welcomeBonus}{POINTS_CONFIG.unit}</strong>
              </div>
              <div className="policy-tile">
                <span>최신 등기 공유</span>
                <strong className="text-primary-accent">+{POINTS_CONFIG.uploadReward}{POINTS_CONFIG.unit}</strong>
              </div>
              <div className="policy-tile">
                <span>PDF 열람</span>
                <strong>일 {POINTS_CONFIG.dailyFreeViews}회 무료 · 이후 -{POINTS_CONFIG.viewCost}{POINTS_CONFIG.unit}</strong>
              </div>
              <div className="policy-tile">
                <span>변동 알림 구독</span>
                <strong>{POINTS_CONFIG.freeWatchlistCount}건 무료 · 추가 -{POINTS_CONFIG.monitorCost}{POINTS_CONFIG.unit}/월</strong>
              </div>
            </div>
          )}
        </div>

        <footer className="tutorial-footer">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => (step > 0 ? setStep(step - 1) : onClose())}
          >
            {step > 0 ? '이전' : '건너뛰기'}
          </button>

          <div className="tutorial-footer-right">
            {current.ctaTab && onGoTab && (
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => {
                  onGoTab(current.ctaTab!);
                  onClose();
                }}
              >
                {current.ctaLabel}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => (isLast ? onClose() : setStep(step + 1))}
            >
              {isLast ? '시작하기' : '다음'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
