import type { Metadata, Viewport } from 'next';
import './styles.css';
import './theme.css';
import { SessionRefresh } from './session-refresh';
import { UiHost } from './ui';
import { ThemeSync } from './theme';
import { themeBootScript } from './theme-script';

export const metadata: Metadata = {
  icons: { icon: '/logo/tabibi-mark.svg' },
  title: 'QuickDoc Rider',
  description: 'Print and attestation delivery operations',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#06122E',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head><body><ThemeSync /><SessionRefresh access="rider-access-token" refresh="rider-refresh-token" signInPath="/" />{children}<UiHost /></body></html>;
}
