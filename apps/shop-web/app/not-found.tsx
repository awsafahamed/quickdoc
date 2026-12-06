import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="status-page">
      <img src="/logo/tabibi-logo.svg" alt="Tabibi" className="status-page__logo" />
      <p className="status-page__code">404</p>
      <h1>We can’t find that page</h1>
      <p>The link may be old or the page may have moved.</p>
      <Link className="status-page__button" href="/">Go to home</Link>
    </main>
  );
}
