import type { MetadataRoute } from 'next';

/**
 * The web app manifest, served at /manifest.webmanifest (#3056), so Chrome on Android can install
 * the site to the home screen with its own name and icon, opening without the address bar.
 * The middleware matcher leaves `.webmanifest` and `.png` paths out of Clerk, so the manifest and
 * its icons load before sign-in. Colours are the navy theme's design tokens: the header
 * (`colorHeaderFrom`) for the status bar, the page (`colorBg`) for the launch screen.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Lifting Logbook',
    short_name: 'Logbook',
    description: 'Track your lifts.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#2c3e50',
    background_color: '#fafaf8',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
