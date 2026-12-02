import type { MetadataRoute } from 'next';
import { SITE_URL } from '../lib/seo';

/** The homepage and the sign-up / sign-in pages are for search engines; every company's own pages are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/register', '/login', '/privacy'],
        disallow: ['/api/', '/a/', '/dr/', '/clinic/', '/campaign/', '/platform', '/welcome', '/forgot-password', '/reset-password', '/verify-email', '/change-password'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
