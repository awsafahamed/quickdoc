'use client';

/**
 * In-app replacements for the browser's native UI (confirm/alert boxes, <select> pickers, date
 * pickers). Inside the mobile apps those native controls look like the phone's system UI and break
 * the app's look; these render with the app's own design, as bottom sheets on phones.
 *
 * - confirmDialog() / alertDialog(): promise-based, callable from anywhere.
 * - toast(): short banner at the top (new notifications, saved, errors).
 * - <Select>: drop-in for <select>, opens a searchable bottom sheet.
 * - <DayPicker>: next N days as tappable chips.
 * Mount <UiHost /> once (in the root layout).
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './ui.css';

type DialogTone = 'default' | 'danger';
type DialogRequest = { id: number; title: string; body?: ReactNode; confirmLabel: string; cancelLabel: string | null; tone: DialogTone; resolve: (ok: boolean) => void };
type ToastTone = 'info' | 'success' | 'error';
type ToastItem = { id: number; title: string; body?: string; tone: ToastTone; action?: { label: string; onClick: () => void } };

let dialogs: DialogRequest[] = [];
let toasts: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

/** Ask the user to confirm. Resolves true for the confirm button, false for cancel/dismiss. */
export function confirmDialog(options: { title: string; body?: ReactNode; confirmLabel?: string; cancelLabel?: string; tone?: DialogTone }): Promise<boolean> {
  return new Promise((resolve) => {
    dialogs = [...dialogs, { id: nextId++, title: options.title, body: options.body, confirmLabel: options.confirmLabel ?? 'Confirm', cancelLabel: options.cancelLabel ?? 'Cancel', tone: options.tone ?? 'default', resolve }];
    emit();
  });
}

/** Show a message that only needs acknowledging. */
export function alertDialog(options: { title: string; body?: ReactNode; okLabel?: string }): Promise<void> {
  return new Promise((resolve) => {
    dialogs = [...dialogs, { id: nextId++, title: options.title, body: options.body, confirmLabel: options.okLabel ?? 'OK', cancelLabel: null, tone: 'default', resolve: () => resolve() }];
    emit();
  });
}

/** Short banner at the top of the screen. Errors stay a little longer. */
export function toast(options: { title: string; body?: string; tone?: ToastTone; action?: { label: string; onClick: () => void }; durationMs?: number }) {
  const item: ToastItem = { id: nextId++, title: options.title, body: options.body, tone: options.tone ?? 'info', action: options.action };
  toasts = [...toasts.slice(-2), item];
  emit();
  window.setTimeout(() => dismissToast(item.id), options.durationMs ?? (item.tone === 'error' ? 6500 : 4500));
}
function dismissToast(id: number) { toasts = toasts.filter((item) => item.id !== id); emit(); }
function closeDialog(id: number, ok: boolean) {
  const dialog = dialogs.find((item) => item.id === id);
  dialogs = dialogs.filter((item) => item.id !== id);
  emit();
  dialog?.resolve(ok);
}

const getDialogs = () => dialogs;
const getToasts = () => toasts;
const empty: never[] = [];

/** Mount once. Renders the dialog and toast layers. */
export function UiHost() {
  const dialogList = useSyncExternalStore(subscribe, getDialogs, () => empty);
  const toastList = useSyncExternalStore(subscribe, getToasts, () => empty);
  const top = dialogList[dialogList.length - 1];
  return <>
    <div className="ui-toasts" aria-live="polite" aria-atomic="false">
      {toastList.map((item) => <div key={item.id} className={`ui-toast ui-toast--${item.tone}`} role={item.tone === 'error' ? 'alert' : 'status'}>
        <span className="ui-toast__mark" aria-hidden="true">{item.tone === 'success' ? <Glyph d="M5 12.5l4.5 4.5L19 7.5" /> : item.tone === 'error' ? <Glyph d="M12 8v5M12 16.5v.5M12 3l9.5 17h-19z" /> : <Glyph d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />}</span>
        <span className="ui-toast__text"><strong>{item.title}</strong>{item.body && <small>{item.body}</small>}</span>
        {item.action && <button type="button" className="ui-toast__action" onClick={() => { item.action!.onClick(); dismissToast(item.id); }}>{item.action.label}</button>}
        <button type="button" className="ui-toast__close" aria-label="Dismiss" onClick={() => dismissToast(item.id)}><Glyph d="M6 6l12 12M18 6L6 18" /></button>
      </div>)}
    </div>
    {top && <DialogView key={top.id} dialog={top} />}
  </>;
}

function DialogView({ dialog }: { dialog: DialogRequest }) {
  const titleId = useId();
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { confirmRef.current?.focus(); }, [dialog.id]);
  useBackToClose(true, () => closeDialog(dialog.id, false));
  useBodyLock(true);
  return <div className="ui-layer">
    <button type="button" className="ui-backdrop" aria-label="Close" tabIndex={-1} onClick={() => closeDialog(dialog.id, false)} />
    <div className="ui-sheet ui-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
      <span className="ui-sheet__grip" aria-hidden="true" />
      <h2 id={titleId}>{dialog.title}</h2>
      {dialog.body && <div className="ui-dialog__body">{dialog.body}</div>}
      <div className="ui-dialog__actions">
        {dialog.cancelLabel !== null && <button type="button" className="ui-btn ui-btn--ghost" onClick={() => closeDialog(dialog.id, false)}>{dialog.cancelLabel}</button>}
        <button ref={confirmRef} type="button" className={`ui-btn ${dialog.tone === 'danger' ? 'ui-btn--danger' : 'ui-btn--primary'}`} onClick={() => closeDialog(dialog.id, true)}>{dialog.confirmLabel}</button>
      </div>
    </div>
  </div>;
}

/**
 * Phone back button / back gesture closes the open sheet instead of leaving the screen.
 * Opening adds one history entry; back pops it and closes. Escape also closes.
 */
// Pops we trigger ourselves (a sheet closed by a tap drops its history entry) arrive late, after
// the next sheet may already be open. Count them so they never close that next sheet.
let selfBacks = 0;
let ignoringPop = false;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (selfBacks <= 0) return;
    selfBacks -= 1;
    ignoringPop = true;
    window.setTimeout(() => { ignoringPop = false; }, 0);
  });
}

export function useBackToClose(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const marker = `sheet-${Math.random().toString(36).slice(2)}`;
    window.history.pushState({ ...(window.history.state ?? {}), tabibiSheet: marker }, '');
    let poppedByBack = false;
    const onPop = () => { if (ignoringPop) return; poppedByBack = true; closeRef.current(); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
      // Closed by a tap: drop the history entry we added so back still works normally.
      if (!poppedByBack && window.history.state?.tabibiSheet === marker) { selfBacks += 1; window.history.back(); }
    };
  }, [open]);
}

function useBodyLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [active]);
}

function Glyph({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

export type SelectOption = { value: string; label: string; hint?: string; disabled?: boolean };

/**
 * App-styled replacement for <select>. Same value/onChange contract; opens a bottom sheet with
 * the options (searchable when there are many).
 */
export function Select({ value, onChange, options, label, placeholder = 'Choose…', disabled, ariaLabel, className, searchable, id, compact, display }: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** Heading shown at the top of the sheet. */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  /** Show a search field (defaults to on for more than 8 options). */
  searchable?: boolean;
  id?: string;
  /** Narrow trigger (e.g. a country code beside a phone field). */
  compact?: boolean;
  /** Text for the trigger when it should differ from the option label (e.g. just "+94"). */
  display?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current = options.find((option) => option.value === value);
  const showSearch = searchable ?? options.length > 8;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? options.filter((option) => `${option.label} ${option.hint ?? ''}`.toLowerCase().includes(needle)) : options;
  }, [options, query]);
  const mounted = useMounted();
  useBodyLock(open);
  useBackToClose(open, () => setOpen(false));
  const pick = (next: string) => { onChange(next); setOpen(false); setQuery(''); };
  return <>
    <button id={id} type="button" className={`ui-select ${compact ? 'ui-select--compact' : ''} ${className ?? ''}`} disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel ? `${ariaLabel}: ${current?.label ?? placeholder}` : undefined} onClick={() => setOpen(true)}>
      <span className={current ? '' : 'ui-select__placeholder'}>{current ? (display ?? current.label) : placeholder}</span>
      <Glyph d="M6 9l6 6 6-6" />
    </button>
    {open && mounted && createPortal(<div className="ui-layer">
      <button type="button" className="ui-backdrop" aria-label="Close" tabIndex={-1} onClick={() => setOpen(false)} />
      <div className="ui-sheet ui-picker" role="dialog" aria-modal="true" aria-label={label ?? ariaLabel ?? 'Choose an option'}>
        <span className="ui-sheet__grip" aria-hidden="true" />
        <div className="ui-picker__head"><h2>{label ?? ariaLabel ?? 'Choose'}</h2><button type="button" className="ui-icon-btn" aria-label="Close" onClick={() => setOpen(false)}><Glyph d="M6 6l12 12M18 6L6 18" /></button></div>
        {showSearch && <input className="ui-picker__search" type="search" autoFocus placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />}
        <ul className="ui-picker__list" role="listbox" aria-activedescendant={current ? `opt-${current.value}` : undefined}>
          {filtered.map((option) => <li key={option.value} role="option" aria-selected={option.value === value}>
            <button type="button" disabled={option.disabled} className={option.value === value ? 'is-selected' : ''} onClick={() => pick(option.value)} autoFocus={!showSearch && option.value === value}>
              <span><strong>{option.label}</strong>{option.hint && <small>{option.hint}</small>}</span>
              {option.value === value && <Glyph d="M5 12.5l4.5 4.5L19 7.5" />}
            </button>
          </li>)}
          {!filtered.length && <li className="ui-picker__empty">No matches</li>}
        </ul>
      </div>
    </div>, document.body)}
  </>;
}

/** Two to four mutually exclusive choices as one tappable control (better than a picker for few options). */
export function Segmented({ value, onChange, options, ariaLabel, disabled }: { value: string; onChange: (value: string) => void; options: SelectOption[]; ariaLabel: string; disabled?: boolean }) {
  return <div className="ui-segmented" role="radiogroup" aria-label={ariaLabel}>
    {options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={option.value === value} disabled={disabled || option.disabled} className={option.value === value ? 'is-selected' : ''} onClick={() => onChange(option.value)}>
      {option.label}{option.hint && <small>{option.hint}</small>}
    </button>)}
  </div>;
}

/** The next `days` days (from `min`, YYYY-MM-DD) as chips. */
export function DayPicker({ value, onChange, min, days = 14, ariaLabel = 'Choose a day' }: { value: string; onChange: (value: string) => void; min: string; days?: number; ariaLabel?: string }) {
  const list = useMemo(() => {
    const local = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const now = new Date();
    const todayIso = local(now);
    const tomorrowIso = local(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const start = new Date(`${min}T00:00:00`);
    return Array.from({ length: days }, (_, index) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const iso = local(date);
      const label = iso === todayIso ? 'Today' : iso === tomorrowIso ? 'Tomorrow' : date.toLocaleDateString(undefined, { weekday: 'short' });
      return { iso, label, day: date.getDate(), month: date.toLocaleDateString(undefined, { month: 'short' }) };
    });
  }, [min, days]);
  return <div className="ui-days" role="radiogroup" aria-label={ariaLabel}>
    {list.map((item) => <button key={item.iso} type="button" role="radio" aria-checked={item.iso === value} className={item.iso === value ? 'is-selected' : ''} onClick={() => onChange(item.iso)}>
      <small>{item.label}</small><strong>{item.day}</strong><small>{item.month}</small>
    </button>)}
  </div>;
}

function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}
