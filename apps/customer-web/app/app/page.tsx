'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Start screen of the QuickDoc iOS/Android app. Signed-in customers (or guests with an active
 * session) go straight to their dashboard; everyone else chooses how to start.
 */
export default function AppStartPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let signedIn = false;
    try {
      signedIn = Boolean(window.localStorage.getItem('print-attest-refresh-token') && window.localStorage.getItem('print-attest-session'));
    } catch { /* storage unavailable */ }
    if (signedIn) router.replace('/dashboard');
    else setReady(true);
  }, [router]);

  if (!ready) return <main className="app-start app-start--loading" aria-busy="true"><img src="/logo/quickdoc-logo.svg" alt="QuickDoc" /></main>;

  return (
    <main className="app-start">
      <div className="app-start__hero">
        <img src="/logo/quickdoc-logo.svg" alt="QuickDoc" />
        <h1>Print, attest and deliver, from your phone.</h1>
        <p>Upload any document, choose a nearby print shop and track the rider live to your door. Book attestation pickups in a few taps.</p>
        <ul className="app-start__points">
          <li><span aria-hidden="true">🖨️</span>PDF, Word, PowerPoint and photos</li>
          <li><span aria-hidden="true">📍</span>Live rider tracking and delivery PIN</li>
          <li><span aria-hidden="true">💵</span>Pay cash on delivery</li>
        </ul>
      </div>
      <div className="app-start__actions">
        <button className="button button--primary" type="button" onClick={() => router.push('/register')}>Create account</button>
        <button className="button button--secondary" type="button" onClick={() => router.push('/login')}>Sign in</button>
        <button className="app-start__guest" type="button" onClick={() => router.push('/guest')}>Continue as guest →</button>
      </div>
    </main>
  );
}
