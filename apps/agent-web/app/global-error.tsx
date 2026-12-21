'use client';

import { useEffect } from 'react';
import { reportError } from './monitoring';

/** Last-resort screen when the root layout itself fails. Reports the error, offers a reload. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { reportError(error, { digest: error.digest, boundary: 'global' }); }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', fontFamily: 'system-ui, -apple-system, sans-serif', color: '#0b1530', background: '#f6f7f9' }}>
        <main role="alert" style={{ maxWidth: 420, padding: 24, textAlign: 'center' }}>
          <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>Something went wrong</h1>
          <p style={{ margin: '0 0 20px', color: '#5b6479' }}>Please try again. If it keeps happening, contact support.</p>
          <button type="button" onClick={() => reset()} style={{ padding: '10px 18px', color: '#fff', background: '#1951fc', border: 0, borderRadius: 8, font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>Try again</button>
        </main>
      </body>
    </html>
  );
}
