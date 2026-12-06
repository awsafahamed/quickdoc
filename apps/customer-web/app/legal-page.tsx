import Link from 'next/link';
import type { ReactNode } from 'react';

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="legal-page">
      <Link href="/" className="legal-page__brand" aria-label="Tabibi home"><img src="/logo/tabibi-logo.svg" alt="Tabibi" /></Link>
      <article className="legal-page__body">
        <h1>{title}</h1>
        <p className="legal-page__updated">Last updated {updated}</p>
        {children}
        <p className="legal-page__nav"><Link href="/terms">Terms of Service</Link> · <Link href="/privacy">Privacy Policy</Link> · <Link href="/login">Back to sign in</Link></p>
      </article>
    </main>
  );
}
