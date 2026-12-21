import { Geist } from 'next/font/google';
import type { Metadata, Viewport } from 'next';
import './styles.css';
import './web-shell.css';
import { SessionRefresh } from './session-refresh';
import { UiHost } from './ui';
import { ThemeSync } from './theme';
import { themeBootScript } from './theme-script';
import { shellBootScript } from './shell-script';
import { Monitoring } from './monitoring';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });

export const metadata: Metadata = {
  title: 'Tabibi | Print and Document Services',
  description: 'Choose print options, arrange delivery from eligible print shops, and explore document return services with Tabibi.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#eef2f8',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={geist.variable} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: shellBootScript }} /><link rel="preconnect" href={new URL(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').origin} crossOrigin="" /><script dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head><body><ThemeSync /><SessionRefresh access="print-attest-access-token" refresh="print-attest-refresh-token" signInPath="/login" /><Monitoring />{children}<UiHost /></body>
    </html>
  );
}
