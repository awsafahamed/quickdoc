'use client';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="status-page" role="alert">
      <img src="/logo/tabibi-logo.svg" alt="Tabibi" className="status-page__logo" />
      <p className="status-page__code">Oops</p>
      <h1>Something went wrong</h1>
      <p>Please try again. If it keeps happening, check your connection or contact support.</p>
      <button className="status-page__button" type="button" onClick={() => reset()}>Try again</button>
    </main>
  );
}
