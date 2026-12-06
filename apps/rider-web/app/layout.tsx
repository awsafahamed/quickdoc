import type { Metadata, Viewport } from 'next';
import './styles.css';
import './theme.css';
import { SessionRefresh } from './session-refresh';
import { UiHost } from './ui';
import { ThemeSync } from './theme';
import { themeBootScript } from './theme-script';

export const metadata: Metadata = {
  icons: { icon: '/logo/tabibi-mark.svg' },
  title: 'Tabibi Rider',
  description: 'Print and attestation delivery operations',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#000000',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning><head><link rel="preconnect" href={new URL(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').origin} crossOrigin="" /><script dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head><body><ThemeSync /><SessionRefresh access="rider-access-token" refresh="rider-refresh-token" signInPath="/" />{children}<UiHost /></body></html>;
}
