'use client';

import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

export type TourStep = {
  /** Short label shown in the step list, e.g. "Orders". */
  label: string;
  title: string;
  body: string;
  /** CSS selector of the element to highlight; the card is centred when it is missing or hidden. */
  target?: string;
  /** Runs when the step opens, e.g. to show the page being described. */
  onEnter?: () => void;
};

type Rect = { top: number; left: number; width: number; height: number };

function visibleRect(selector?: string): Rect | null {
  if (!selector || typeof document === 'undefined') return null;
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (box.width < 4 || box.height < 4 || box.right < 0 || box.left > window.innerWidth) return null;
  return { top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12 };
}

/** Whether this tour was already finished or skipped on this device. */
export function tourSeen(storageKey: string): boolean {
  try { return window.localStorage.getItem(storageKey) === 'done'; } catch { return true; }
}

/**
 * Guided first-run walkthrough: a spotlight on each part of the workspace with a card that
 * explains it. Shows "Step N of M", the step names, and Back / Next / Skip tour.
 */
export function OnboardingTour({ steps, storageKey, open, onClose }: { steps: TourStep[]; storageKey: string; open: boolean; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const step = steps[index];

  const finish = useCallback(() => {
    try { window.localStorage.setItem(storageKey, 'done'); } catch { /* private mode */ }
    setIndex(0);
    onClose();
  }, [onClose, storageKey]);

  useEffect(() => { if (open) setIndex(0); }, [open]);
  useEffect(() => { if (open) step?.onEnter?.(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index]);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => setRect(visibleRect(step?.target));
    update();
    const timer = window.setTimeout(update, 120);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [open, index, step?.target]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
      if (event.key === 'ArrowRight') setIndex((value) => Math.min(value + 1, steps.length - 1));
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(value - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, finish, steps.length]);

  if (!open || !step) return null;
  const last = index === steps.length - 1;
  // Place the card beside the highlighted element when there is room, otherwise centre it.
  const cardStyle: React.CSSProperties = rect && window.innerWidth > 760
    ? { top: Math.min(Math.max(rect.top, 16), window.innerHeight - 330), left: Math.min(rect.left + rect.width + 18, window.innerWidth - 400) }
    : {};
  return (
    <div className="tour-layer" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect ? <div className="tour-spotlight" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} /> : <div className="tour-dim" />}
      <section className={`tour-card ${rect && window.innerWidth > 760 ? 'tour-card--anchored' : ''}`} style={cardStyle}>
        <div className="tour-card__top">
          <span className="tour-card__count">Step {index + 1} of {steps.length}</span>
          <button className="tour-skip" type="button" onClick={finish}>Skip tour</button>
        </div>
        <ol className="tour-steps" aria-label="Tour steps">
          {steps.map((item, position) => <li key={item.label} className={position === index ? 'current' : position < index ? 'done' : ''}><button type="button" onClick={() => setIndex(position)} aria-current={position === index ? 'step' : undefined}>{item.label}</button></li>)}
        </ol>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.body}</p>
        <div className="tour-progress" aria-hidden="true"><span style={{ width: `${((index + 1) / steps.length) * 100}%` }} /></div>
        <div className="tour-actions">
          {index > 0 ? <button className="tour-back" type="button" onClick={() => setIndex(index - 1)}>← Back</button> : <span />}
          <button className="tour-next" type="button" autoFocus onClick={() => (last ? finish() : setIndex(index + 1))}>{last ? 'Get started' : 'Next →'}</button>
        </div>
      </section>
    </div>
  );
}
