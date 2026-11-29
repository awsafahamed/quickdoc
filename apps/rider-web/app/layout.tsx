import type { Metadata, Viewport } from 'next';
import './styles.css';
import './theme.css';
import { SessionRefresh } from './session-refresh';
import { UiHost } from './ui';

export const metadata: Metadata = {
  title: 'QuickDoc Rider',
  description: 'Print and attestation delivery operations',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0b0d10',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><SessionRefresh access="rider-access-token" refresh="rider-refresh-token" signInPath="/" />{children}<UiHost /></body></html>;
}
