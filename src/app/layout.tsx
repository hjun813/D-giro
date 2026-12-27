import type { Metadata } from 'next';
import { headers } from 'next/headers';
import './globals.css';
import IdleSessionGuard from '@/components/IdleSessionGuard';

export const metadata: Metadata = {
  title: '등기로 — 등기부등본 공유·열람 & 변동 알림',
  description: '공유된 등기 요약을 확인하고 관심 부동산의 확인된 등기신청 사건을 앱 알림으로 받아보세요.',
  icons: {
    icon: [
      { url: '/assets/images/favicon-light.png?v=2', media: '(prefers-color-scheme: light)' },
      { url: '/assets/images/favicon-dark.png?v=2', media: '(prefers-color-scheme: dark)' },
      { url: '/assets/images/favicon-light.png?v=2' },
    ],
    apple: '/assets/images/favicon-dark.png?v=2',
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const initialAuth = (await headers()).get('x-dgiro-initial-auth') === 'authenticated';
  return (
    <html lang="ko">
      <head>
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css"
        />
      </head>
      <body><IdleSessionGuard initialAuth={initialAuth}>{children}</IdleSessionGuard></body>
    </html>
  );
}
