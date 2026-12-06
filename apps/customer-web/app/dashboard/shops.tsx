'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { detectCurrentAddress, geocodeAddress, type CurrentAddress } from '../geocode';
import { LiveMap } from '../live-map';
import { currentPosition } from '../native';
import { QuantityStepper } from './print-request';
import { Select } from '../ui';
import { Clock, MapPin, Navigation, Phone, Printer, Share2, ShoppingBag, Star } from 'lucide-react';

const apiBase = () => (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1').replace(/\/+$/, '');
const money = (value: number) => `LKR ${value.toFixed(2)}`;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

async function readError(response: Response, fallback: string) {
  const result = await response.json().catch(() => null) as { message?: string | string[] } | null;
  const message = Array.isArray(result?.message) ? result?.message.join(' ') : result?.message;
  return new Error(message || fallback);
}

type DirectoryShop = { id: string; name: string; logoUrl?: string | null; address: string; distanceKm: number | null; rating: number; reviewCount: number; isOpen: boolean; productCount: number; catalogCount: number; colourPrinting: boolean };
type Product = { id: string; name: string; category: string; description: string | null; price: number; unit: string; inStock: boolean; stock: number | null };
type Storefront = DirectoryShop & {
  phone: string; latitude: number; longitude: number; estimatedMinutes: number;
  services: { code: string; name: string; description: string; price: number }[];
  printPrices: { paperSize: string; colour: boolean; duplex: boolean; pricePerSide: number }[];
  openingHours: { dayOfWeek: number; opensAt: string; closesAt: string; isClosed: boolean }[];
  products: Product[];
  reviews: { id: string; rating: number; comment: string | null; createdAt: string; author: string }[];
  catalog: { id: string; name: string; description: string | null; pageCount: number | null; folder: { name: string } | null }[];
};
type SavedAddress = { id: string; label: string; line: string; latitude?: number | string | null; longitude?: number | string | null };
export type PlacedShopOrder = { id: string; reference: string; status: string };

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
const distanceLabel = (km: number) => (km < 0.1 ? 'Nearby' : km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

/** Shop picture uploaded by the shop, or its initials until it has one (or if the picture fails to load). */
export function ShopAvatar({ name, logoUrl, large }: { name: string; logoUrl?: string | null; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <span className={`shop-avatar ${large ? 'shop-avatar--large' : ''}`}>
    {logoUrl && !failed
      ? <img src={`${apiBase()}${logoUrl}`} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      : initialsOf(name)}
  </span>;
}

function Stars({ rating, count }: { rating: number; count: number }) {
  return <span className="stars" aria-label={count ? `${rating.toFixed(1)} out of 5 from ${count} review${count === 1 ? '' : 's'}` : 'No reviews yet'}>
    <span aria-hidden="true">★</span>{count ? <><strong>{rating.toFixed(1)}</strong><small>({count})</small></> : <small>New</small>}
  </span>;
}

/** Customer "Shops" page: every shop, then each shop's page with prices, items, catalogue and reviews. */
export function ShopsView({ addresses, onPrintAtShop, onOrderPlaced }: { addresses: SavedAddress[]; onPrintAtShop: (shopId: string) => void; onOrderPlaced: (order: PlacedShopOrder) => void }) {
  const [shops, setShops] = useState<DirectoryShop[]>([]);
  const [search, setSearch] = useState('');
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const query = new URLSearchParams({ ...(search.trim() ? { search: search.trim() } : {}), ...(here ? { lat: String(here.latitude), lng: String(here.longitude) } : {}) });
      fetch(`${apiBase()}/shops/directory?${query}`, { signal: controller.signal })
        .then(async (response) => { if (!response.ok) throw await readError(response, 'Shops could not be loaded.'); return response.json() as Promise<{ data: DirectoryShop[] }>; })
        .then((result) => { setShops(result.data); setError(''); })
        .catch((cause: unknown) => { if (!(cause instanceof DOMException)) setError(cause instanceof Error ? cause.message : 'Shops could not be loaded.'); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, search ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [search, here]);

  // Sort by distance when location is already allowed; never prompt just for browsing.
  useEffect(() => {
    const permissions = (navigator as Navigator & { permissions?: { query: (d: { name: string }) => Promise<{ state: string }> } }).permissions;
    permissions?.query({ name: 'geolocation' }).then((status) => { if (status.state === 'granted') void currentPosition({ highAccuracy: false }).then(setHere).catch(() => undefined); }).catch(() => undefined);
  }, []);

  if (openId) return <ShopPage shopId={openId} here={here} addresses={addresses} onBack={() => setOpenId(null)} onPrintAtShop={onPrintAtShop} onOrderPlaced={onOrderPlaced} />;

  return <section className="simple-page shops-page">
    <p className="section-label">Shops</p><h1>Print shops near you</h1>
    <p className="simple-page__description">See each shop’s prices, ratings, ready-to-print documents and the stationery they sell. Order prints, items or both.</p>
    <div className="shops-toolbar">
      <label className="shops-search"><span className="sr-only">Search shops</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by shop name or area" /></label>
      <button className="button button--secondary button--small" type="button" onClick={() => void currentPosition({ highAccuracy: false }).then(setHere).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Location is not available.'))}>{here ? 'Sorted by distance' : 'Near me'}</button>
    </div>
    {error && <p className="flow-error" role="alert">{error}</p>}
    {loading && !shops.length ? <div className="shop-grid">{[0, 1, 2].map((key) => <div key={key} className="shop-tile shop-tile--loading" aria-hidden="true" />)}</div>
      : shops.length ? <div className="shop-grid">{shops.map((shop) => <button key={shop.id} type="button" className={`shop-tile ${shop.isOpen ? '' : 'shop-tile--closed'}`} onClick={() => setOpenId(shop.id)}>
        <span className="shop-tile__head"><ShopAvatar name={shop.name} logoUrl={shop.logoUrl} /><span className="shop-tile__name"><strong>{shop.name}</strong><small>{shop.address}</small></span><span className={`open-pill ${shop.isOpen ? 'open-pill--open' : ''}`}>{shop.isOpen ? 'Open' : 'Closed'}</span></span>
        <span className="shop-tile__meta"><span className="meta-item meta-item--rating"><Star aria-hidden="true" />{shop.reviewCount ? <><strong>{shop.rating.toFixed(1)}</strong><small>({shop.reviewCount})</small></> : <small>New</small>}</span>{shop.distanceKm !== null && <span className="shop-tile__dist"><MapPin aria-hidden="true" />{distanceLabel(shop.distanceKm)}</span>}</span>
        <span className="shop-tile__tags">{shop.colourPrinting && <em>Colour</em>}{shop.productCount > 0 && <em>{shop.productCount} items for sale</em>}{shop.catalogCount > 0 && <em>{shop.catalogCount} documents</em>}</span>
      </button>)}</div>
      : <div className="empty-panel"><h3>No shops found</h3><p>Try another name or area.</p></div>}
  </section>;
}

function ShopPage({ shopId, here, addresses, onBack, onPrintAtShop, onOrderPlaced }: { shopId: string; here: { latitude: number; longitude: number } | null; addresses: SavedAddress[]; onBack: () => void; onPrintAtShop: (shopId: string) => void; onOrderPlaced: (order: PlacedShopOrder) => void }) {
  const [shop, setShop] = useState<Storefront | null>(null);
  const [error, setError] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [checkout, setCheckout] = useState(false);
  const [category, setCategory] = useState('All');

  useEffect(() => {
    const query = here ? `?lat=${here.latitude}&lng=${here.longitude}` : '';
    fetch(`${apiBase()}/shops/${shopId}/storefront${query}`)
      .then(async (response) => { if (!response.ok) throw await readError(response, 'This shop could not be loaded.'); return response.json() as Promise<{ data: Storefront }>; })
      .then((result) => setShop(result.data))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'This shop could not be loaded.'));
  }, [shopId, here]);

  const lines = useMemo(() => Object.entries(cart).filter(([, quantity]) => quantity > 0).map(([productId, quantity]) => ({ productId, quantity, product: shop?.products.find((product) => product.id === productId) })).filter((line) => line.product), [cart, shop]);
  const itemsTotal = lines.reduce((sum, line) => sum + line.quantity * (line.product?.price ?? 0), 0);
  const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const categories = ['All', ...new Set((shop?.products ?? []).map((product) => product.category))];
  const today = new Date().getDay();
  const hoursToday = shop?.openingHours.find((hours) => hours.dayOfWeek === today);
  const priceOf = (paperSize: string, colour: boolean, duplex: boolean) => shop?.printPrices.find((price) => price.paperSize === paperSize && price.colour === colour && price.duplex === duplex)?.pricePerSide;

  if (error) return <section className="simple-page"><button className="back-link" type="button" onClick={onBack}><span>←</span> All shops</button><p className="flow-error" role="alert">{error}</p></section>;
  if (!shop) return <section className="simple-page"><button className="back-link" type="button" onClick={onBack}><span>←</span> All shops</button><div className="loading-panel" role="status">Loading shop…</div></section>;

  return <section className="simple-page shop-page">
    <button className="back-link" type="button" onClick={onBack}><span>←</span> All shops</button>
    <header className="shop-hero panel">
      <div className="shop-hero__title">
        <ShopAvatar name={shop.name} logoUrl={shop.logoUrl} large />
        <div className="shop-hero__name">
          <h1>{shop.name}</h1>
          <p className="shop-hero__meta">
            <span className="meta-item meta-item--rating"><Star aria-hidden="true" />{shop.reviewCount ? <><strong>{shop.rating.toFixed(1)}</strong><small>({shop.reviewCount})</small></> : <small>New</small>}</span>
            <span className={`open-pill ${shop.isOpen ? 'open-pill--open' : ''}`}>{shop.isOpen ? 'Open now' : 'Closed'}</span>
            {hoursToday && !hoursToday.isClosed && <span className="meta-item"><Clock aria-hidden="true" />{hoursToday.opensAt}–{hoursToday.closesAt}</span>}
            {shop.distanceKm !== null && <span className="meta-item"><MapPin aria-hidden="true" />{distanceLabel(shop.distanceKm)}</span>}
          </p>
        </div>
      </div>
      <p className="shop-hero__address"><MapPin aria-hidden="true" /><span>{shop.address}</span></p>
      <button className="button button--primary shop-hero__print" type="button" disabled={!shop.isOpen} onClick={() => onPrintAtShop(shop.id)}><Printer aria-hidden="true" />Print a document here</button>
      <nav className="shop-actions" aria-label="Shop actions">
        <a className="shop-action" href={`tel:${shop.phone}`}><span className="shop-action__icon"><Phone aria-hidden="true" /></span>Call</a>
        <a className="shop-action" href={`https://www.google.com/maps/dir/?api=1&destination=${shop.latitude},${shop.longitude}`} target="_blank" rel="noreferrer"><span className="shop-action__icon"><Navigation aria-hidden="true" /></span>Directions</a>
        {shop.products.length > 0 && <a className="shop-action" href="#shop-items"><span className="shop-action__icon"><ShoppingBag aria-hidden="true" /></span>Items</a>}
        <button className="shop-action" type="button" onClick={() => {
          const text = `${shop.name} on Tabibi — ${shop.address}`;
          if (navigator.share) void navigator.share({ title: shop.name, text }).catch(() => undefined);
          else void navigator.clipboard?.writeText(text);
        }}><span className="shop-action__icon"><Share2 aria-hidden="true" /></span>Share</button>
      </nav>
      {!shop.isOpen && <p className="office-note">This shop is closed right now, so new orders can’t be placed. You can still look around.</p>}
    </header>
    <div className="shop-map"><LiveMap ariaLabel={`${shop.name} location`} fitKey={shop.id} markers={[{ id: 'shop', kind: 'shop', label: shop.name, latitude: shop.latitude, longitude: shop.longitude }, ...(here ? [{ id: 'me', kind: 'destination' as const, label: 'You', ...here }] : [])]} /></div>

    {shop.products.length > 0 && <section className="shop-section" id="shop-items">
      <div className="shop-section__head"><h2>Items for sale</h2><span>Buy on their own or with your prints. Delivered by a Tabibi rider.</span></div>
      {categories.length > 2 && <div className="chip-filter">{categories.map((name) => <button key={name} type="button" className={category === name ? 'active' : ''} onClick={() => setCategory(name)}>{name}</button>)}</div>}
      <div className="product-grid">{shop.products.filter((product) => category === 'All' || product.category === category).map((product) => <article key={product.id} className={`product-card ${product.inStock ? '' : 'product-card--out'}`}>
        <span className="product-card__cat">{product.category}</span>
        <strong>{product.name}</strong>
        {product.description && <small>{product.description}</small>}
        <div className="product-card__foot"><span><b>{money(product.price)}</b> / {product.unit}{!product.inStock && <em> · Out of stock</em>}{product.stock !== null && product.inStock && product.stock <= 5 && <em> · {product.stock} left</em>}</span>
          <QuantityStepper value={cart[product.id] ?? 0} max={product.stock ?? 99} disabled={!product.inStock || !shop.isOpen} label={product.name} onChange={(quantity) => setCart((current) => ({ ...current, [product.id]: quantity }))} /></div>
      </article>)}</div>
    </section>}

    <section className="shop-section">
      <div className="shop-section__head"><h2>Printing prices</h2><span>Per printed side. Delivery is added at checkout.</span></div>
      {shop.printPrices.length ? <div className="price-table" role="table" aria-label="Printing prices">
        <div role="row" className="price-table__head"><span role="columnheader">Paper</span><span role="columnheader">Single-sided</span><span role="columnheader">Double-sided</span></div>
        {['A4', 'A3', 'A5'].flatMap((size) => [false, true].map((colour) => ({ size, colour }))).filter(({ size, colour }) => priceOf(size, colour, false) !== undefined || priceOf(size, colour, true) !== undefined).map(({ size, colour }) => <div role="row" key={`${size}${colour}`}><span role="cell">{size} {colour ? 'colour' : 'black & white'}</span><span role="cell">{priceOf(size, colour, false) !== undefined ? money(priceOf(size, colour, false)!) : '—'}</span><span role="cell">{priceOf(size, colour, true) !== undefined ? money(priceOf(size, colour, true)!) : '—'}</span></div>)}
      </div> : <p className="form-copy">Standard Tabibi rates apply. You’ll see the exact price before you order.</p>}
      {shop.services.length > 0 && <ul className="service-list">{shop.services.map((service) => <li key={service.code}><strong>{service.name}</strong><span>{money(service.price)}</span>{service.description && <small>{service.description}</small>}</li>)}</ul>}
    </section>

    {shop.catalog.length > 0 && <section className="shop-section">
      <div className="shop-section__head"><h2>Ready-to-print documents</h2><span>Forms, past papers and more from this shop.</span></div>
      <ul className="catalog-list">{shop.catalog.map((document) => <li key={document.id}><span><strong>{document.name}</strong><small>{[document.folder?.name, document.pageCount ? `${document.pageCount} pages` : null].filter(Boolean).join(' · ')}</small></span><button className="text-button" type="button" disabled={!shop.isOpen} onClick={() => onPrintAtShop(shop.id)}>Print</button></li>)}</ul>
    </section>}

    {shop.openingHours.length > 0 && <section className="shop-section">
      <div className="shop-section__head"><h2>Opening hours</h2></div>
      <dl className="hours-list">{shop.openingHours.map((hours) => <div key={hours.dayOfWeek} className={hours.dayOfWeek === today ? 'today' : ''}><dt>{DAYS[hours.dayOfWeek]}</dt><dd>{hours.isClosed ? 'Closed' : `${hours.opensAt} – ${hours.closesAt}`}</dd></div>)}</dl>
    </section>}

    <section className="shop-section">
      <div className="shop-section__head"><h2>Reviews</h2><span><Stars rating={shop.rating} count={shop.reviewCount} /></span></div>
      {shop.reviews.length ? <ul className="review-list">{shop.reviews.map((review) => <li key={review.id}><span className="review-stars" aria-label={`${review.rating} out of 5`}>{'★'.repeat(review.rating)}<span className="review-stars__off">{'★'.repeat(5 - review.rating)}</span></span><p>{review.comment ?? 'No comment'}</p><small>{review.author} · {new Date(review.createdAt).toLocaleDateString()}</small></li>)}</ul> : <p className="form-copy">No reviews yet. Customers can rate a shop after their order is completed.</p>}
    </section>

    {itemCount > 0 && <div className="cart-bar"><span><strong>{itemCount} item{itemCount === 1 ? '' : 's'}</strong><small>{money(itemsTotal)} + delivery</small></span><button className="button button--primary" type="button" onClick={() => setCheckout(true)}>Checkout</button></div>}
    {checkout && <ItemsCheckout shop={shop} lines={lines.map((line) => ({ productId: line.productId, quantity: line.quantity, name: line.product!.name, price: line.product!.price }))} addresses={addresses} onClose={() => setCheckout(false)} onPlaced={(order) => { setCart({}); setCheckout(false); onOrderPlaced(order); }} />}
  </section>;
}

type ItemsQuote = { productSubtotal: number; delivery: number; express: number; shopService: number; tax: number; total: number; deliveryDistanceKm: number };

function ItemsCheckout({ shop, lines, addresses, onClose, onPlaced }: { shop: Storefront; lines: { productId: string; quantity: number; name: string; price: number }[]; addresses: SavedAddress[]; onClose: () => void; onPlaced: (order: PlacedShopOrder) => void }) {
  const [mode, setMode] = useState<'current' | 'saved' | 'custom'>('current');
  const [current, setCurrent] = useState<CurrentAddress | null>(null);
  const [line, setLine] = useState('');
  const [savedId, setSavedId] = useState(addresses[0]?.id ?? '');
  const [custom, setCustom] = useState('');
  const [pin, setPin] = useState<{ latitude: number; longitude: number; forAddress: string } | null>(null);
  const [recipient, setRecipient] = useState({ on: false, name: '', phone: '' });
  const [instructions, setInstructions] = useState('');
  const [quote, setQuote] = useState<ItemsQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const clientKey = useRef(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now()));

  const saved = addresses.find((address) => address.id === savedId);
  const location = mode === 'current' ? (current ? { latitude: current.latitude, longitude: current.longitude } : null)
    : mode === 'saved' ? (saved?.latitude != null && saved.longitude != null ? { latitude: Number(saved.latitude), longitude: Number(saved.longitude) } : pin && pin.forAddress === saved?.line ? pin : null)
      : pin && pin.forAddress === custom.trim() ? pin : null;
  const addressLine = mode === 'current' ? line.trim() : mode === 'saved' ? saved?.line ?? '' : custom.trim();

  const detect = useCallback(async () => {
    setLocating(true); setError('');
    try { const found = await detectCurrentAddress(); setCurrent(found); if (found.addressFound) setLine(found.formattedAddress); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Your location could not be found.'); setMode(addresses.length ? 'saved' : 'custom'); }
    finally { setLocating(false); }
  }, [addresses.length]);
  useEffect(() => { void detect(); }, [detect]);

  // Pin typed or saved addresses on the map automatically.
  useEffect(() => {
    const text = mode === 'custom' ? custom.trim() : mode === 'saved' && saved && saved.latitude == null ? saved.line : '';
    if (text.length < 8 || pin?.forAddress === text) return;
    const timer = window.setTimeout(() => { geocodeAddress(text).then((found) => setPin({ latitude: found.latitude, longitude: found.longitude, forAddress: text })).catch(() => setError('We couldn’t find that address on the map. Add the street, area and city.')); }, 800);
    return () => window.clearTimeout(timer);
  }, [mode, custom, saved, pin?.forAddress]);

  const linesKey = lines.map((item) => `${item.productId}:${item.quantity}`).join(',');
  useEffect(() => {
    if (!location) { setQuote(null); return; }
    const controller = new AbortController();
    fetch(`${apiBase()}/shops/${shop.id}/quote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal, body: JSON.stringify({ products: lines.map(({ productId, quantity }) => ({ productId, quantity })), latitude: location.latitude, longitude: location.longitude }) })
      .then(async (response) => { if (!response.ok) throw await readError(response, 'The price could not be calculated.'); return response.json() as Promise<{ data: ItemsQuote }>; })
      .then((result) => { setQuote(result.data); setError(''); })
      .catch((cause: unknown) => { if (!(cause instanceof DOMException)) { setQuote(null); setError(cause instanceof Error ? cause.message : 'The price could not be calculated.'); } });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop.id, linesKey, location?.latitude, location?.longitude]);

  const place = async (event: FormEvent) => {
    event.preventDefault();
    if (!location || addressLine.length < 5) { setError('Choose where to deliver and make sure it is pinned on the map.'); return; }
    if (recipient.on && (recipient.name.trim().length < 2 || !/^\+[1-9][0-9]{6,14}$/.test(recipient.phone.replace(/[\s()-]/g, '')))) { setError('Enter the recipient’s name and phone number with the country code.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase()}/customer/orders/print`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${window.sessionStorage.getItem('print-attest-access-token') ?? ''}` },
        body: JSON.stringify({
          shopId: shop.id,
          products: lines.map(({ productId, quantity }) => ({ productId, quantity })),
          deliveryAddress: addressLine,
          deliveryLatitude: location.latitude,
          deliveryLongitude: location.longitude,
          ...(quote ? { expectedTotal: quote.total } : {}),
          instructions: instructions.trim() || undefined,
          ...(recipient.on ? { recipientName: recipient.name.trim(), recipientPhone: recipient.phone.replace(/[\s()-]/g, '') } : {}),
          clientKey: clientKey.current,
        }),
      });
      if (!response.ok) throw await readError(response, 'Your order could not be placed.');
      onPlaced((await response.json() as { data: PlacedShopOrder }).data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Your order could not be placed.'); }
    finally { setBusy(false); }
  };

  return <div className="sheet-layer" role="dialog" aria-modal="true" aria-label="Checkout">
    <button className="sheet-backdrop" type="button" aria-label="Close checkout" onClick={onClose} />
    <form className="bottom-sheet checkout-sheet" onSubmit={(event) => void place(event)}>
      <span className="bottom-sheet__handle" aria-hidden="true" />
      <h2>Checkout · {shop.name}</h2>
      <ul className="checkout-lines">{lines.map((item) => <li key={item.productId}><span>{item.quantity} × {item.name}</span><span>{money(item.quantity * item.price)}</span></li>)}</ul>
      <div className="deliver-choice" role="radiogroup" aria-label="Deliver to">
        <button type="button" role="radio" aria-checked={mode === 'current'} className={mode === 'current' ? 'selected' : ''} onClick={() => setMode('current')}><span><strong>My current location</strong><small>{locating ? 'Finding your address…' : current ? 'Detected automatically' : 'Use where I am now'}</small></span></button>
        {addresses.length > 0 && <button type="button" role="radio" aria-checked={mode === 'saved'} className={mode === 'saved' ? 'selected' : ''} onClick={() => setMode('saved')}><span><strong>A saved address</strong><small>{addresses.length} saved</small></span></button>}
        <button type="button" role="radio" aria-checked={mode === 'custom'} className={mode === 'custom' ? 'selected' : ''} onClick={() => setMode('custom')}><span><strong>A different address</strong><small>Home, office or someone else</small></span></button>
      </div>
      {mode === 'current' && <label className="field-label">Delivery address<textarea rows={2} value={line} onChange={(event) => setLine(event.target.value)} placeholder={locating ? 'Finding your address…' : 'Building, street and area'} /></label>}
      {mode === 'saved' && <div className="field-label">Saved address<Select label="Deliver to" ariaLabel="Saved address" value={savedId} onChange={setSavedId} options={addresses.map((address) => ({ value: address.id, label: address.label, hint: address.line }))} /></div>}
      {mode === 'custom' && <label className="field-label">Delivery address<textarea rows={2} value={custom} onChange={(event) => setCustom(event.target.value)} placeholder="Building, street, area and city" /><small>{location ? '✓ Pinned on the map' : 'Pinned on the map as you type'}</small></label>}
      <label className="consent-row recipient-toggle"><input type="checkbox" checked={recipient.on} onChange={(event) => setRecipient({ ...recipient, on: event.target.checked })} /><span>Someone else receives it</span></label>
      {recipient.on && <div className="booking-fields"><label className="field-label">Recipient name<input value={recipient.name} onChange={(event) => setRecipient({ ...recipient, name: event.target.value })} /></label><label className="field-label">Recipient phone<input type="tel" value={recipient.phone} onChange={(event) => setRecipient({ ...recipient, phone: event.target.value })} placeholder="+94 77 123 4567" /></label></div>}
      <label className="field-label">Note for the shop <span className="field-label__optional">Optional</span><input value={instructions} maxLength={1000} onChange={(event) => setInstructions(event.target.value)} placeholder="e.g. blue pens only" /></label>
      {quote && <dl className="checkout-money"><div><dt>Items</dt><dd>{money(quote.productSubtotal)}</dd></div><div><dt>Delivery ({quote.deliveryDistanceKm} km)</dt><dd>{money(quote.delivery + quote.express)}</dd></div><div><dt>Service fee</dt><dd>{money(quote.shopService)}</dd></div><div><dt>Tax</dt><dd>{money(quote.tax)}</dd></div><div className="checkout-money__total"><dt>Total · cash on delivery</dt><dd>{money(quote.total)}</dd></div></dl>}
      {error && <p className="flow-error" role="alert">{error}</p>}
      <button className="button button--primary checkout-sheet__place" disabled={busy || !quote || !location}>{busy ? 'Placing order…' : quote ? `Place order · ${money(quote.total)}` : 'Choose a delivery address'}</button>
    </form>
  </div>;
}

type ChatMessage = { id: string; body: string; mine: boolean; createdAt: string };

/** Customer ↔ shop chat for one order, as a bottom sheet; refreshes while open. */
export function OrderChatSheet({ orderId, reference, shopName, onClose, path = 'messages', emptyText = 'Ask the shop anything about this order — paper, timing, extra items.' }: { orderId: string; reference: string; shopName: string; onClose: () => void; path?: 'messages' | 'rider-messages'; emptyText?: string }) {
  const [open, setOpen] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const headers = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${window.sessionStorage.getItem('print-attest-access-token') ?? ''}` });
  const load = useCallback(async () => {
    try {
      const response = await fetch(`${apiBase()}/customer/orders/${orderId}/${path}`, { headers: headers() });
      if (!response.ok) throw await readError(response, 'Messages could not be loaded.');
      const result = await response.json() as { data: ChatMessage[]; meta?: { open?: boolean } };
      setMessages(result.data); setOpen(result.meta?.open !== false); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Messages could not be loaded.'); }
  }, [orderId, path]);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 5000); return () => window.clearInterval(timer); }, [load]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [messages.length]);
  const send = async (event: FormEvent) => {
    event.preventDefault(); if (!text.trim()) return; setSending(true);
    try {
      const response = await fetch(`${apiBase()}/customer/orders/${orderId}/${path}`, { method: 'POST', headers: headers(), body: JSON.stringify({ body: text.trim() }) });
      if (!response.ok) throw await readError(response, 'The message could not be sent.');
      setText(''); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The message could not be sent.'); }
    finally { setSending(false); }
  };
  return <div className="sheet-layer" role="dialog" aria-modal="true" aria-label={`Chat with ${shopName}`}>
    <button className="sheet-backdrop" type="button" aria-label="Close chat" onClick={onClose} />
    <div className="bottom-sheet chat-sheet">
      <span className="bottom-sheet__handle" aria-hidden="true" />
      <header className="chat-sheet__head"><div><h2>{shopName}</h2><small>Order {reference}</small></div><button className="button button--quiet button--small" type="button" onClick={onClose}>Close</button></header>
      <div className="chat-list" ref={listRef}>{messages.length ? messages.map((message) => <div key={message.id} className={`chat-bubble ${message.mine ? 'chat-bubble--mine' : ''}`}><p>{message.body}</p><small>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div>) : <p className="chat-empty">{emptyText}</p>}</div>
      {error && <p className="flow-error" role="alert">{error}</p>}
      {open ? <form className="chat-form" onSubmit={(event) => void send(event)}><input aria-label="Message" maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} placeholder="Write a message…" /><button className="button button--primary" disabled={sending || !text.trim()}>Send</button></form>
        : <p className="chat-empty">This delivery has finished, so the chat is closed.</p>}
    </div>
  </div>;
}
