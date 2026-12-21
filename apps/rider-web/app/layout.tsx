import { Geist } from 'next/font/google';
import type { Metadata, Viewport } from 'next';
import './styles.css';
import './theme.css';
import './web-shell.css';
import { SessionRefresh } from './session-refresh';
import { UiHost } from './ui';
import { ThemeSync } from './theme';
import { themeBootScript } from './theme-script';
import { shellBootScript } from './shell-script';
import { Monitoring } from './monitoring';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });

export const metadata: Metadata = {
  title: 'Tabibi Rider',
  description: 'Print and attestation delivery operations',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0b1220',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={geist.variable} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: shellBootScript }} /><link rel="preconnect" href={new URL(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').origin} crossOrigin="" /><script dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head><body><ThemeSync /><SessionRefresh access="rider-access-token" refresh="rider-refresh-token" signInPath="/" /><Monitoring />{children}<UiHost /></body></html>;
}
