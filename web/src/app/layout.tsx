import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { ServiceWorkerRegistrar } from '../components/ServiceWorkerRegistrar';
import { AuthProvider } from '../hooks/useAuth';
import './globals.css';

const inter = localFont({
  src: [
    { path: './fonts/inter-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/inter-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/inter-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './fonts/inter-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-sans',
  display: 'swap',
});

const barlowCondensed = localFont({
  src: [
    { path: './fonts/barlow-condensed-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './fonts/barlow-condensed-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: './fonts/barlow-condensed-latin-800-normal.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-display',
  display: 'swap',
});

const jetbrainsMono = localFont({
  src: [
    { path: './fonts/jetbrains-mono-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/jetbrains-mono-latin-600-normal.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL || 'https://krikbuzz-live-0dki.onrender.com'
  ),
  title: 'Krikbuzz Live — Real-Time T20 Cricket Match Centre',
  description:
    'Live T20 ball-by-ball cricket match centre with sub-second WebSocket updates, reconnect replay, over predictions, moderated fan chat, and grounded match Q&A.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/favicon.svg',
  },
  openGraph: {
    title: 'Krikbuzz Live — Real-Time T20 Cricket Match Centre',
    description:
      'Live ball-by-ball T20 scores, reconnect replay, over predictions, fan chat, and grounded AI commentary.',
    type: 'website',
    images: [{ url: '/og-card.svg', width: 1200, height: 630, alt: 'Krikbuzz Live Match Centre' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Krikbuzz Live — Real-Time T20 Cricket Match Centre',
    description:
      'Sub-second ball-by-ball T20 scores, reconnect replay, over predictions, and grounded AI.',
    images: ['/og-card.svg'],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#F6F4EF',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${barlowCondensed.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <ServiceWorkerRegistrar />
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
