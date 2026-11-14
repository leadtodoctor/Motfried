import type { Metadata, Viewport } from 'next';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/components.css';
import '../styles/shell.css';
import '../styles/auth.css';
import '../styles/motion.css';

export const metadata: Metadata = {
  title: 'متفرّد — لوحة التحكم',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#2d1b69',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Arabic, right-to-left from the first byte; a pinned theme is applied before first paint (see lib/theme.ts).
    <html lang="ar" dir="rtl">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;600;700&family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
