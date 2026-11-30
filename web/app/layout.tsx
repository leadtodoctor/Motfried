import type { Metadata, Viewport } from 'next';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/components.css';
import '../styles/fields.css';
import '../styles/datepicker.css';
import '../styles/icons.css';
import '../styles/shell.css';
import '../styles/upload.css';
import '../styles/ops.css';
import '../styles/clinic.css';
import '../styles/clinic-results.css';
import '../styles/media.css';
import '../styles/chat.css';
import '../styles/tour.css';
import '../styles/guide.css';
import '../styles/auth.css';
import '../styles/motion.css';
import '../styles/loader.css';
import '../styles/print.css';
import { LoadingScreen } from '../components/shell/LoadingScreen';
import { LOADER_STORAGE_KEY } from '../lib/loader';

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
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        {/* Decides before first paint whether the loading curtain plays: once per browser session, never under reduced motion. */}
        <script dangerouslySetInnerHTML={{ __html: `(function(){var d=document.documentElement;try{if(sessionStorage.getItem(${JSON.stringify(LOADER_STORAGE_KEY)})||matchMedia('(prefers-reduced-motion: reduce)').matches){d.dataset.loader='skip'}else{d.classList.add('is-loading')}}catch(e){d.dataset.loader='skip'}})()` }} />
        <noscript><style>{`.loader{display:none}`}</style></noscript>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@300;400;500;600;700&family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=swap" />
      </head>
      <body>
        <LoadingScreen />
        {children}
      </body>
    </html>
  );
}
