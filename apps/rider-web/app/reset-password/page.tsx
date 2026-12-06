'use client';

import { PasswordInput } from '../password-input';
import { FormEvent, useEffect, useState } from 'react';
import { ThemeToggle } from '../theme';

/** Opened from the password-reset email sent to riders. */
export default function RiderResetPasswordPage() {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setToken(new URLSearchParams(window.location.search).get('token') ?? ''); }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (password.length < 8) { setError('Use at least 8 characters for your new password.'); return; }
    if (password !== confirmation) { setError('The passwords do not match.'); return; }
    if (!token) { setError('This reset link is invalid. Request a new one from the sign-in screen.'); return; }
    setBusy(true);
    try {
      const apiUrl = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1').replace(/\/+$/, '');
      const response = await fetch(`${apiUrl}/auth/password/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(result?.message ?? 'This reset link is invalid or expired. Request a new one.');
      }
      setComplete(true);
    } catch (reason) {
      setError(reason instanceof TypeError ? 'Could not reach Tabibi. Check your connection and try again.' : reason instanceof Error ? reason.message : 'Password could not be changed.');
    } finally { setBusy(false); }
  };

  return <main className="rider-registration rider-reset"><ThemeToggle className="theme-toggle--corner" />
    <section className="rider-registration-copy"><span className="registration-mark"><img src="/logo/tabibi-logo.svg" alt="tabibi" /></span><p>RIDER PORTAL</p><h1>{complete ? 'You’re all set.' : 'Choose a new password.'}</h1><p>Reset links are single-use and expire after 30 minutes.</p></section>
    <section className="rider-registration-panel">
      <p className="step-label">Account recovery</p>
      <h2>{complete ? 'Password updated' : 'New password'}</h2>
      {complete
        ? <form onSubmit={(event) => { event.preventDefault(); window.location.assign('/'); }}><p className="rider-success" role="status">Your password has been changed. Sign in with your new password.</p><button type="submit">Go to sign in</button></form>
        : <form onSubmit={(event) => void submit(event)}>
          <label>New password<PasswordInput required minLength={8}  autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} placeholder="At least 8 characters" /></label>
          <label>Confirm new password<PasswordInput required minLength={8}  autoComplete="new-password" value={confirmation} onChange={(event) => { setConfirmation(event.target.value); setError(''); }} /></label>
          {error && <p className="registration-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy || !token}>{busy ? 'Saving…' : 'Update password'}</button>
          <button className="rider-auth-back" type="button" onClick={() => window.location.assign('/')}>← Back to sign in</button>
        </form>}
    </section>
  </main>;
}
