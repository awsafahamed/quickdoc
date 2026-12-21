import { Geist } from 'next/font/google';
import type { Metadata } from 'next';
import './styles.css';
import './web-shell.css';
import { shellBootScript } from './shell-script';
import { Monitoring } from './monitoring';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });

export const metadata: Metadata = {
  title: 'Tabibi Attestation',
  description: 'Attestation processing and custody workspace',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={geist.variable} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: shellBootScript }} /></head><body><Monitoring />{children}</body></html>;
}
