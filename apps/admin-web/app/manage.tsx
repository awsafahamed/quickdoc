'use client';

import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { AdminApiError, adminRequest } from './admin-api';

/* ───────────────────────── shared helpers ───────────────────────── */

type Expire = { onSessionExpired: () => void };
const ROLES = ['CUSTOMER', 'SHOP_OWNER', 'RIDER', 'AGENT', 'ADMIN'] as const;
const roleLabel: Record<string, string> = { CUSTOMER: 'Customer', SHOP_OWNER: 'Shop owner', RIDER: 'Rider', AGENT: 'Agent', ADMIN: 'Administrator', GUEST: 'Guest' };

export const human = (value: string) => value.toLowerCase().split('_').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
export const when = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};
export const lkr = (value: unknown, currency = 'LKR') => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount); } catch { return `${currency} ${amount.toFixed(2)}`; }
};

function errorText(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback;
}

/** Runs an admin request, reporting errors and session expiry consistently. */
function useAction(onSessionExpired: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const run = useCallback(async <T,>(path: string, init: RequestInit, success: string): Promise<T | null> => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await adminRequest<T>(path, init);
      setNotice(success);
      return result;
    } catch (reason) {
      setError(errorText(reason, 'The change could not be saved.'));
      if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      return null;
    } finally {
      setBusy(false);
    }
  }, [onSessionExpired]);
  return { busy, error, notice, run, setError, setNotice };
}

function useLoad<T>(path: string | null, onSessionExpired: () => void, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState('');
  const [key, setKey] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    adminRequest<{ data: T }>(path, { signal: controller.signal })
      .then((result) => setData(result.data))
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(errorText(reason, 'Could not load this record.'));
        if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, ...deps]);
  return { data, setData, loading, error, reload: () => setKey((value) => value + 1) };
}

export function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose]);
  return (
    <div className="drawer-layer" role="presentation">
      <button className="drawer-backdrop" type="button" aria-label="Close" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header className="drawer__head"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="drawer__close" type="button" aria-label="Close" onClick={onClose}>×</button></header>
        <div className="drawer__body">{children}</div>
      </aside>
    </div>
  );
}

function Notices({ error, notice }: { error: string; notice: string }) {
  return <>{error && <p className="error-notice" role="alert"><span>{error}</span></p>}{notice && <p className="success-notice" role="status">{notice}</p>}</>;
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="drawer-section"><div className="drawer-section__head"><h3>{title}</h3>{action}</div>{children}</section>;
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="form-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function Badge({ status }: { status: string }) {
  const value = status.toLowerCase();
  const tone = ['approved', 'active', 'paid', 'completed', 'delivered', 'online', 'open'].includes(value) ? 'positive'
    : ['rejected', 'suspended', 'cancelled', 'failed', 'delivery_failed', 'refunded'].includes(value) ? 'negative'
      : ['pending', 'pending_acceptance', 'printing', 'processing', 'pickup_scheduled'].includes(value) ? 'warning' : 'neutral';
  return <span className={`status-badge status-badge--${tone}`}><i aria-hidden="true" />{human(status)}</span>;
}

type Paged<T> = { data: T[]; pagination: { page: number; pageCount: number; total: number } };

function usePaged<T>(endpoint: string, params: Record<string, string>, onSessionExpired: () => void, reloadKey: number) {
  const [rows, setRows] = useState<T[]>([]);
  const [pagination, setPagination] = useState<Paged<T>['pagination'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      adminRequest<Paged<T>>(`${endpoint}?${query}`, { signal: controller.signal })
        .then((result) => { setRows(result.data); setPagination(result.pagination); })
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return;
          setError(errorText(reason, 'Could not load records.'));
          if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, query, reloadKey]);
  return { rows, pagination, loading, error };
}

function Pager({ pagination, page, setPage }: { pagination: Paged<unknown>['pagination'] | null; page: number; setPage: (page: number) => void }) {
  if (!pagination || pagination.pageCount <= 1) return null;
  return <div className="pagination"><span>Page {pagination.page} of {pagination.pageCount} · {pagination.total} records</span><div><button className="secondary-action" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="secondary-action" type="button" disabled={page >= pagination.pageCount} onClick={() => setPage(page + 1)}>Next</button></div></div>;
}

function Heading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="admin-heading"><div><h1>{title}</h1><p className="admin-heading__description">{description}</p></div>{action}</div>;
}

/* ───────────────────────── Dashboard ───────────────────────── */

type Dashboard = { ordersByStatus: Record<string, number>; attestationByStatus: Record<string, number>; ordersToday: number; monthOrders: number; monthValue: number; monthCommission: number; completedValue: number; completedCommission: number; openTickets: number; pendingServices: number };

export function DashboardPanels({ onSessionExpired, onNavigate }: Expire & { onNavigate: (view: string) => void }) {
  const { data } = useLoad<Dashboard>('/admin/dashboard', onSessionExpired);
  if (!data) return null;
  const active = ['PENDING_ACCEPTANCE', 'ACCEPTED', 'PRINTING', 'READY_FOR_PICKUP', 'RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'];
  return <>
    <div className="metric-grid">
      <article className="metric-card"><span>Orders today</span><strong>{data.ordersToday}</strong><p>{data.monthOrders} this month</p></article>
      <article className="metric-card"><span>Order value this month</span><strong className="metric-card__money">{lkr(data.monthValue)}</strong><p>Commission {lkr(data.monthCommission)}</p></article>
      <article className="metric-card"><span>Completed order value</span><strong className="metric-card__money">{lkr(data.completedValue)}</strong><p>Commission earned {lkr(data.completedCommission)}</p></article>
      <article className="metric-card"><span>Needs attention</span><strong>{data.openTickets + data.pendingServices}</strong><p>{data.openTickets} open tickets · {data.pendingServices} services to review</p></article>
    </div>
    <div className="admin-overview-grid">
      <article className="panel-card"><div className="panel-heading"><strong>Print orders in progress</strong><span>Live status of every order</span></div>
        {active.map((status) => <button key={status} className="empty-line" type="button" onClick={() => onNavigate('orders')}><span>{human(status)}</span><strong>{data.ordersByStatus[status] ?? 0}</strong></button>)}
      </article>
      <article className="panel-card"><div className="panel-heading"><strong>Attestation bookings</strong><span>By status</span></div>
        {Object.keys(data.attestationByStatus).length ? Object.entries(data.attestationByStatus).map(([status, count]) => <button key={status} className="empty-line" type="button" onClick={() => onNavigate('attestation')}><span>{human(status)}</span><strong>{count}</strong></button>) : <p className="operational-note">No bookings yet.</p>}
      </article>
    </div>
  </>;
}

/* ───────────────────────── People ───────────────────────── */

type Person = { id: string; name: string; email: string; suspended: boolean; isGuest: boolean; createdAt: string; UserRole: { role: string }[]; CustomerProfile: { phone: string | null } | null; RiderProfile: { phone: string | null; status: string } | null; agentProfile: { businessName: string; status: string } | null; shop: { name: string; status: string }[]; _count: { orders: number } };
type PersonDetail = Person & { emailVerified: boolean; Address: { id: string; label: string; line: string }[]; _count: { orders: number; Document: number; SupportTickets: number; Review: number }; recentOrders: { id: string; reference: string; status: string; total: string; currency: string; createdAt: string }[] };

export function PeoplePage({ currentUserId, onSessionExpired }: Expire & { currentUserId: string }) {
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { rows, pagination, loading, error } = usePaged<Person>('/admin/people', { page: String(page), pageSize: '50', search: search.trim(), role, status }, onSessionExpired, reloadKey);
  const refresh = () => setReloadKey((key) => key + 1);
  return <section className="admin-content">
    <Heading title="People" description="Every account on QuickDoc: customers, guests, shop owners, riders, agents and administrators. Create, edit, change roles, reset passwords, suspend or delete." action={<button className="primary-action" type="button" onClick={() => setCreating(true)}>+ Add person</button>} />
    <div className="filter-tabs" role="tablist" aria-label="Filter by role">{['', ...ROLES, 'GUEST'].map((value) => <button key={value || 'all'} type="button" role="tab" aria-selected={role === value} className={role === value ? 'active' : ''} onClick={() => { setRole(value); setPage(1); }}>{value ? roleLabel[value] : 'Everyone'}</button>)}</div>
    <div className="resource-toolbar">
      <label className="search-field"><span className="sr-only">Search people</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search name, email or phone…" /></label>
      <select className="toolbar-select" aria-label="Account status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Any status</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option></select>
    </div>
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    <div className="data-table"><table><thead><tr><th>Person</th><th>Roles</th><th>Phone</th><th>Orders</th><th>Access</th><th>Joined</th><th /></tr></thead><tbody>
      {loading && !rows.length && <tr><td colSpan={7}><div className="loading-block"><span className="loading-indicator" />Loading people…</div></td></tr>}
      {!loading && !rows.length && <tr><td colSpan={7}><div className="table-empty"><strong>No matching people</strong><span>Try another filter or search.</span></div></td></tr>}
      {rows.map((person) => <tr key={person.id}>
        <td><strong className="table-primary">{person.name}</strong><span className="table-secondary">{person.isGuest ? 'Guest checkout (no email)' : person.email}</span></td>
        <td><div className="chip-row">{person.isGuest && <span className="chip">Guest</span>}{person.UserRole.map((item) => <span key={item.role} className={`chip chip--${item.role.toLowerCase()}`}>{roleLabel[item.role]}</span>)}</div></td>
        <td>{person.CustomerProfile?.phone ?? person.RiderProfile?.phone ?? '—'}</td>
        <td>{person._count.orders}</td>
        <td><Badge status={person.suspended ? 'SUSPENDED' : 'ACTIVE'} /></td>
        <td>{when(person.createdAt)}</td>
        <td><button className="table-action" type="button" onClick={() => setEditing(person.id)}>Manage</button></td>
      </tr>)}
    </tbody></table></div>
    <Pager pagination={pagination} page={page} setPage={setPage} />
    {creating && <CreatePerson onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); refresh(); setEditing(id); }} onSessionExpired={onSessionExpired} />}
    {editing && <PersonDrawer id={editing} currentUserId={currentUserId} onClose={() => setEditing(null)} onChanged={refresh} onSessionExpired={onSessionExpired} />}
  </section>;
}

function RolePicker({ value, onChange, lockAdmin }: { value: string[]; onChange: (roles: string[]) => void; lockAdmin?: boolean }) {
  return <div className="role-picker">{ROLES.map((role) => <label key={role} className={value.includes(role) ? 'checked' : ''}><input type="checkbox" checked={value.includes(role)} disabled={lockAdmin && role === 'ADMIN'} onChange={(event) => onChange(event.target.checked ? [...value, role] : value.filter((item) => item !== role))} />{roleLabel[role]}</label>)}</div>;
}

function CreatePerson({ onClose, onCreated, onSessionExpired }: Expire & { onClose: () => void; onCreated: (id: string) => void }) {
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', roles: ['CUSTOMER'] as string[] });
  const action = useAction(onSessionExpired);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.roles.length) { action.setError('Choose at least one role.'); return; }
    const result = await action.run<{ data: { id: string } }>('/admin/people', { method: 'POST', body: JSON.stringify({ ...form, phone: form.phone.trim() || undefined }) }, 'Account created.');
    if (result) onCreated(result.data.id);
  };
  return <Drawer title="Add a person" subtitle="Creates a verified account that can sign in straight away." onClose={onClose}>
    <form className="drawer-form" onSubmit={(event) => void submit(event)}>
      <Field label="Full name"><input required minLength={2} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
      <Field label="Email"><input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></Field>
      <Field label="Phone" hint="Optional. International format, e.g. +94771234567"><input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></Field>
      <Field label="Temporary password" hint="At least 8 characters. Share it securely and ask them to change it."><input required minLength={8} type="text" autoComplete="off" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></Field>
      <Field label="Roles"><RolePicker value={form.roles} onChange={(roles) => setForm({ ...form, roles })} /></Field>
      <p className="operational-note">Shop owners, riders and agents finish their own business profile the first time they sign in to their portal.</p>
      <Notices error={action.error} notice={action.notice} />
      <div className="drawer-actions"><button className="secondary-action" type="button" onClick={onClose}>Cancel</button><button className="primary-action" disabled={action.busy}>{action.busy ? 'Creating…' : 'Create account'}</button></div>
    </form>
  </Drawer>;
}

function PersonDrawer({ id, currentUserId, onClose, onChanged, onSessionExpired }: Expire & { id: string; currentUserId: string; onClose: () => void; onChanged: () => void }) {
  const { data, loading, error, reload } = useLoad<PersonDetail>(`/admin/people/${id}`, onSessionExpired);
  const [form, setForm] = useState({ name: '', email: '', phone: '', roles: [] as string[] });
  const [password, setPassword] = useState('');
  const action = useAction(onSessionExpired);
  useEffect(() => {
    if (data) setForm({ name: data.name, email: data.email, phone: data.CustomerProfile?.phone ?? '', roles: data.UserRole.map((item) => item.role) });
  }, [data]);
  const after = (result: unknown) => { if (result) { reload(); onChanged(); } };
  const self = id === currentUserId;
  return <Drawer title={data?.name ?? 'Person'} subtitle={data ? `${data.isGuest ? 'Guest' : data.email} · joined ${when(data.createdAt)}` : undefined} onClose={onClose}>
    {loading && !data && <div className="loading-block"><span className="loading-indicator" />Loading…</div>}
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    {data && <>
      <Notices error={action.error} notice={action.notice} />
      <Section title="Profile">
        <form className="drawer-form" onSubmit={(event) => { event.preventDefault(); void action.run('/admin/people/' + id, { method: 'PATCH', body: JSON.stringify(form) }, 'Profile saved. Role changes apply at their next sign-in.').then(after); }}>
          <Field label="Full name"><input required minLength={2} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
          <Field label="Email"><input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></Field>
          <Field label="Phone"><input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="+94771234567" /></Field>
          <Field label="Roles" hint={self ? 'You cannot remove your own administrator role.' : 'Removing a role signs them out so the change applies.'}><RolePicker value={form.roles} lockAdmin={self} onChange={(roles) => setForm({ ...form, roles })} /></Field>
          <div className="drawer-actions"><button className="primary-action" disabled={action.busy}>Save profile</button></div>
        </form>
      </Section>
      <Section title="Activity">
        <div className="stat-row"><span><strong>{data._count.orders}</strong>orders</span><span><strong>{data._count.Document}</strong>documents</span><span><strong>{data._count.SupportTickets}</strong>tickets</span><span><strong>{data._count.Review}</strong>reviews</span></div>
        {data.shop.map((shop) => <p key={shop.name} className="detail-line">Shop: <strong>{shop.name}</strong> <Badge status={shop.status} /></p>)}
        {data.RiderProfile && <p className="detail-line">Rider: <strong>{data.RiderProfile.phone ?? 'no phone'}</strong> <Badge status={data.RiderProfile.status} /></p>}
        {data.agentProfile && <p className="detail-line">Agency: <strong>{data.agentProfile.businessName}</strong> <Badge status={data.agentProfile.status} /></p>}
        {data.recentOrders.length > 0 && <ul className="mini-list">{data.recentOrders.map((order) => <li key={order.id}><span>{order.reference}</span><Badge status={order.status} /><span>{lkr(order.total, order.currency)}</span></li>)}</ul>}
        {data.Address.length > 0 && <ul className="mini-list">{data.Address.map((address) => <li key={address.id}><span><strong>{address.label}</strong> {address.line}</span></li>)}</ul>}
      </Section>
      <Section title="Password">
        <form className="inline-form" onSubmit={(event) => { event.preventDefault(); void action.run(`/admin/people/${id}/password`, { method: 'POST', body: JSON.stringify({ password }) }, 'Password changed. They have been signed out everywhere.').then((result) => { if (result) setPassword(''); }); }}>
          <input aria-label="New password" type="text" autoComplete="off" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="New password (8+ characters)" />
          <button className="secondary-action" disabled={action.busy || password.length < 8}>Set password</button>
        </form>
      </Section>
      <Section title="Access">
        <div className="danger-zone">
          <div><strong>{data.suspended ? 'Account suspended' : 'Account active'}</strong><span>{data.suspended ? 'They cannot sign in or order.' : 'Suspending blocks sign-in on every portal.'}</span></div>
          <button className={data.suspended ? 'secondary-action' : 'danger-action'} type="button" disabled={action.busy || self} onClick={() => { if (window.confirm(data.suspended ? `Reinstate ${data.name}?` : `Suspend ${data.name}? They will be signed out of every portal.`)) void action.run(`/admin/users/${id}/suspended`, { method: 'PATCH', body: JSON.stringify({ suspended: !data.suspended }) }, data.suspended ? 'Account reinstated.' : 'Account suspended.').then(after); }}>{data.suspended ? 'Reinstate' : 'Suspend'}</button>
        </div>
        <div className="danger-zone">
          <div><strong>Delete account</strong><span>Only for accounts with no orders, bookings or other history.</span></div>
          <button className="danger-action" type="button" disabled={action.busy || self} onClick={() => { if (window.confirm(`Permanently delete ${data.name}? This cannot be undone.`)) void action.run(`/admin/people/${id}`, { method: 'DELETE' }, 'Account deleted.').then((result) => { if (result) { onChanged(); onClose(); } }); }}>Delete</button>
        </div>
      </Section>
    </>}
  </Drawer>;
}

/* ───────────────────────── Shops ───────────────────────── */

type Plan = { id: string; name: string; kind: 'COMMISSION' | 'SUBSCRIPTION'; monthlyFee: number; commissionRate: number; description: string | null; active: boolean; _count?: { shops: number } };
type ShopDetail = { plan?: Plan | null; id: string; name: string; address: string; phone: string; latitude: number; longitude: number; status: string; isOpen: boolean; createdAt: string; rating: number | null; owner: { id: string; name: string; email: string }; ShopPrice: { paperSize: string; colour: boolean; duplex: boolean; pricePerSide: number }[]; services: { id: string; code: string; name: string; price: number; enabled: boolean; reviewStatus: string; isCustom: boolean }[]; _count: { Order: number; Review: number; catalogDocuments: number } };

export function ShopDrawer({ id, onClose, onChanged, onSessionExpired }: Expire & { id: string; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = useLoad<ShopDetail>(`/admin/shops/${id}`, onSessionExpired);
  const [form, setForm] = useState({ name: '', address: '', phone: '', latitude: 0, longitude: 0, isOpen: false });
  const [prices, setPrices] = useState<ShopDetail['ShopPrice']>([]);
  const action = useAction(onSessionExpired);
  useEffect(() => {
    if (!data) return;
    setForm({ name: data.name, address: data.address, phone: data.phone, latitude: data.latitude, longitude: data.longitude, isOpen: data.isOpen });
    setPrices(data.ShopPrice);
  }, [data]);
  const after = (result: unknown) => { if (result) { reload(); onChanged(); } };
  const combos = ['A4', 'A3', 'A5'].flatMap((paperSize) => [false, true].flatMap((colour) => [false, true].map((duplex) => ({ paperSize, colour, duplex }))));
  const priceOf = (combo: { paperSize: string; colour: boolean; duplex: boolean }) => prices.find((row) => row.paperSize === combo.paperSize && row.colour === combo.colour && row.duplex === combo.duplex);
  const setPrice = (combo: { paperSize: string; colour: boolean; duplex: boolean }, value: string) => {
    const rest = prices.filter((row) => !(row.paperSize === combo.paperSize && row.colour === combo.colour && row.duplex === combo.duplex));
    setPrices(value === '' ? rest : [...rest, { ...combo, pricePerSide: Number(value) }]);
  };
  return <Drawer title={data?.name ?? 'Print shop'} subtitle={data ? `Owner ${data.owner.name} · ${data.owner.email}` : undefined} onClose={onClose}>
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    {data && <>
      <Notices error={action.error} notice={action.notice} />
      <div className="stat-row"><span><Badge status={data.status} /></span><span><strong>{data._count.Order}</strong>orders</span><span><strong>{data.rating ? data.rating.toFixed(1) : '—'}</strong>rating ({data._count.Review})</span><span><strong>{data._count.catalogDocuments}</strong>catalogue files</span></div>
      <Section title="Verification">
        <div className="button-row">{(['APPROVED', 'SUSPENDED', 'REJECTED'] as const).filter((status) => status !== data.status).map((status) => <button key={status} type="button" className={status === 'APPROVED' ? 'primary-action' : 'danger-action'} disabled={action.busy} onClick={() => { if (window.confirm(`${human(status)} ${data.name}?`)) void action.run(`/admin/shops/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }, `Shop ${status.toLowerCase()}.`).then(after); }}>{status === 'APPROVED' ? 'Approve' : status === 'SUSPENDED' ? 'Suspend' : 'Reject'}</button>)}</div>
      </Section>
      <ShopPlanPicker shopId={id} current={data.plan ?? null} onChanged={after} onSessionExpired={onSessionExpired} />
      <Section title="Business details">
        <form className="drawer-form" onSubmit={(event) => { event.preventDefault(); void action.run(`/admin/shops/${id}`, { method: 'PATCH', body: JSON.stringify(form) }, 'Shop details saved.').then(after); }}>
          <Field label="Shop name"><input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
          <Field label="Address"><input required value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></Field>
          <Field label="Phone"><input required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></Field>
          <div className="form-grid-2"><Field label="Latitude"><input type="number" step="any" value={form.latitude} onChange={(event) => setForm({ ...form, latitude: Number(event.target.value) })} /></Field><Field label="Longitude"><input type="number" step="any" value={form.longitude} onChange={(event) => setForm({ ...form, longitude: Number(event.target.value) })} /></Field></div>
          <label className="switch-row"><input type="checkbox" checked={form.isOpen} onChange={(event) => setForm({ ...form, isOpen: event.target.checked })} /> Open for new orders</label>
          <div className="drawer-actions"><button className="primary-action" disabled={action.busy}>Save details</button></div>
        </form>
      </Section>
      <Section title="Print prices (LKR per printed side)">
        <div className="price-grid"><span /><strong>Single-sided</strong><strong>Double-sided</strong>
          {['A4', 'A3', 'A5'].flatMap((paperSize) => [false, true].map((colour) => <div key={`${paperSize}${colour}`} className="price-grid__row"><span>{paperSize} {colour ? 'colour' : 'B&W'}</span>{[false, true].map((duplex) => { const combo = { paperSize, colour, duplex }; return <input key={String(duplex)} aria-label={`${paperSize} ${colour ? 'colour' : 'black and white'} ${duplex ? 'double' : 'single'}-sided`} type="number" min="0" step="0.01" value={priceOf(combo)?.pricePerSide ?? ''} placeholder="—" onChange={(event) => setPrice(combo, event.target.value)} />; })}</div>))}
        </div>
        <p className="operational-note">Leave a box empty if the shop does not offer it. {combos.length - prices.length} of {combos.length} combinations not offered.</p>
        <div className="drawer-actions"><button className="primary-action" type="button" disabled={action.busy} onClick={() => void action.run(`/admin/shops/${id}/prices`, { method: 'PUT', body: JSON.stringify({ prices }) }, 'Prices saved. New quotes use them immediately.').then(after)}>Save prices</button></div>
      </Section>
      {data.services.length > 0 && <Section title="Services and extras">
        <ul className="mini-list">{data.services.map((service) => <li key={service.id}><span><strong>{service.name}</strong> {service.code}</span><span>{lkr(service.price)}</span>{service.isCustom ? <Badge status={service.reviewStatus} /> : <Badge status={service.enabled ? 'ENABLED' : 'DISABLED'} />}</li>)}</ul>
        <p className="operational-note">Custom services are approved or rejected in Service catalogue → Provider services.</p>
      </Section>}
      <Section title="Delete">
        <div className="danger-zone"><div><strong>Delete shop</strong><span>Only for shops with no orders or payouts. Otherwise suspend it.</span></div><button className="danger-action" type="button" disabled={action.busy} onClick={() => { if (window.confirm(`Permanently delete ${data.name}?`)) void action.run(`/admin/shops/${id}`, { method: 'DELETE' }, 'Shop deleted.').then((result) => { if (result) { onChanged(); onClose(); } }); }}>Delete</button></div>
      </Section>
    </>}
  </Drawer>;
}

/* ───────────────────────── Riders & agents ───────────────────────── */

export function RiderDrawer({ rider, onClose, onChanged, onSessionExpired }: Expire & { rider: { userId: string; phone: string | null; vehicleType: string | null; registration: string | null; status: string; User: { name: string; email: string } }; onClose: () => void; onChanged: () => void }) {
  const [form, setForm] = useState({ phone: rider.phone ?? '', vehicleType: rider.vehicleType ?? 'BIKE', registration: rider.registration ?? '' });
  const [status, setStatus] = useState(rider.status);
  const action = useAction(onSessionExpired);
  return <Drawer title={rider.User.name} subtitle={rider.User.email} onClose={onClose}>
    <Notices error={action.error} notice={action.notice} />
    <Section title="Verification"><div className="button-row"><Badge status={status} />{(['APPROVED', 'SUSPENDED', 'REJECTED'] as const).filter((item) => item !== status).map((item) => <button key={item} type="button" className={item === 'APPROVED' ? 'primary-action' : 'danger-action'} disabled={action.busy} onClick={() => void action.run(`/admin/riders/${rider.userId}/status`, { method: 'PATCH', body: JSON.stringify({ status: item }) }, `Rider ${item.toLowerCase()}.`).then((result) => { if (result) { setStatus(item); onChanged(); } })}>{item === 'APPROVED' ? 'Approve' : human(item)}</button>)}</div></Section>
    <Section title="Rider details">
      <form className="drawer-form" onSubmit={(event) => { event.preventDefault(); void action.run(`/admin/riders/${rider.userId}`, { method: 'PATCH', body: JSON.stringify({ ...form, phone: form.phone || undefined }) }, 'Rider saved.').then((result) => { if (result) onChanged(); }); }}>
        <Field label="Phone" hint="International format, e.g. +94771234567"><input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></Field>
        <Field label="Vehicle"><select value={form.vehicleType} onChange={(event) => setForm({ ...form, vehicleType: event.target.value })}><option value="BICYCLE">Bicycle</option><option value="BIKE">Motorbike</option><option value="TUK">Tuk</option><option value="CAR">Car</option></select></Field>
        <Field label="Registration"><input value={form.registration} onChange={(event) => setForm({ ...form, registration: event.target.value })} /></Field>
        <div className="drawer-actions"><button className="primary-action" disabled={action.busy}>Save rider</button></div>
      </form>
    </Section>
  </Drawer>;
}

export function AgentDrawer({ agent, onClose, onChanged, onSessionExpired }: Expire & { agent: { id: string; userId: string; businessName: string; address: string; phone: string; status: string; isOpen: boolean; latitude?: unknown; longitude?: unknown; user: { name: string; email: string } }; onClose: () => void; onChanged: () => void }) {
  const [form, setForm] = useState({ businessName: agent.businessName, address: agent.address, phone: agent.phone, isOpen: agent.isOpen, latitude: agent.latitude == null ? '' : String(agent.latitude), longitude: agent.longitude == null ? '' : String(agent.longitude) });
  const [status, setStatus] = useState(agent.status);
  const action = useAction(onSessionExpired);
  return <Drawer title={agent.businessName} subtitle={`${agent.user.name} · ${agent.user.email}`} onClose={onClose}>
    <Notices error={action.error} notice={action.notice} />
    <Section title="Verification"><div className="button-row"><Badge status={status} />{(['APPROVED', 'SUSPENDED', 'REJECTED'] as const).filter((item) => item !== status).map((item) => <button key={item} type="button" className={item === 'APPROVED' ? 'primary-action' : 'danger-action'} disabled={action.busy} onClick={() => void action.run(`/admin/agents/${agent.userId}/status`, { method: 'PATCH', body: JSON.stringify({ status: item }) }, `Agent ${item.toLowerCase()}.`).then((result) => { if (result) { setStatus(item); onChanged(); } })}>{item === 'APPROVED' ? 'Approve' : human(item)}</button>)}</div></Section>
    <Section title="Agency details">
      <form className="drawer-form" onSubmit={(event) => { event.preventDefault(); void action.run(`/admin/agents/${agent.id}`, { method: 'PATCH', body: JSON.stringify({ businessName: form.businessName, address: form.address, phone: form.phone, isOpen: form.isOpen, ...(form.latitude !== '' && form.longitude !== '' ? { latitude: Number(form.latitude), longitude: Number(form.longitude) } : {}) }) }, 'Agency saved.').then((result) => { if (result) onChanged(); }); }}>
        <Field label="Business name"><input required value={form.businessName} onChange={(event) => setForm({ ...form, businessName: event.target.value })} /></Field>
        <Field label="Address"><input required value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></Field>
        <Field label="Phone"><input required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></Field>
        <div className="form-grid-2"><Field label="Latitude" hint="Used to calculate pickup distances"><input type="number" step="any" value={form.latitude} onChange={(event) => setForm({ ...form, latitude: event.target.value })} /></Field><Field label="Longitude"><input type="number" step="any" value={form.longitude} onChange={(event) => setForm({ ...form, longitude: event.target.value })} /></Field></div>
        <label className="switch-row"><input type="checkbox" checked={form.isOpen} onChange={(event) => setForm({ ...form, isOpen: event.target.checked })} /> Accepting new bookings</label>
        <div className="drawer-actions"><button className="primary-action" disabled={action.busy}>Save agency</button></div>
      </form>
    </Section>
  </Drawer>;
}

/* ───────────────────────── Orders ───────────────────────── */

const ORDER_STATUSES = ['PENDING_ACCEPTANCE', 'ACCEPTED', 'REJECTED', 'PRINTING', 'READY_FOR_PICKUP', 'RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'DELIVERY_FAILED'];
type OrderDetail = {
  id: string; reference: string; status: string; currency: string; total: string; printSubtotal: string; productSubtotal?: string; deliveryFee: string; platformFee: string; commission: string; instructions: string | null; createdAt: string;
  deliveryAddress: { line?: string; latitude?: number; longitude?: number; recipientName?: string; recipientPhone?: string } | null;
  customer: { id: string; name: string; email: string; CustomerProfile: { phone: string | null } | null };
  Shop: { name: string; phone: string; address: string };
  OrderProductItem?: { id: string; name: string; quantity: number; total: string }[];
  OrderItem: { id: string; copies: number; paperSize: string; colour: boolean; duplex: boolean; printedSides: number; total: string; Document: { name: string; pageCount: number | null } }[];
  OrderStatusHistory: { id: string; status: string; reason: string | null; createdAt: string }[];
  Payment: { id: string; status: string; method: string; amount: string } | null;
  Review: { shopRating: number; riderRating: number | null; comment: string | null } | null;
  Settlement: { id: string; kind: string; amount: string; status: string }[];
  DeliveryAssignment: { earnings: string; assignedAt: string; RiderProfile: { phone: string | null; User: { name: string; email: string } } } | null;
};

export function OrderDrawer({ id, onClose, onChanged, onSessionExpired }: Expire & { id: string; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = useLoad<OrderDetail>(`/admin/orders/${id}`, onSessionExpired);
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const action = useAction(onSessionExpired);
  useEffect(() => { if (data) { setStatus(data.status); setPaymentStatus(data.Payment?.status ?? ''); } }, [data]);
  const after = (result: unknown) => { if (result) { setReason(''); reload(); onChanged(); } };
  return <Drawer title={data?.reference ?? 'Order'} subtitle={data ? `Placed ${when(data.createdAt)}` : undefined} onClose={onClose}>
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    {data && <>
      <Notices error={action.error} notice={action.notice} />
      <div className="stat-row"><span><Badge status={data.status} /></span><span><strong>{lkr(data.total, data.currency)}</strong>total</span><span><strong>{lkr(data.commission, data.currency)}</strong>commission</span><span><strong>{data.Payment ? human(data.Payment.status) : '—'}</strong>payment</span></div>
      <Section title="People">
        <p className="detail-line">Customer: <strong>{data.customer.name}</strong> · {data.customer.email} {data.customer.CustomerProfile?.phone && `· ${data.customer.CustomerProfile.phone}`}</p>
        <p className="detail-line">Shop: <strong>{data.Shop.name}</strong> · {data.Shop.phone}</p>
        <p className="detail-line">Deliver to: <strong>{data.deliveryAddress?.line ?? '—'}</strong>{data.deliveryAddress?.recipientName && ` · for ${data.deliveryAddress.recipientName} ${data.deliveryAddress.recipientPhone ?? ''}`}</p>
        <p className="detail-line">Rider: {data.DeliveryAssignment ? <><strong>{data.DeliveryAssignment.RiderProfile.User.name}</strong> · {data.DeliveryAssignment.RiderProfile.phone ?? data.DeliveryAssignment.RiderProfile.User.email} · earns {lkr(data.DeliveryAssignment.earnings)}</> : 'not assigned'}</p>
        {data.instructions && <p className="detail-line">Instructions: {data.instructions}</p>}
      </Section>
      <Section title="Items and money">
        {(data.OrderProductItem ?? []).length > 0 && <ul className="mini-list">{data.OrderProductItem!.map((item) => <li key={item.id}><span><strong>{item.name}</strong> × {item.quantity}</span><span>{lkr(item.total, data.currency)}</span></li>)}</ul>}
        <ul className="mini-list">{data.OrderItem.map((item) => <li key={item.id}><span><strong>{item.Document.name}</strong> {item.printedSides} sides · {item.copies}× {item.paperSize} {item.colour ? 'colour' : 'B&W'} {item.duplex ? 'double-sided' : ''}</span><span>{lkr(item.total, data.currency)}</span></li>)}</ul>
        <dl className="money-list"><div><dt>Printing</dt><dd>{lkr(data.printSubtotal, data.currency)}</dd></div>{Number(data.productSubtotal ?? 0) > 0 && <div><dt>Items</dt><dd>{lkr(data.productSubtotal, data.currency)}</dd></div>}<div><dt>Delivery</dt><dd>{lkr(data.deliveryFee, data.currency)}</dd></div><div><dt>Platform fee</dt><dd>{lkr(data.platformFee, data.currency)}</dd></div><div><dt>Total</dt><dd>{lkr(data.total, data.currency)}</dd></div></dl>
        {data.Settlement.length > 0 && <ul className="mini-list">{data.Settlement.map((settlement) => <li key={settlement.id}><span>{human(settlement.kind)}</span><span>{lkr(settlement.amount)}</span><Badge status={settlement.status} /></li>)}</ul>}
      </Section>
      <Section title="Change order status">
        <div className="inline-form"><select aria-label="New status" value={status} onChange={(event) => setStatus(event.target.value)}>{ORDER_STATUSES.map((item) => <option key={item} value={item}>{human(item)}</option>)}</select><input aria-label="Reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason (shown to the customer)" /><button className="primary-action" type="button" disabled={action.busy || status === data.status || reason.trim().length < 3} onClick={() => { if (window.confirm(`Change ${data.reference} to ${human(status)}?`)) void action.run(`/admin/orders/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status, reason }) }, 'Order status changed.').then(after); }}>Apply</button></div>
        {data.status === 'RIDER_ASSIGNED' && <div className="danger-zone"><div><strong>Reassign rider</strong><span>Removes the rider and offers the order to nearby riders again.</span></div><button className="secondary-action" type="button" disabled={action.busy || reason.trim().length < 3} onClick={() => void action.run(`/admin/orders/${id}/unassign`, { method: 'POST', body: JSON.stringify({ reason }) }, 'Rider removed; nearby riders notified.').then(after)}>Remove rider</button></div>}
      </Section>
      {data.Payment && <Section title="Payment">
        <div className="inline-form"><select aria-label="Payment status" value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}>{['PENDING', 'PAID', 'FAILED', 'REFUNDED'].map((item) => <option key={item} value={item}>{human(item)}</option>)}</select><input aria-label="Payment reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason / receipt reference" /><button className="secondary-action" type="button" disabled={action.busy || paymentStatus === data.Payment.status || reason.trim().length < 3} onClick={() => void action.run(`/admin/payments/${data.Payment!.id}`, { method: 'PATCH', body: JSON.stringify({ status: paymentStatus, reason }) }, 'Payment updated.').then(after)}>Update payment</button></div>
        <p className="operational-note">{human(data.Payment.method)} · {lkr(data.Payment.amount, data.currency)}. Marking refunded records it; send the money back outside QuickDoc.</p>
      </Section>}
      {data.Review && <Section title="Review"><p className="detail-line">Shop {data.Review.shopRating}/5{data.Review.riderRating ? ` · rider ${data.Review.riderRating}/5` : ''} — {data.Review.comment ?? 'no comment'}</p></Section>}
      <Section title="Timeline"><ol className="timeline-list">{data.OrderStatusHistory.map((event) => <li key={event.id}><strong>{human(event.status)}</strong><span>{when(event.createdAt)}</span>{event.reason && <small>{event.reason}</small>}</li>)}</ol></Section>
    </>}
  </Drawer>;
}

/* ───────────────────────── Attestation bookings ───────────────────────── */

const JOB_STATUSES = ['PICKUP_SCHEDULED', 'COLLECTED', 'AGENT_RECEIVED', 'PROCESSING', 'ATTESTED', 'RETURN_READY', 'COMPLETED', 'CANCELLED'];
type Job = { id: string; reference: string; serviceName: string | null; serviceCode: string; status: string; quotedTotal: number; currency: string; pickupScheduledAt: string | null; pickupSlot: string | null; createdAt: string; pickupAddress: { line?: string; contactName?: string; contactPhone?: string }; agent: { businessName: string }; customer: { name: string; email: string } | null };

export function AttestationJobsPage({ onSessionExpired }: Expire) {
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState<Job | null>(null);
  const { rows, pagination, loading, error } = usePaged<Job>('/admin/attestation-jobs', { page: String(page), pageSize: '50', search: search.trim(), status }, onSessionExpired, reloadKey);
  return <section className="admin-content">
    <Heading title="Attestation bookings" description="Every attestation booking across agents. Open one to correct its status." />
    <div className="filter-tabs">{['', ...JOB_STATUSES].map((value) => <button key={value || 'all'} type="button" className={status === value ? 'active' : ''} onClick={() => { setStatus(value); setPage(1); }}>{value ? human(value) : 'All'}</button>)}</div>
    <div className="resource-toolbar"><label className="search-field"><span className="sr-only">Search bookings</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search reference, service or agent…" /></label></div>
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    <div className="data-table"><table><thead><tr><th>Booking</th><th>Customer</th><th>Agent</th><th>Pickup</th><th>Total</th><th>Status</th><th /></tr></thead><tbody>
      {loading && !rows.length && <tr><td colSpan={7}><div className="loading-block"><span className="loading-indicator" />Loading bookings…</div></td></tr>}
      {!loading && !rows.length && <tr><td colSpan={7}><div className="table-empty"><strong>No bookings</strong><span>Bookings appear here when customers place them.</span></div></td></tr>}
      {rows.map((job) => <tr key={job.id}><td><strong className="table-primary">{job.reference}</strong><span className="table-secondary">{job.serviceName ?? job.serviceCode}</span></td><td>{job.customer?.name ?? '—'}<span className="table-secondary">{job.customer?.email}</span></td><td>{job.agent.businessName}</td><td>{job.pickupScheduledAt ? new Date(job.pickupScheduledAt).toLocaleDateString() : '—'} {job.pickupSlot}<span className="table-secondary">{job.pickupAddress?.line}</span></td><td>{lkr(job.quotedTotal, job.currency)}</td><td><Badge status={job.status} /></td><td><button className="table-action" type="button" onClick={() => setEditing(job)}>Manage</button></td></tr>)}
    </tbody></table></div>
    <Pager pagination={pagination} page={page} setPage={setPage} />
    {editing && <JobDrawer job={editing} onClose={() => setEditing(null)} onChanged={() => setReloadKey((key) => key + 1)} onSessionExpired={onSessionExpired} />}
  </section>;
}

function JobDrawer({ job, onClose, onChanged, onSessionExpired }: Expire & { job: Job; onClose: () => void; onChanged: () => void }) {
  const [status, setStatus] = useState(job.status);
  const [current, setCurrent] = useState(job.status);
  const [reason, setReason] = useState('');
  const action = useAction(onSessionExpired);
  return <Drawer title={job.reference} subtitle={`${job.serviceName ?? job.serviceCode} · ${job.agent.businessName}`} onClose={onClose}>
    <Notices error={action.error} notice={action.notice} />
    <Section title="Booking">
      <p className="detail-line">Customer: <strong>{job.customer?.name ?? '—'}</strong> {job.customer?.email}</p>
      <p className="detail-line">Pickup: <strong>{job.pickupAddress?.line ?? '—'}</strong>{job.pickupAddress?.contactName && ` · contact ${job.pickupAddress.contactName} ${job.pickupAddress.contactPhone ?? ''}`}</p>
      <p className="detail-line">Quoted: <strong>{lkr(job.quotedTotal, job.currency)}</strong> · status <Badge status={current} /></p>
    </Section>
    <Section title="Change status">
      <div className="inline-form"><select aria-label="New status" value={status} onChange={(event) => setStatus(event.target.value)}>{JOB_STATUSES.map((item) => <option key={item} value={item}>{human(item)}</option>)}</select><input aria-label="Reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason (customer and agent are told)" /><button className="primary-action" type="button" disabled={action.busy || status === current || reason.trim().length < 3} onClick={() => void action.run(`/admin/attestation-jobs/${job.id}/status`, { method: 'PATCH', body: JSON.stringify({ status, reason }) }, 'Booking updated; customer and agent notified.').then((result) => { if (result) { setCurrent(status); setReason(''); onChanged(); } })}>Apply</button></div>
      <p className="operational-note">Agent payouts are created when the agent records the return. Marking a booking completed here does not create a payout.</p>
    </Section>
  </Drawer>;
}

/* ───────────────────────── Business rules ───────────────────────── */

type Rule = { key: string; label: string; description: string; unit: string; min: number; max: number; value: number; customised: boolean; fallback: number; group: string };

export function RulesPage({ onSessionExpired }: Expire) {
  const { data, setData, loading, error } = useLoad<Rule[]>('/admin/rules', onSessionExpired);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const action = useAction(onSessionExpired);
  const display = (rule: Rule, value: number) => rule.unit === 'share' ? String(Math.round(value * 1000) / 10) : String(value);
  const parse = (rule: Rule, text: string) => rule.unit === 'share' ? Number(text) / 100 : Number(text);
  const unit = (rule: Rule) => ({ km: 'km', hours: 'hours', days: 'days', share: '%', percent: '%', switch: '' } as Record<string, string>)[rule.unit];
  const save = async (rule: Rule, value: number) => {
    const result = await action.run<{ data: Rule }>(`/admin/rules/${rule.key}`, { method: 'PATCH', body: JSON.stringify({ value }) }, `${rule.label} saved. It applies to new orders straight away.`);
    if (result) { setData((rules) => rules?.map((item) => item.key === rule.key ? result.data : item) ?? null); setDraft((current) => { const next = { ...current }; delete next[rule.key]; return next; }); }
  };
  const reset = async (rule: Rule) => {
    const result = await action.run<{ data: Rule }>(`/admin/rules/${rule.key}`, { method: 'DELETE' }, `${rule.label} reset to the default.`);
    if (result) setData((rules) => rules?.map((item) => item.key === rule.key ? result.data : item) ?? null);
  };
  const groups = [...new Set((data ?? []).map((rule) => rule.group))];
  return <section className="admin-content">
    <Heading title="Business rules" description="How the marketplace behaves: delivery area, rider matching, commission and payouts, time limits and customer options. Changes apply within a minute on every server and are recorded in the audit log." />
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    <Notices error={action.error} notice={action.notice} />
    {loading && <div className="loading-block"><span className="loading-indicator" />Loading rules…</div>}
    {groups.map((group) => <div key={group} className="rule-group"><h2 className="subsection-title">{group}</h2>
      {(data ?? []).filter((rule) => rule.group === group).map((rule) => <article key={rule.key} className="rule-card">
        <div><strong>{rule.label}</strong><p>{rule.description}</p><small>{rule.customised ? `Changed from default ${display(rule, rule.fallback)}${unit(rule) ? ' ' + unit(rule) : ''}` : 'Using the default'}</small></div>
        {rule.unit === 'switch'
          ? <label className="toggle"><input type="checkbox" checked={rule.value === 1} disabled={action.busy} onChange={(event) => void save(rule, event.target.checked ? 1 : 0)} /><span>{rule.value === 1 ? 'On' : 'Off'}</span></label>
          : <form className="rule-input" onSubmit={(event) => { event.preventDefault(); void save(rule, parse(rule, draft[rule.key] ?? display(rule, rule.value))); }}>
            <input aria-label={rule.label} type="number" step="any" min={rule.unit === 'share' ? rule.min * 100 : rule.min} max={rule.unit === 'share' ? rule.max * 100 : rule.max} value={draft[rule.key] ?? display(rule, rule.value)} onChange={(event) => setDraft({ ...draft, [rule.key]: event.target.value })} /><span>{unit(rule)}</span>
            <button className="primary-action" disabled={action.busy || draft[rule.key] === undefined}>Save</button>
            {rule.customised && <button className="table-action" type="button" disabled={action.busy} onClick={() => void reset(rule)}>Reset</button>}
          </form>}
      </article>)}
    </div>)}
    <p className="operational-note">Print and attestation prices (per-side rates, delivery fees, tax) are in Service catalogue. Each shop’s own prices are edited from Print shops → Manage.</p>
  </section>;
}

/* ───────────────────────── Reviews ───────────────────────── */

type ReviewRow = { id: string; shopRating: number; riderRating: number | null; comment: string | null; createdAt: string; Shop: { name: string }; User: { name: string; email: string }; Order: { reference: string } };

export function ReviewsPage({ onSessionExpired }: Expire) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const action = useAction(onSessionExpired);
  const { rows, pagination, loading, error } = usePaged<ReviewRow>('/admin/reviews', { page: String(page), pageSize: '50', search: search.trim() }, onSessionExpired, reloadKey);
  return <section className="admin-content">
    <Heading title="Reviews" description="Customer ratings of shops and riders. Remove reviews that break the rules (abuse, personal data, spam)." />
    <div className="resource-toolbar"><label className="search-field"><span className="sr-only">Search reviews</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search comment, shop or customer…" /></label></div>
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    <Notices error={action.error} notice={action.notice} />
    <div className="data-table"><table><thead><tr><th>Shop</th><th>Rating</th><th>Comment</th><th>Customer</th><th>Order</th><th>Date</th><th /></tr></thead><tbody>
      {loading && !rows.length && <tr><td colSpan={7}><div className="loading-block"><span className="loading-indicator" />Loading reviews…</div></td></tr>}
      {!loading && !rows.length && <tr><td colSpan={7}><div className="table-empty"><strong>No reviews</strong><span>Reviews appear after customers rate completed orders.</span></div></td></tr>}
      {rows.map((review) => <tr key={review.id}><td>{review.Shop.name}</td><td>{'★'.repeat(review.shopRating)}{review.riderRating ? <span className="table-secondary">Rider {review.riderRating}/5</span> : null}</td><td>{review.comment ?? '—'}</td><td>{review.User.name}<span className="table-secondary">{review.User.email}</span></td><td>{review.Order.reference}</td><td>{when(review.createdAt)}</td><td><button className="table-action table-action--danger" type="button" disabled={action.busy} onClick={() => { if (window.confirm('Remove this review? The shop rating is recalculated.')) void action.run(`/admin/reviews/${review.id}`, { method: 'DELETE' }, 'Review removed.').then((result) => { if (result) setReloadKey((key) => key + 1); }); }}>Remove</button></td></tr>)}
    </tbody></table></div>
    <Pager pagination={pagination} page={page} setPage={setPage} />
  </section>;
}

/* ───────────────────────── Announcements ───────────────────────── */

export function AnnouncementsPage({ onSessionExpired }: Expire) {
  const [form, setForm] = useState({ audience: 'ALL', title: '', body: '' });
  const action = useAction(onSessionExpired);
  return <section className="admin-content">
    <Heading title="Announcements" description="Send offers, news or reminders as a phone alert and in-app notification to everyone, or to one group: customers, shops, riders, agents or administrators. Urgent delivery requests are always sent first." />
    <form className="settings-card settings-card--stack" onSubmit={(event) => { event.preventDefault(); if (!window.confirm(`Send “${form.title}” to ${form.audience === 'ALL' ? 'everyone' : roleLabel[form.audience].toLowerCase() + 's'}?`)) return; void action.run<{ data: { recipients: number; phones?: number } }>('/admin/announcements', { method: 'POST', body: JSON.stringify(form) }, 'Announcement sent.').then((result) => { if (result) { action.setNotice(`Sent to ${result.data.recipients} people. ${result.data.phones ?? 0} of them have the app installed and get a phone alert; everyone sees it in the app.`); setForm({ ...form, title: '', body: '' }); } }); }}>
      <label>Send to<select value={form.audience} onChange={(event) => setForm({ ...form, audience: event.target.value })}><option value="ALL">Everyone</option>{ROLES.map((role) => <option key={role} value={role}>{roleLabel[role]}s</option>)}</select></label>
      <label>Title<input required minLength={3} maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="20% off prints this weekend" /></label>
      <label>Message<textarea required minLength={3} maxLength={1000} rows={5} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} placeholder="Order any print before Sunday and get 20% off delivery." /></label>
      <Notices error={action.error} notice={action.notice} />
      <button className="primary-action" disabled={action.busy}>{action.busy ? 'Sending…' : 'Send announcement'}</button>
    </form>
  </section>;
}

/* ───────────────────────── Plans & fees ───────────────────────── */

const pct = (rate: number) => `${(rate * 100).toFixed(rate * 100 % 1 ? 1 : 0)}%`;
const planSummary = (plan: Plan) => plan.kind === 'SUBSCRIPTION' ? `${lkr(plan.monthlyFee)}/month + ${pct(plan.commissionRate)} commission` : `${pct(plan.commissionRate)} commission, no monthly fee`;

function ShopPlanPicker({ shopId, current, onChanged, onSessionExpired }: Expire & { shopId: string; current: Plan | null; onChanged: (result: unknown) => void }) {
  const { data } = useLoad<{ plans: Plan[]; defaultCommissionRate: number }>('/admin/plans', onSessionExpired);
  const [planId, setPlanId] = useState(current?.id ?? '');
  const action = useAction(onSessionExpired);
  useEffect(() => setPlanId(current?.id ?? ''), [current?.id]);
  return <Section title="Billing plan">
    <Notices error={action.error} notice={action.notice} />
    <div className="inline-form inline-form--2"><select aria-label="Billing plan" value={planId} onChange={(event) => setPlanId(event.target.value)}>
      <option value="">Standard commission ({data ? pct(data.defaultCommissionRate) : '…'})</option>
      {(data?.plans ?? []).filter((plan) => plan.active || plan.id === current?.id).map((plan) => <option key={plan.id} value={plan.id}>{plan.name} — {planSummary(plan)}</option>)}
    </select><button className="primary-action" type="button" disabled={action.busy || planId === (current?.id ?? '')} onClick={() => void action.run(`/admin/shops/${shopId}/plan`, { method: 'PATCH', body: JSON.stringify({ planId: planId || null }) }, 'Plan changed. It applies to new orders; the shop was notified.').then(onChanged)}>Apply</button></div>
    <p className="operational-note">{current ? `Now on ${current.name}: ${planSummary(current)}.` : 'Now on the standard commission.'} Subscription fees are billed on the 1st of each month and appear in Finance.</p>
  </Section>;
}

export function PlansPage({ onSessionExpired, onOpenRules }: Expire & { onOpenRules: () => void }) {
  const { data, setData, loading, error, reload } = useLoad<{ plans: Plan[]; shopsOnDefault: number; defaultCommissionRate: number }>('/admin/plans', onSessionExpired);
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  const action = useAction(onSessionExpired);
  return <section className="admin-content">
    <Heading title="Plans & fees" description="How QuickDoc earns: shops pay a commission per order or a monthly subscription (with a lower commission), customers pay a service fee, and riders keep a share of each delivery fee." action={<button className="primary-action" type="button" onClick={() => setEditing('new')}>+ New plan</button>} />
    {error && <p className="error-notice" role="alert"><span>{error}</span></p>}
    <Notices error={action.error} notice={action.notice} />
    {loading && !data && <div className="loading-block"><span className="loading-indicator" />Loading plans…</div>}
    {data && <>
      <div className="plan-grid">
        <article className="plan-card plan-card--default"><span className="plan-kind">Default</span><h3>Standard commission</h3><strong>{pct(data.defaultCommissionRate)}</strong><p>For shops without a plan. {data.shopsOnDefault} shop{data.shopsOnDefault === 1 ? '' : 's'}.</p><button className="table-action" type="button" onClick={onOpenRules}>Change in Business rules</button></article>
        {data.plans.map((plan) => <article key={plan.id} className={`plan-card ${plan.active ? '' : 'plan-card--off'}`}>
          <span className="plan-kind">{plan.kind === 'SUBSCRIPTION' ? 'Subscription' : 'Commission'}{plan.active ? '' : ' · off'}</span>
          <h3>{plan.name}</h3>
          <strong>{plan.kind === 'SUBSCRIPTION' ? `${lkr(plan.monthlyFee)}/mo` : pct(plan.commissionRate)}</strong>
          <p>{planSummary(plan)}</p>
          {plan.description && <p className="plan-desc">{plan.description}</p>}
          <small>{plan._count?.shops ?? 0} shop{(plan._count?.shops ?? 0) === 1 ? '' : 's'} on this plan</small>
          <div className="row-actions"><button className="table-action" type="button" onClick={() => setEditing(plan)}>Edit</button><button className="table-action table-action--danger" type="button" disabled={action.busy} onClick={() => { if (window.confirm(`Delete the ${plan.name} plan? Its shops move to the standard commission.`)) void action.run(`/admin/plans/${plan.id}`, { method: 'DELETE' }, 'Plan deleted.').then((result) => { if (result) reload(); }); }}>Delete</button></div>
        </article>)}
      </div>
      <h2 className="subsection-title">Fees at a glance</h2>
      <div className="fee-list">
        <div><strong>Customer service fee</strong><span>Flat fee per order (Catalogue &amp; pricing → SHOP_SERVICE_FEE) plus an optional percentage (Business rules → Customer service fee).</span></div>
        <div><strong>Rider share of delivery fee</strong><span>Business rules → Rider share of delivery fee. Applies to print deliveries and attestation pickups and returns.</span></div>
        <div><strong>Shop commission</strong><span>From the shop’s plan, or the standard commission. Taken from printing and items, not from delivery.</span></div>
        <div><strong>Monthly subscriptions</strong><span>Billed automatically each month as a fee the shop owes; record payment in Finance.</span></div>
      </div>
      <button className="secondary-action" type="button" onClick={onOpenRules}>Open Business rules</button>
    </>}
    {editing && <PlanEditor plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(plan) => { setEditing(null); setData((current) => current ? { ...current, plans: [...current.plans.filter((item) => item.id !== plan.id), plan] } : current); reload(); }} onSessionExpired={onSessionExpired} />}
  </section>;
}

function PlanEditor({ plan, onClose, onSaved, onSessionExpired }: Expire & { plan: Plan | null; onClose: () => void; onSaved: (plan: Plan) => void }) {
  const [form, setForm] = useState({ name: plan?.name ?? '', kind: plan?.kind ?? 'SUBSCRIPTION', monthlyFee: String(plan?.monthlyFee ?? 2500), commission: String(plan ? Math.round(plan.commissionRate * 1000) / 10 : 5), description: plan?.description ?? '', active: plan?.active ?? true });
  const action = useAction(onSessionExpired);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { name: form.name, kind: form.kind, monthlyFee: form.kind === 'COMMISSION' ? 0 : Number(form.monthlyFee), commissionRate: Number(form.commission) / 100, description: form.description || undefined, active: form.active };
    const result = await action.run<{ data: Plan }>(plan ? `/admin/plans/${plan.id}` : '/admin/plans', { method: plan ? 'PATCH' : 'POST', body: JSON.stringify(body) }, 'Plan saved.');
    if (result) onSaved(result.data);
  };
  return <Drawer title={plan ? `Edit ${plan.name}` : 'New plan'} subtitle="Changes apply to new orders; existing orders keep their commission." onClose={onClose}>
    <form className="drawer-form" onSubmit={(event) => void submit(event)}>
      <Field label="Plan name"><input required minLength={2} maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Pro" /></Field>
      <Field label="Type"><div className="role-picker">{(['SUBSCRIPTION', 'COMMISSION'] as const).map((kind) => <label key={kind} className={form.kind === kind ? 'checked' : ''}><input type="radio" name="kind" checked={form.kind === kind} onChange={() => setForm({ ...form, kind })} />{kind === 'SUBSCRIPTION' ? 'Monthly subscription' : 'Commission only'}</label>)}</div></Field>
      {form.kind === 'SUBSCRIPTION' && <Field label="Monthly fee (LKR)"><input type="number" min="0" step="0.01" required value={form.monthlyFee} onChange={(event) => setForm({ ...form, monthlyFee: event.target.value })} /></Field>}
      <Field label="Commission on printing and items (%)" hint={form.kind === 'SUBSCRIPTION' ? 'Usually lower than the standard commission, or 0.' : 'Taken from each order’s printing and items.'}><input type="number" min="0" max="90" step="0.1" required value={form.commission} onChange={(event) => setForm({ ...form, commission: event.target.value })} /></Field>
      <Field label="Description" hint="Shown to shops."><textarea rows={3} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
      <label className="switch-row"><input type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} /> Available to assign</label>
      <Notices error={action.error} notice={action.notice} />
      <div className="drawer-actions"><button className="secondary-action" type="button" onClick={onClose}>Cancel</button><button className="primary-action" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save plan'}</button></div>
    </form>
  </Drawer>;
}
