import type { Metadata, Viewport } from 'next';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/links.css';
import '../styles/components.css';
import '../styles/fields.css';
import '../styles/datepicker.css';
import '../styles/icons.css';
import '../styles/shell.css';
import '../styles/upload.css';
import '../styles/ops.css';
import '../styles/clinic.css';
import '../styles/clinic-results.css';
import '../styles/clinic-board.css';
import '../styles/media.css';
import '../styles/chat.css';
import '../styles/tour.css';
import '../styles/guide.css';
import '../styles/auth.css';
import '../styles/motion.css';
import '../styles/loader.css';
import '../styles/print.css';
import { LoadingScreen } from '../components/shell/LoadingScreen';
import { ConfirmHost } from '../components/ui/ConfirmHost';
import { LOADER_STORAGE_KEY } from '../lib/loader';
import { TOP_LEVEL } from '../lib/form-path';
import { KEYWORDS, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '../lib/seo';

/** What every page says about the site; the dashboard and the companies' own pages override robots with noindex. */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: KEYWORDS,
  authors: [{ name: SITE_NAME, url: SITE_URL }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  category: 'business',
  formatDetection: { telephone: false, email: false, address: false },
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: 'متفرّد CRM',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    locale: 'ar_EG',
    images: [{ url: '/brand/og.png', width: 1200, height: 630, alt: 'متفرّد CRM — نظام إدارة العملاء المحتملين ومراكز الاتصال' }],
  },
  twitter: { card: 'summary_large_image', title: SITE_TITLE, description: SITE_DESCRIPTION, images: ['/brand/og.png'] },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 } },
  // Google Search Console: set GOOGLE_SITE_VERIFICATION to the code it gives (the HTML-tag method)
  ...(process.env.GOOGLE_SITE_VERIFICATION ? { verification: { google: process.env.GOOGLE_SITE_VERIFICATION } } : {}),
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
        {/* Decides before first paint whether the loading curtain plays: once per browser session, never under reduced motion, never on a public lead form. */}
        <script dangerouslySetInnerHTML={{ __html: `(function(){var d=document.documentElement;try{var p=location.pathname,s=p.split('/'),t=${JSON.stringify(TOP_LEVEL)},f0='';try{f0=decodeURIComponent(s[1]||'').toLowerCase()}catch(e){}var form=/^\/(f|dr)\//.test(p)||(s.length===3&&s[1]&&s[2]&&t.indexOf(f0)<0&&f0.indexOf('.')<0);if(form||sessionStorage.getItem(${JSON.stringify(LOADER_STORAGE_KEY)})||matchMedia('(prefers-reduced-motion: reduce)').matches){d.dataset.loader='skip'}else{d.classList.add('is-loading')}}catch(e){d.dataset.loader='skip'}})()` }} />
        <noscript><style>{`.loader{display:none}`}</style></noscript>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@300;400;500;600;700&family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=swap" />
      </head>
      <body>
        <LoadingScreen />
        {children}
        <ConfirmHost />
      </body>
    </html>
  );
}
