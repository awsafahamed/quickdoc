'use client';

import { FormEvent, useEffect, useState } from 'react';
import { ThemeToggle } from '../theme';
import { useRouter } from 'next/navigation';
import { authFailureMessage, authResponseError } from '../auth-errors';
import { isInternationalPhone, PhoneInput } from '../phone-input';

/** Checkout without an account: name and phone are enough to print, deliver and track. */
export default function GuestCheckoutPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [next, setNext] = useState<'print' | 'attest'>('print');

  useEffect(() => {
    const requested = new URL(window.location.href).searchParams.get('next');
    if (requested === 'attest') setNext('attest');
    // Already signed in (guest or account) on this device: carry on where they were.
    if (window.localStorage.getItem('print-attest-refresh-token') && window.localStorage.getItem('print-attest-session')) {
      router.replace(`/dashboard?view=${requested === 'attest' ? 'attest' : 'print'}`);
    }
  }, [router]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (name.trim().length < 2) { setError('Enter your name so the rider knows who to ask for.'); return; }
    if (!isInternationalPhone(phone)) { setError('Choose your country and enter your mobile number so we can reach you about the order.'); return; }
    if (!consent) { setError('Accept the Terms and Privacy Policy to continue.'); return; }
    setLoading(true);
    try {
      const apiUrl = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1').replace(/\/+$/, '');
      const response = await fetch(`${apiUrl}/auth/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), phone: phone.trim() }),
      });
      if (!response.ok) throw new Error(await authResponseError(response, 'Guest checkout could not be started.'));
      const result = await response.json() as { data: { accessToken: string; refreshToken: string } };
      window.sessionStorage.setItem('print-attest-access-token', result.data.accessToken);
      window.localStorage.setItem('print-attest-refresh-token', result.data.refreshToken);
      window.localStorage.setItem('print-attest-session', JSON.stringify({ name: name.trim(), email: '', phone: phone.trim(), guest: true }));
      router.push(`/dashboard?view=${next}`);
    } catch (caught) {
      setError(authFailureMessage(caught, 'Guest checkout could not be started.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-brand"><img src="/logo/tabibi-logo.svg" alt="tabibi" /></div><ThemeToggle className="theme-toggle--corner" />
      <section className="auth-panel">
        <p className="section-label">Guest checkout</p>
        <h1>Order without an account.</h1>
        <p className="auth-copy">Just your name and phone number. You can track your order on this device and save an account any time to keep your history.</p>
        <form onSubmit={submit}>
          <label className="field-label">Your name<input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Kasun Perera" /></label>
          <PhoneInput label="Mobile number" value={phone} onChange={setPhone} />
          <label className="consent-row"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>I agree to the <a href="/terms" target="_blank" rel="noopener">Terms</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="button button--primary auth-submit" type="submit" disabled={loading}>{loading ? 'Starting…' : 'Continue as guest'} <span>→</span></button>
        </form>
        <ul className="guest-points">
          <li>Pay the rider in cash on delivery</li>
          <li>Get your delivery PIN and live rider tracking</li>
          <li>Save an account later to see orders on any device</li>
        </ul>
        <button className="auth-back" type="button" onClick={() => router.push('/login')}>Have an account? Sign in</button>
      </section>
    </main>
  );
}
