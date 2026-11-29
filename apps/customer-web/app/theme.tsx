'use client';

/**
 * Light / dark / system theme shared by the QuickDoc apps. The choice is saved per device; the
 * inline script in <head> applies it before first paint (no flash). In the mobile apps the native
 * status bar follows the theme too.
 */
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'quickdoc-theme';
const COLORS = { light: '#f6f8fa', dark: '#0b1220' };

export function resolvedTheme(): 'light' | 'dark' {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function readChoice(): ThemeChoice {
  try { const value = localStorage.getItem(KEY); return value === 'dark' || value === 'system' ? value : 'light'; } catch { return 'light'; }
}

function apply(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const theme = dark ? 'dark' : 'light';
  const root = document.documentElement;
  if (root.dataset.theme !== theme) {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    window.dispatchEvent(new CustomEvent('quickdoc-theme', { detail: theme }));
  }
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', COLORS[theme]));
  // Native status bar (Capacitor). Style DARK = light text, for a dark background.
  const cap = (window as unknown as { Capacitor?: { nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>; PluginHeaders?: { name: string }[] } }).Capacitor;
  if (cap?.nativePromise && (cap.PluginHeaders ?? []).some((plugin) => plugin.name === 'StatusBar')) {
    void cap.nativePromise('StatusBar', 'setStyle', { style: dark ? 'DARK' : 'LIGHT' }).catch(() => undefined);
    void cap.nativePromise('StatusBar', 'setBackgroundColor', { color: COLORS[theme] }).catch(() => undefined);
  }
}

/** Mount once: keeps the theme in sync with the saved choice and the phone's setting. */
export function ThemeSync() {
  useEffect(() => {
    apply(readChoice());
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (readChoice() === 'system') apply('system'); };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return null;
}

/** Current choice plus a setter, for the appearance setting. */
export function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>('light');
  useEffect(() => setChoice(readChoice()), []);
  return [choice, (next) => {
    try { localStorage.setItem(KEY, next); } catch { /* private mode: still apply for this visit */ }
    setChoice(next);
    apply(next);
  }];
}

/** Re-render when the resolved theme changes (e.g. to swap map tiles). */
export function useResolvedTheme(): 'light' | 'dark' {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    setTheme(resolvedTheme());
    const onTheme = () => setTheme(resolvedTheme());
    window.addEventListener('quickdoc-theme', onTheme);
    return () => window.removeEventListener('quickdoc-theme', onTheme);
  }, []);
  return theme;
}

/** One-tap light/dark switch for the top bar (and the sign-in screens). */
export function ThemeToggle({ className }: { className?: string }) {
  const [, setChoice] = useThemeChoice();
  const theme = useResolvedTheme();
  const dark = theme === 'dark';
  return <button type="button" className={`theme-toggle ${className ?? ''}`} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} title={dark ? 'Light theme' : 'Dark theme'} onClick={() => setChoice(dark ? 'light' : 'dark')}>
    {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
  </button>;
}
