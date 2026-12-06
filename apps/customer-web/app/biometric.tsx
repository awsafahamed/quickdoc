'use client';

import { useEffect, useState } from 'react';
import { biometricEnabled, biometricSupported, disableBiometricSignIn, enableBiometricSignIn } from './native';

const API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1').replace(/\/+$/, '');
const APP = 'customer' as const;
const ACCESS_KEY = 'print-attest-access-token';
const ASKED_KEY = 'tabibi-biometric-asked';

/** One-time offer, shown in the phone app after sign-in, to turn on fingerprint / face sign-in. */
export function BiometricOffer() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try { if (window.localStorage.getItem(ASKED_KEY)) return; } catch { return; }
      if (!(await biometricSupported()) || (await biometricEnabled(APP))) return;
      if (alive) setOpen(true);
    })();
    return () => { alive = false; };
  }, []);
  if (!open) return null;
  const close = () => { try { window.localStorage.setItem(ASKED_KEY, '1'); } catch { /* ignore */ } setOpen(false); };
  const enable = async () => {
    setBusy(true);
    const token = window.sessionStorage.getItem(ACCESS_KEY);
    if (token) await enableBiometricSignIn(APP, API, token);
    setBusy(false);
    close();
  };
  return (
    <div className="bio-layer" role="presentation">
      <div className="bio-card" role="dialog" aria-modal="true" aria-labelledby="bio-title">
        <h2 id="bio-title">Sign in faster</h2>
        <p>Use your fingerprint or face to sign back in, even after you sign out. Your password is never stored on the phone.</p>
        <div>
          <button type="button" className="bio-card__later" onClick={close}>Not now</button>
          <button type="button" className="bio-card__yes" disabled={busy} onClick={() => void enable()}>{busy ? 'Turning on…' : 'Turn on'}</button>
        </div>
      </div>
    </div>
  );
}

/** Toggle for the profile / security screen. Renders nothing on the website or on phones without biometrics. */
export function BiometricSetting() {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void (async () => { if (await biometricSupported()) { setSupported(true); setEnabled(await biometricEnabled(APP)); } })(); }, []);
  if (!supported) return null;
  const toggle = async () => {
    setBusy(true);
    if (enabled) { await disableBiometricSignIn(APP, API); setEnabled(false); }
    else {
      const token = window.sessionStorage.getItem(ACCESS_KEY);
      setEnabled(token ? await enableBiometricSignIn(APP, API, token) : false);
    }
    setBusy(false);
  };
  return (
    <div className="bio-setting">
      <span><strong>Fingerprint / face sign-in</strong><small>Sign back in with your biometrics after signing out.</small></span>
      <button type="button" role="switch" aria-checked={enabled} aria-label="Fingerprint or face sign-in" className={enabled ? 'is-on' : ''} disabled={busy} onClick={() => void toggle()}><i /></button>
    </div>
  );
}
