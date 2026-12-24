import type { Metadata, Viewport } from 'next';
import { Barlow_Condensed, Inter, JetBrains_Mono } from 'next/font/google';
import { AuthProvider } from '../hooks/useAuth';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const barlowCondensed = Barlow_Condensed({
  subsets: ['latin'],
  weight: ['600', '700', '800'],
  variable: '--font-display',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://krikbuzz-live.onrender.com'),
  title: 'Krikbuzz Live — Real-Time T20 Cricket Match Centre',
  description:
    'Live T20 ball-by-ball cricket match centre with sub-second WebSocket updates, reconnect replay, over predictions, moderated fan chat, and grounded match Q&A.',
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
  themeColor: '#101820',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${barlowCondensed.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
