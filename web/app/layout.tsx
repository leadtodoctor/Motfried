import type { Metadata, Viewport } from 'next';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/components.css';
import '../styles/shell.css';

export const metadata: Metadata = {
  title: 'متفرّد — لوحة التحكم',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Arabic, right-to-left from the first byte; a pinned theme is applied before first paint (see lib/theme.ts).
    <html lang="ar" dir="rtl" className="dark">
      <head>
        
      </head>
      <body>{children}</body>
    </html>
  );
}
