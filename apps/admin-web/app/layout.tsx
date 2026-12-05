import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = {
  icons: { icon: '/logo/tabibi-mark.svg' },
  title: 'QuickDoc Super Admin',
  description: 'Marketplace operations and management',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
