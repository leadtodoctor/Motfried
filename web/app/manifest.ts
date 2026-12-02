import type { MetadataRoute } from 'next';
import { SITE_DESCRIPTION } from '../lib/seo';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'متفرّد CRM',
    short_name: 'متفرّد',
    description: SITE_DESCRIPTION,
    start_url: '/',
    display: 'standalone',
    dir: 'rtl',
    lang: 'ar',
    background_color: '#f8f6ff',
    theme_color: '#2d1b69',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
