'use client';

import { useEffect } from 'react';

let activeLocks = 0;
let savedOverflow = '';
let savedPaddingRight = '';

/**
 * 모달/팝업이 열려 있는 동안 배경 페이지의 스크롤을 완전히 잠그고,
 * 스크롤바가 사라질 때 발생하는 가로 흔들림(layout shift)을 방지합니다.
 */
export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;

    if (activeLocks === 0) {
      savedOverflow = document.body.style.overflow;
      savedPaddingRight = document.body.style.paddingRight;
      const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
      document.body.style.overflow = 'hidden';
      if (scrollbarWidth > 0) {
        document.body.style.paddingRight = `${scrollbarWidth}px`;
      }
    }
    activeLocks += 1;

    return () => {
      activeLocks = Math.max(0, activeLocks - 1);
      if (activeLocks === 0) {
        document.body.style.overflow = savedOverflow;
        document.body.style.paddingRight = savedPaddingRight;
      }
    };
  }, [locked]);
}
