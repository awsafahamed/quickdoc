import { Geist } from 'next/font/google';
import type { Metadata } from 'next';
import './styles.css';
import './web-shell.css';
import { SessionRefresh } from './session-refresh';
import { shellBootScript } from './shell-script';
import { Monitoring } from './monitoring';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });

export const metadata: Metadata = {
  title: 'Tabibi Shop Portal',
  description: 'Printing shop operations workspace',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={geist.variable} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: shellBootScript }} /></head><body><SessionRefresh access="shop-access-token" refresh="shop-refresh-token" signInPath="/" /><Monitoring />{children}</body></html>;
}
