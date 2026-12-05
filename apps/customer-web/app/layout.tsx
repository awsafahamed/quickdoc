import type { Metadata, Viewport } from 'next';
import './styles.css';
import { SessionRefresh } from './session-refresh';
import { UiHost } from './ui';
import { ThemeSync } from './theme';
import { themeBootScript } from './theme-script';

export const metadata: Metadata = {
  icons: { icon: '/logo/tabibi-mark.svg' },
  title: 'QuickDoc | Print and Document Services',
  description: 'Choose print options, arrange delivery from eligible print shops, and explore document return services with QuickDoc.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head><body><ThemeSync /><SessionRefresh access="print-attest-access-token" refresh="print-attest-refresh-token" signInPath="/login" />{children}<UiHost /></body>
    </html>
  );
}
