'use client';

import { reportError } from './monitoring';
import { PasswordInput } from './password-input';
import { FormEvent, ReactNode, useEffect, useState } from 'react';
import {
  AdminApiError,
  adminLogin,
  adminLogout,
  adminRequest,
} from './admin-api';
import PlatformCatalogPage from './catalog-page';
import SupportAdminPage from './support-page';
import { LiveDeliveriesPage } from './live-deliveries';
import { PlansPage, AgentDrawer, AnnouncementsPage, AttestationJobsPage, DashboardPanels, OrderDrawer, PeoplePage, ReviewsPage, RiderDrawer, RulesPage, ShopDrawer } from './manage';

type AdminView =
  | 'overview'
  | 'users'
  | 'shops'
  | 'riders'
  | 'agents'
  | 'orders'
  | 'attestation'
  | 'rules'
  | 'plans'
  | 'reviews'
  | 'announcements'
  | 'live'
  | 'services'
  | 'finance'
  | 'support'
  | 'audit'
  | 'settings';

type AdminUser = { id: string; name: string; email: string; suspended: boolean; createdAt: string; UserRole: { role: string }[]; CustomerProfile: { phone: string | null } | null; _count: { orders: number } };
type AdminShop = { id: string; name: string; address: string; phone: string; status: string; isOpen: boolean; createdAt: string; owner: { name: string; email: string }; _count: { Order: number } };
type AdminRider = { userId: string; phone: string | null; vehicleType: string | null; registration: string | null; status: string; createdAt: string; User: { name: string; email: string }; RiderAvailability: { online: boolean; updatedAt: string } | null; _count: { DeliveryAssignment: number } };
type AdminAgent = { id: string; userId: string; businessName: string; address: string; phone: string; status: string; isOpen: boolean; createdAt: string; user: { name: string; email: string }; _count: { jobs: number; services: number } };
type AdminOrder = { id: string; reference: string; status: string; currency: string; total: number | string; createdAt: string; customer: { name: string; email: string }; Shop: { name: string }; Payment: { status: string; method: string; amount: number | string } | null; DeliveryAssignment: { RiderProfile: { User: { name: string; email: string } } } | null };
type AdminAudit = { id: string; action: string; entityId: string | null; createdAt: string; User: { name: string; email: string } | null };
type ListResult<T> = { data: T[]; pagination: { page: number; pageSize: number; total: number; pageCount: number } };
type AdminSession = { id: string; email: string; roles: string[] };

const nav: { id: AdminView; label: string; icon: string; group: string }[] = [
  { id: 'overview', label: 'Overview', icon: 'grid', group: 'Operations' },
  { id: 'orders', label: 'Print orders', icon: 'orders', group: 'Operations' },
  { id: 'attestation', label: 'Attestation bookings', icon: 'audit', group: 'Operations' },
  { id: 'live', label: 'Live deliveries', icon: 'route', group: 'Operations' },
  { id: 'support', label: 'Support', icon: 'help', group: 'Operations' },
  { id: 'users', label: 'People & roles', icon: 'users', group: 'Accounts' },
  { id: 'shops', label: 'Print shops', icon: 'shop', group: 'Accounts' },
  { id: 'riders', label: 'Riders', icon: 'route', group: 'Accounts' },
  { id: 'agents', label: 'Attestation agents', icon: 'agents', group: 'Accounts' },
  { id: 'services', label: 'Catalogue & pricing', icon: 'tag', group: 'Business' },
  { id: 'plans', label: 'Plans & fees', icon: 'wallet', group: 'Business' },
  { id: 'rules', label: 'Business rules', icon: 'settings', group: 'Business' },
  { id: 'finance', label: 'Finance', icon: 'wallet', group: 'Business' },
  { id: 'reviews', label: 'Reviews', icon: 'help', group: 'Business' },
  { id: 'announcements', label: 'Announcements', icon: 'audit', group: 'Business' },
  { id: 'audit', label: 'Audit log', icon: 'audit', group: 'System' },
  { id: 'settings', label: 'Settings', icon: 'settings', group: 'System' },
];

const ORDER_STATUSES = [
  'PENDING_ACCEPTANCE',
  'ACCEPTED',
  'REJECTED',
  'PRINTING',
  'READY_FOR_PICKUP',
  'RIDER_ASSIGNED',
  'PICKED_UP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'DELIVERY_FAILED',
];

function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    users: 'M16 21a5 5 0 0 0-10 0M11 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM18 8a3 3 0 0 1 0 6M20 20a4 4 0 0 0-3-3.7',
    shop: 'M4 10h16l-1-6H5zM5 10v10h14V10M9 20v-6h6v6',
    route: 'M6 20V9l6-5 6 5v11M9 20v-6h6v6',
    agents: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0M18 8h4M20 6v4',
    orders: 'M6 3h12v18H6zM9 7h6M9 11h6M9 15h4',
    tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
    wallet: 'M3 6h18v13H3zM3 10h18M16 14h2',
    help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 4.2 1.8c-1.1.8-1.7 1.3-1.7 2.7M12 17h.01',
    audit: 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h4',
    settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.8 1.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-2.6V20a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L7.6 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 6.4 14h-.2v-2.6h.2A1.7 1.7 0 0 0 8 10.4a1.7 1.7 0 0 0-.3-1.9l-.1-.1L9.4 6.6l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 12.4 5.4v-.2H15v.2A1.7 1.7 0 0 0 16 7a1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 8.4l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2V14H21a1.7 1.7 0 0 0-1.6 1z',
  };
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export default function AdminPortal() {
  const [authState, setAuthState] = useState<'checking' | 'signed-out' | 'ready' | 'error'>('checking');
  const [session, setSession] = useState<AdminSession | null>(null);
  const [authError, setAuthError] = useState('');
  const [view, setView] = useState<AdminView>('overview');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    adminRequest<{ data: AdminSession }>('/auth/session')
      .then(({ data }) => {
        if (!active) return;
        if (!data.roles.includes('ADMIN')) {
          setAuthState('signed-out');
          setAuthError('This account does not have administrator access.');
          return;
        }
        setSession(data);
        setAuthState('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof AdminApiError && (error.status === 401 || error.status === 403)) {
          setAuthState('signed-out');
          if (error.status === 403) setAuthError(error.message);
        } else {
          setAuthError(error instanceof Error ? error.message : 'Could not verify your session.');
          setAuthState('error');
        }
      });
    return () => { active = false; };
  }, []);

  const handleLogin = async (email: string, password: string) => {
    const user = await adminLogin(email, password);
    setSession(user);
    setAuthError('');
    setAuthState('ready');
  };

  const handleLogout = async () => {
    try {
      await adminLogout();
    } catch {
      setAuthError('Could not confirm sign-out with the API. This browser session has been cleared.');
    } finally {
      setSession(null);
      setAuthState('signed-out');
      setView('overview');
    }
  };

  const handleSessionExpired = () => {
    setSession(null);
    setAuthState('signed-out');
    setAuthError('Your session has expired. Sign in again.');
  };

  if (authState === 'checking') {
    return <main className="admin-auth-wait" aria-live="polite">Checking administrator session…</main>;
  }
  if (authState === 'error') {
    return <main className="admin-auth-wait"><div role="alert"><h1>Could not verify your session</h1><p>{authError}</p><button className="primary-action" type="button" onClick={() => window.location.reload()}>Retry</button></div></main>;
  }
  if (authState === 'signed-out' || !session) {
    return <AdminLogin initialError={authError} onLogin={handleLogin} />;
  }

  return (
    <div className="admin-shell">
      {mobileOpen && <button className="mobile-backdrop" aria-label="Close navigation" type="button" onClick={() => setMobileOpen(false)} />}
      <aside className={`admin-sidebar ${mobileOpen ? 'admin-sidebar--open' : ''}`}>
        <div className="brand"><img src="/logo/tabibi-logo.svg" alt="tabibi" /></div>
        <nav aria-label="Admin sections">{[...new Set(nav.map((item) => item.group))].map((group) => <div key={group} className="nav-group"><div className="sidebar__label">{group}</div>{nav.filter((item) => item.group === group).map((item) => <button className={view === item.id ? 'active' : ''} key={item.id} type="button" aria-current={view === item.id ? 'page' : undefined} onClick={() => { setView(item.id); setMobileOpen(false); }}><Icon name={item.icon} /><span>{item.label}</span></button>)}</div>)}</nav>
        <div className="admin-account"><span className="admin-avatar">SA</span><span className="admin-account__details"><strong>Super admin</strong><small>{session.email}</small></span><button type="button" aria-label="Log out" title="Log out" onClick={handleLogout}>↗</button></div>
      </aside>
      <main className="admin-main">
        <header className="topbar"><button className="admin-menu" type="button" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><span /><span /><span /></button><div className="breadcrumb"><span>Administration</span><b>›</b><strong>{nav.find((item) => item.id === view)?.label}</strong></div><div className="topbar__actions"><span className="topbar__role">ADMIN</span><div className="topbar__avatar" aria-hidden="true">SA</div></div></header>
        {view === 'overview' && <Overview onNavigate={setView} onSessionExpired={handleSessionExpired} />}
        {view === 'users' && <PeoplePage currentUserId={session.id} onSessionExpired={handleSessionExpired} />}
        {view === 'attestation' && <AttestationJobsPage onSessionExpired={handleSessionExpired} />}
        {view === 'rules' && <RulesPage onSessionExpired={handleSessionExpired} />}
        {view === 'plans' && <PlansPage onSessionExpired={handleSessionExpired} onOpenRules={() => setView('rules')} />}
        {view === 'reviews' && <ReviewsPage onSessionExpired={handleSessionExpired} />}
        {view === 'announcements' && <AnnouncementsPage onSessionExpired={handleSessionExpired} />}
        {view === 'shops' && <ShopsPage reloadKey={reloadKey} onMutation={() => setReloadKey((key) => key + 1)} onSessionExpired={handleSessionExpired} />}
        {view === 'riders' && <RidersPage reloadKey={reloadKey} onMutation={() => setReloadKey((key) => key + 1)} onSessionExpired={handleSessionExpired} />}
        {view === 'agents' && <AgentsPage reloadKey={reloadKey} onMutation={() => setReloadKey((key) => key + 1)} onSessionExpired={handleSessionExpired} />}
        {view === 'orders' && <OrdersPage reloadKey={reloadKey} onMutation={() => setReloadKey((key) => key + 1)} onSessionExpired={handleSessionExpired} />}
        {view === 'services' && <PlatformCatalogPage onSessionExpired={handleSessionExpired} />}
        {view === 'live' && <LiveDeliveriesPage onSessionExpired={handleSessionExpired} />}
        {view === 'finance' && <FinancePage onSessionExpired={handleSessionExpired} />}
        {view === 'support' && <SupportAdminPage adminId={session.id} onSessionExpired={handleSessionExpired} />}
        {view === 'audit' && <AuditPage reloadKey={reloadKey} onSessionExpired={handleSessionExpired} />}
        {view === 'settings' && <SettingsPage onSessionExpired={handleSessionExpired} />}
      </main>
    </div>
  );
}

function AdminLogin({ onLogin, initialError }: { onLogin: (email: string, password: string) => Promise<void>; initialError: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await onLogin(email.trim(), password);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sign-in failed. Try again.');
    } finally {
      setSubmitting(false);
    }
  };
  return <main className="admin-login"><section className="admin-login-copy"><span className="registration-mark"><img src="/logo/tabibi-logo-reversed.svg" alt="tabibi" /></span><p>SUPER ADMIN</p><h1>Marketplace operations, in one place.</h1><p>Manage customers, partner verification, orders and platform operations.</p></section><section className="admin-login-panel"><p className="step-label">Secure administration</p><h1>Welcome back.</h1><p className="admin-login-copytext">Sign in with your administrator account.</p><form onSubmit={submit}><label>Email address<input type="email" autoComplete="username" required maxLength={254} value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} placeholder="admin@example.com" /></label><label>Password<PasswordInput  autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} placeholder="Your password" /></label>{error && <p className="registration-error" role="alert">{error}</p>}<button type="submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}</button></form></section></main>;
}

function PageHeading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="admin-heading"><div><h1>{title}</h1>{description && <p className="admin-heading__description">{description}</p>}</div>{action}</div>;
}

function Overview({ onNavigate, onSessionExpired }: { onNavigate: (view: AdminView) => void; onSessionExpired: () => void }) {
  const navigate = (next: string) => onNavigate(next as AdminView);
  const [overview, setOverview] = useState<{ users: number; shops: number; pendingShops: number; riders: number; pendingRiders: number; agents: number; pendingAgents: number; orders: number } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = () => {
    setLoading(true);
    setError('');
    adminRequest<{ data: NonNullable<typeof overview> }>('/admin/overview')
      .then((result) => setOverview(result.data))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not load platform overview.');
        if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      })
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  return <section className="admin-content"><PageHeading title="Operations overview" description="Marketplace activity and outstanding partner reviews." action={<button className="secondary-action" type="button" onClick={load} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>} />
    {error && <ErrorNotice message={error} onRetry={load} />}
    {loading && !overview ? <LoadingBlock label="Loading platform metrics" /> : overview && <>
      <div className="metric-grid"><Metric label="Customers" value={overview.users} detail="Registered accounts" /><Metric label="Print shops" value={overview.shops} detail={`${overview.pendingShops} pending review`} /><Metric label="Riders" value={overview.riders} detail={`${overview.pendingRiders} pending review`} /><Metric label="Orders" value={overview.orders} detail="Marketplace orders" /></div>
      <DashboardPanels onNavigate={navigate} onSessionExpired={onSessionExpired} /><div className="admin-overview-grid"><article className="panel-card"><div className="panel-heading"><strong>Partner reviews</strong><span>Applications awaiting a decision</span></div><AttentionLine label="Print shops" count={overview.pendingShops} onClick={() => onNavigate('shops')} /><AttentionLine label="Riders" count={overview.pendingRiders} onClick={() => onNavigate('riders')} /><AttentionLine label="Attestation agents" count={overview.pendingAgents} onClick={() => onNavigate('agents')} /></article><article className="panel-card"><div className="panel-heading"><strong>Quick access</strong><span>Operational records</span></div><button className="quick-link" type="button" onClick={() => onNavigate('orders')}>Review marketplace orders <span aria-hidden="true">→</span></button><button className="quick-link" type="button" onClick={() => onNavigate('finance')}>View payment and settlement records <span aria-hidden="true">→</span></button><button className="quick-link" type="button" onClick={() => onNavigate('audit')}>Inspect administrator activity <span aria-hidden="true">→</span></button></article></div>
    </>}</section>;
}

function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article className="metric-card"><span>{label}</span><strong>{new Intl.NumberFormat().format(value)}</strong><p>{detail}</p></article>;
}

function AttentionLine({ label, count, onClick }: { label: string; count: number; onClick: () => void }) {
  return <button className="empty-line" type="button" onClick={onClick}><span>{label}</span><strong>{count}</strong></button>;
}

function ResourcePage<T extends { id?: string; userId?: string }>({
  title,
  description,
  endpoint,
  columns,
  renderRow,
  reloadKey,
  onMutation,
  onSessionExpired,
}: {
  title: string;
  description: string;
  endpoint: string;
  columns: string[];
  renderRow: (item: T, performAction: (id: string, path: string, body: unknown) => Promise<boolean>, busy: boolean) => ReactNode;
  reloadKey: number;
  onMutation?: () => void;
  onSessionExpired: () => void;
}) {
  const [items, setItems] = useState<T[]>([]);
  const [pagination, setPagination] = useState<ListResult<T>['pagination'] | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({ page: String(page), pageSize: '50' });
      if (search.trim()) params.set('search', search.trim());
      adminRequest<ListResult<T>>(`${endpoint}?${params.toString()}`, { signal: controller.signal })
        .then((result) => { setItems(result.data); setPagination(result.pagination); })
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return;
          setError(reason instanceof Error ? reason.message : `Could not load ${title.toLowerCase()}.`);
          if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, search ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [endpoint, page, search, reloadKey, retryKey]);

  const performAction = async (id: string, path: string, body: unknown) => {
    if (busyId) return false;
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      await adminRequest(path, { method: 'PATCH', body: JSON.stringify(body) });
      setNotice('Change saved.');
      onMutation?.();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The change could not be saved.');
      if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      return false;
    } finally {
      setBusyId('');
    }
  };

  return <section className="admin-content"><PageHeading title={title} description={description} />
    <div className="resource-toolbar"><label className="search-field"><span className="sr-only">Search {title.toLowerCase()}</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></svg><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder={`Search ${title.toLowerCase()}…`} /></label>{pagination && <span className="result-count">{pagination.total.toLocaleString()} records</span>}</div>
    {error && <ErrorNotice message={error} onRetry={() => setRetryKey((key) => key + 1)} />}
    {notice && <p className="success-notice" role="status">{notice}</p>}
    <div className="data-table"><table><thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead><tbody>
      {loading && items.length === 0 && <tr><td colSpan={columns.length}><LoadingBlock label={`Loading ${title.toLowerCase()}`} /></td></tr>}
      {!loading && items.length === 0 && <tr><td colSpan={columns.length}><div className="table-empty"><strong>{search ? 'No matching records' : `No ${title.toLowerCase()} yet`}</strong><span>{search ? 'Try another search term.' : 'Records will appear here when the platform has data.'}</span></div></td></tr>}
      {items.map((item) => {
        const id = item.id ?? item.userId ?? '';
        return <tr key={id}>{renderRow(item, (targetId, path, body) => performAction(targetId, path, body), busyId === id)}</tr>;
      })}
    </tbody></table></div>
    {pagination && pagination.pageCount > 1 && <div className="pagination"><span>Page {pagination.page} of {pagination.pageCount}</span><div><button className="secondary-action" type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="secondary-action" type="button" disabled={page >= pagination.pageCount || loading} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>}
    {busyId && <span className="sr-only" role="status">Saving change…</span>}
  </section>;
}

function ShopsPage(props: { reloadKey: number; onMutation: () => void; onSessionExpired: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return <>{open && <ShopDrawer id={open} onClose={() => setOpen(null)} onChanged={props.onMutation} onSessionExpired={props.onSessionExpired} />}<ResourcePage<AdminShop> {...props} title="Print shops" description="Review partner applications and manage marketplace availability." endpoint="/admin/shops" columns={['Shop', 'Owner', 'Contact', 'Orders', 'Status', 'Actions']} renderRow={(shop, action, busy) => <>
    <td><strong className="table-primary">{shop.name}</strong><span className="table-secondary">{shop.address}</span></td><td>{shop.owner.name}<span className="table-secondary">{shop.owner.email}</span></td><td>{shop.phone}</td><td>{shop._count.Order}</td><td><StatusBadge status={shop.status} /></td><td><div className="row-actions"><button className="table-action" type="button" onClick={() => setOpen(shop.id)}>Manage</button><ApprovalActions id={shop.id} status={shop.status} path={`/admin/shops/${shop.id}/status`} onAction={action} label={shop.name} busy={busy} /></div></td>
  </>} /></>;
}

function RidersPage(props: { reloadKey: number; onMutation: () => void; onSessionExpired: () => void }) {
  const [open, setOpen] = useState<AdminRider | null>(null);
  return <>{open && <RiderDrawer rider={open} onClose={() => setOpen(null)} onChanged={props.onMutation} onSessionExpired={props.onSessionExpired} />}<ResourcePage<AdminRider> {...props} title="Riders" description="Review courier applications and see their current availability." endpoint="/admin/riders" columns={['Rider', 'Phone', 'Vehicle', 'Assignments', 'Availability', 'Status', 'Actions']} renderRow={(rider, action, busy) => <>
    <td><strong className="table-primary">{rider.User.name}</strong><span className="table-secondary">{rider.User.email}</span></td><td>{rider.phone ?? '—'}</td><td>{rider.vehicleType ?? '—'}{rider.registration && <span className="table-secondary">{rider.registration}</span>}</td><td>{rider._count.DeliveryAssignment}</td><td>{rider.RiderAvailability?.online ? <StatusBadge status="ONLINE" /> : 'Offline'}</td><td><StatusBadge status={rider.status} /></td><td><div className="row-actions"><button className="table-action" type="button" onClick={() => setOpen(rider)}>Manage</button><ApprovalActions id={rider.userId} status={rider.status} path={`/admin/riders/${rider.userId}/status`} onAction={action} label={rider.User.name} busy={busy} /></div></td>
  </>} /></>;
}

function AgentsPage(props: { reloadKey: number; onMutation: () => void; onSessionExpired: () => void }) {
  const [open, setOpen] = useState<AdminAgent | null>(null);
  return <>{open && <AgentDrawer agent={open} onClose={() => setOpen(null)} onChanged={props.onMutation} onSessionExpired={props.onSessionExpired} />}<ResourcePage<AdminAgent> {...props} title="Attestation agents" description="Review service-provider applications and manage acceptance of new jobs." endpoint="/admin/agents" columns={['Business', 'Account owner', 'Contact', 'Jobs', 'Availability', 'Status', 'Actions']} renderRow={(agent, action, busy) => <>
    <td><strong className="table-primary">{agent.businessName}</strong><span className="table-secondary">{agent.address}</span></td><td>{agent.user.name}<span className="table-secondary">{agent.user.email}</span></td><td>{agent.phone}</td><td>{agent._count.jobs}</td><td>{agent.isOpen ? <StatusBadge status="OPEN" /> : 'Closed'}</td><td><StatusBadge status={agent.status} /></td><td><div className="row-actions"><button className="table-action" type="button" onClick={() => setOpen(agent)}>Manage</button><ApprovalActions id={agent.userId} status={agent.status} path={`/admin/agents/${agent.userId}/status`} onAction={action} label={agent.businessName} busy={busy} /></div></td>
  </>} /></>;
}

function ApprovalActions({ id, status, path, onAction, label, busy }: { id: string; status: string; path: string; onAction: (id: string, path: string, body: unknown) => Promise<boolean>; label: string; busy: boolean }) {
  if (status === 'PENDING') {
    return <div className="row-actions"><button className="table-action" type="button" disabled={busy} onClick={() => void onAction(id, path, { status: 'APPROVED' })}>Approve</button><button className="table-action table-action--danger" type="button" disabled={busy} onClick={() => { if (window.confirm(`Reject ${label}?`)) void onAction(id, path, { status: 'REJECTED' }); }}>Reject</button></div>;
  }
  if (status === 'APPROVED') {
    return <button className="table-action table-action--danger" type="button" disabled={busy} onClick={() => { if (window.confirm(`Suspend ${label}? They will no longer accept new work.`)) void onAction(id, path, { status: 'SUSPENDED' }); }}>Suspend</button>;
  }
  if (status === 'SUSPENDED' || status === 'REJECTED') {
    return <button className="table-action" type="button" disabled={busy} onClick={() => { if (window.confirm(`Approve ${label} and restore marketplace availability?`)) void onAction(id, path, { status: 'APPROVED' }); }}>Approve</button>;
  }
  return <span>—</span>;
}

function OrdersPage(props: { reloadKey: number; onMutation: () => void; onSessionExpired: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return <>{open && <OrderDrawer id={open} onClose={() => setOpen(null)} onChanged={props.onMutation} onSessionExpired={props.onSessionExpired} />}<ResourcePage<AdminOrder> {...props} title="Print orders" description="Every print order. Open one to see items, money, timeline and rider; change status, reassign the rider or update payment." endpoint="/admin/orders" columns={['Order', 'Customer', 'Shop', 'Payment', 'Total', 'Status', 'Update status']} renderRow={(order, action, busy) => <OrderRow order={order} onAction={action} busy={busy} onOpen={() => setOpen(order.id)} />} /></>;
}

function OrderRow({ order, onAction, busy, onOpen }: { order: AdminOrder; onAction: (id: string, path: string, body: unknown) => Promise<boolean>; busy: boolean; onOpen: () => void }) {
  const [status, setStatus] = useState(order.status);
  const [reason, setReason] = useState('');
  return <>
    <td><button className="link-button table-primary" type="button" onClick={onOpen}>{order.reference}</button><span className="table-secondary">{formatDate(order.createdAt)}</span></td><td>{order.customer.name}<span className="table-secondary">{order.customer.email}</span></td><td>{order.Shop.name}</td><td>{order.Payment ? <><StatusBadge status={order.Payment.status} /><span className="table-secondary">{formatStatus(order.Payment.method)}</span></> : 'Not recorded'}</td><td>{formatMoney(order.total, order.currency)}</td><td><StatusBadge status={order.status} /></td><td><div className="order-status-control"><label className="sr-only" htmlFor={`order-status-${order.id}`}>New status for {order.reference}</label><select id={`order-status-${order.id}`} disabled={busy} value={status} onChange={(event) => setStatus(event.target.value)}>{ORDER_STATUSES.map((value) => <option key={value} value={value}>{formatStatus(value)}</option>)}</select><label className="sr-only" htmlFor={`order-reason-${order.id}`}>Reason for changing {order.reference}</label><input id={`order-reason-${order.id}`} disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="Reason required" /><button className="table-action" type="button" disabled={busy || status === order.status || reason.trim().length < 3} onClick={() => { if (window.confirm(`Update ${order.reference} to ${formatStatus(status)}?`)) void onAction(order.id, `/admin/orders/${order.id}/status`, { status, reason: reason.trim() }).then((saved) => { if (saved) setReason(''); }); }}>Save</button></div></td>
  </>;
}

type FinanceData = {
  payments: { id: string; amount: number | string; method: string; status: string; gatewayReference: string | null; createdAt: string; Order: { reference: string; currency: string; customer: { name: string; email: string } } }[];
  settlements: { id: string; kind?: string; amount: number | string; status: string; reference: string | null; note?: string | null; paidAt?: string | null; createdAt: string; Order?: { reference: string } | null; AttestationJob?: { reference: string } | null; Shop: { name: string } | null; RiderProfile: { User: { name: string; email: string } } | null; AgentProfile: { businessName: string } | null }[];
  paidTotal: number;
  pendingSettlementTotal: number;
  pendingCashTotal?: number;
};

function SettlementRow({ settlement, onPaid }: { settlement: FinanceData['settlements'][number]; onPaid: (id: string, reference: string) => Promise<boolean> }) {
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const remittance = settlement.kind === 'CASH_REMITTANCE' || settlement.kind === 'SUBSCRIPTION_FEE';
  const subscription = settlement.kind === 'SUBSCRIPTION_FEE';
  const partner = settlement.Shop?.name ?? settlement.RiderProfile?.User.name ?? settlement.AgentProfile?.businessName ?? 'Unassigned partner';
  return <tr>
    <td><strong className="table-primary">{settlement.Order?.reference ?? settlement.AttestationJob?.reference ?? '—'}</strong><span className="table-secondary">{settlement.note ?? ''}</span></td>
    <td>{partner}<span className="table-secondary">{subscription ? 'Shop owes Tabibi (monthly plan fee)' : remittance ? 'Rider owes Tabibi (cash collected)' : 'Tabibi owes partner'}</span></td>
    <td><StatusBadge status={settlement.status} />{settlement.reference && <span className="table-secondary">Ref {settlement.reference}</span>}</td>
    <td>{formatMoney(settlement.amount, 'LKR')}</td>
    <td>{formatDate(settlement.createdAt)}</td>
    <td>{settlement.status === 'PENDING' ? <div className="order-status-control">
      <label className="sr-only" htmlFor={`settlement-ref-${settlement.id}`}>{remittance ? 'Receipt number' : 'Transfer reference'} for {partner}</label>
      <input id={`settlement-ref-${settlement.id}`} disabled={busy} value={reference} maxLength={120} onChange={(event) => setReference(event.target.value)} placeholder={remittance ? 'Receipt no.' : 'Transfer ref'} />
      <button className="table-action" type="button" disabled={busy || reference.trim().length < 3} onClick={() => {
        if (!window.confirm(remittance ? `Record ${formatMoney(settlement.amount, 'LKR')} cash received from ${partner}?` : `Record a payout of ${formatMoney(settlement.amount, 'LKR')} to ${partner}?`)) return;
        setBusy(true);
        void onPaid(settlement.id, reference.trim()).then((saved) => { if (saved) setReference(''); }).finally(() => setBusy(false));
      }}>{remittance ? 'Cash received' : 'Mark paid'}</button>
    </div> : <span className="table-secondary">{settlement.paidAt ? formatDate(settlement.paidAt) : '—'}</span>}</td>
  </tr>;
}

function FinancePage({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [finance, setFinance] = useState<FinanceData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const markPaid = async (id: string, reference: string) => {
    setError('');
    setNotice('');
    try {
      await adminRequest(`/admin/settlements/${encodeURIComponent(id)}/paid`, { method: 'PATCH', body: JSON.stringify({ reference }) });
      const result = await adminRequest<{ data: FinanceData }>('/admin/finance');
      setFinance(result.data);
      setNotice('Settlement recorded and the partner was notified.');
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The settlement could not be updated.');
      if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      return false;
    }
  };
  useEffect(() => {
    adminRequest<{ data: FinanceData }>('/admin/finance')
      .then((result) => setFinance(result.data))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not load financial records.');
        if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      })
      .finally(() => setLoading(false));
  }, []);
  return <section className="admin-content"><PageHeading title="Finance" description="Cash-on-delivery payments, partner payouts and rider cash handovers. Record a settlement only after the money has actually moved." />
    {error && <ErrorNotice message={error} onRetry={() => window.location.reload()} />}
    {notice && <p className="operational-note" role="status">{notice}</p>}
    {loading && <LoadingBlock label="Loading financial records" />}
    {finance && <>
      <div className="metric-grid metric-grid--finance"><Metric label="Payments received" value={finance.payments.length} detail="Recent payment records" /><article className="metric-card"><span>Paid total</span><strong className="metric-card__money">{formatMoney(finance.paidTotal, 'LKR')}</strong><p>All confirmed payment records</p></article><article className="metric-card"><span>Payouts owed</span><strong className="metric-card__money">{formatMoney(finance.pendingSettlementTotal, 'LKR')}</strong><p>Pending partner payouts</p></article><article className="metric-card"><span>Cash held by riders</span><strong className="metric-card__money">{formatMoney(finance.pendingCashTotal ?? 0, 'LKR')}</strong><p>Collected on delivery, not yet handed over</p></article><Metric label="Settlements" value={finance.settlements.length} detail="Recent partner settlements" /></div>
      <h2 className="subsection-title">Payments</h2><div className="data-table"><table><thead><tr><th>Order</th><th>Customer</th><th>Method</th><th>Status</th><th>Amount</th><th>Recorded</th></tr></thead><tbody>{finance.payments.map((payment) => <tr key={payment.id}><td>{payment.Order.reference}</td><td>{payment.Order.customer.name}<span className="table-secondary">{payment.Order.customer.email}</span></td><td>{formatStatus(payment.method)}</td><td><StatusBadge status={payment.status} /></td><td>{formatMoney(payment.amount, payment.Order.currency)}</td><td>{formatDate(payment.createdAt)}</td></tr>)}{finance.payments.length === 0 && <tr><td colSpan={6}><div className="table-empty"><strong>No payments recorded</strong></div></td></tr>}</tbody></table></div>
      <h2 className="subsection-title">Settlements</h2><div className="data-table"><table><thead><tr><th>For</th><th>Partner</th><th>Status</th><th>Amount</th><th>Created</th><th>Record</th></tr></thead><tbody>{finance.settlements.map((settlement) => <SettlementRow key={settlement.id} settlement={settlement} onPaid={markPaid} />)}{finance.settlements.length === 0 && <tr><td colSpan={6}><div className="table-empty"><strong>No settlements recorded</strong></div></td></tr>}</tbody></table></div>
      <p className="operational-note">Settlements are created automatically when an order or attestation completes. Recording one here does not move money; it confirms a transfer or cash handover you have already made. Online card payments and refunds are not enabled.</p>
    </>}</section>;
}

function AuditPage(props: { reloadKey: number; onSessionExpired: () => void }) {
  return <ResourcePage<AdminAudit> {...props} title="Audit log" description="Recent administrator actions recorded by the platform." endpoint="/admin/audit" columns={['Action', 'Administrator', 'Record', 'Time']} renderRow={(entry) => <>
    <td><strong className="table-primary">{formatStatus(entry.action)}</strong></td><td>{entry.User?.name ?? 'System'}{entry.User?.email && <span className="table-secondary">{entry.User.email}</span>}</td><td className="table-id">{entry.entityId ?? '—'}</td><td>{formatDate(entry.createdAt)}</td>
  </>} />;
}

function SettingsPage({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [currency, setCurrency] = useState('LKR');
  const [country, setCountry] = useState('Sri Lanka');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    adminRequest<{ data: Record<string, unknown> }>('/admin/settings')
      .then(({ data }) => {
        if (typeof data['platform.currency'] === 'string') setCurrency(data['platform.currency']);
        if (typeof data['platform.country'] === 'string') setCountry(data['platform.country']);
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not load platform settings.');
        if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      })
      .finally(() => setLoading(false));
  }, []);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await adminRequest('/admin/settings', { method: 'PATCH', body: JSON.stringify({ currency: currency.trim(), country: country.trim() }) });
      setMessage('Platform settings saved.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Settings could not be saved.');
      if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
    } finally {
      setSaving(false);
    }
  };
  return <section className="admin-content"><PageHeading title="Platform settings" description="Stored platform defaults." />
    <DeploymentVersions />
    <ErrorMonitoringCard />
    <PushNotificationsCard />
    {error && <ErrorNotice message={error} onRetry={() => window.location.reload()} />}
    <form className="settings-card" onSubmit={save} aria-busy={loading || saving}><label>Currency code<input autoComplete="off" maxLength={8} required value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} /></label><label>Default country<input autoComplete="country-name" maxLength={80} required value={country} onChange={(event) => setCountry(event.target.value)} /></label><p className="operational-note">These defaults are stored in the platform settings record. Payment routing, tax, and legal configuration are not implemented here.</p>{message && <p className="success-notice" role="status">{message}</p>}<button className="primary-action" type="submit" disabled={loading || saving || !currency.trim() || !country.trim()}>{saving ? 'Saving…' : 'Save settings'}</button></form>
  </section>;
}

/** Error monitoring (Sentry): is it on for the API and for the portals, and do test reports arrive? */
function ErrorMonitoringCard() {
  const [api, setApi] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const web = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);
  useEffect(() => {
    adminRequest<{ data: { enabled: boolean } }>('/admin/monitoring').then(({ data }) => setApi(data.enabled)).catch(() => setApi(false));
  }, []);
  const sendTest = async () => {
    setSending(true);
    setNotice(null);
    try {
      if (web) reportError(new Error('Test error sent from Tabibi Admin → Settings (safe to ignore)'), { test: true });
      if (api) await adminRequest('/admin/monitoring/test', { method: 'POST' });
      setNotice({ tone: 'ok', text: 'Test error sent. It should appear in Sentry within a minute.' });
    } catch (reason) {
      setNotice({ tone: 'error', text: reason instanceof Error ? reason.message : 'The test error could not be sent.' });
    } finally {
      setSending(false);
    }
  };
  const label = (on: boolean | null) => on === null ? 'checking…' : on ? 'On' : 'Not set up';
  return <div className="settings-card version-card">
    <div><span>Error monitoring · API server</span><strong>{label(api)}</strong></div>
    <div><span>Error monitoring · this portal</span><strong>{label(web)}</strong></div>
    {api === false && !web && <p className="operational-note">Crashes are not being reported. Create a project at sentry.io, then add SENTRY_DSN on Render and NEXT_PUBLIC_SENTRY_DSN on each Vercel portal, and redeploy.</p>}
    {(api || web) && <button className="secondary-action" type="button" disabled={sending} onClick={() => void sendTest()}>{sending ? 'Sending…' : 'Send a test error'}</button>}
    {notice && <p className={notice.tone === 'ok' ? 'success-notice' : 'error-notice'} role="status">{notice.text}</p>}
  </div>;
}

/** Phone alerts: whether Firebase (Android) and Apple (iPhone) are connected, and how many phones receive them. */
function PushNotificationsCard() {
  type Status = { android: boolean; ios: boolean; devices: Record<string, { android: number; ios: number }> };
  const [status, setStatus] = useState<Status | null | false>(null);
  useEffect(() => {
    adminRequest<{ data: Status }>('/admin/push').then(({ data }) => setStatus(data)).catch(() => setStatus(false));
  }, []);
  const label = (on: boolean | undefined) => status === null ? 'checking…' : on ? 'On' : 'Not set up';
  const phones = (app: string) => {
    if (!status) return status === null ? 'checking…' : '—';
    const count = status.devices[app] ?? { android: 0, ios: 0 };
    return `${count.android} Android · ${count.ios} iPhone`;
  };
  return <div className="settings-card version-card">
    <div><span>Push notifications · Android (Firebase)</span><strong>{label(status ? status.android : undefined)}</strong></div>
    <div><span>Push notifications · iPhone (Apple)</span><strong>{label(status ? status.ios : undefined)}</strong></div>
    <div><span>Phones receiving alerts · customer app</span><strong>{phones('customer')}</strong></div>
    <div><span>Phones receiving alerts · rider app</span><strong>{phones('rider')}</strong></div>
    {status && (!status.android || !status.ios) && <p className="operational-note">Without push, apps still update instantly while open, but alerts do not reach closed apps. Add FCM_SERVICE_ACCOUNT_JSON (Android) and APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID (iPhone) on Render; see the README.</p>}
    {status === false && <p className="operational-note">Push status could not be loaded. If the API was just updated, redeploy it on Render.</p>}
  </div>;
}

/** Which code each service is running; the two should come from the same commit after a release. */
function DeploymentVersions() {
  const [api, setApi] = useState<{ version?: string; ok: boolean } | null>(null);
  const [adminFeatures, setAdminFeatures] = useState<boolean | null>(null);
  useEffect(() => {
    const base = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/+$/, '');
    fetch(`${base}/health`, { cache: 'no-store' })
      .then(async (response) => setApi({ ok: response.ok, ...(await response.json().catch(() => ({}))) }))
      .catch(() => setApi({ ok: false }));
    adminRequest('/admin/rules').then(() => setAdminFeatures(true)).catch((reason: unknown) => setAdminFeatures(!(reason instanceof AdminApiError && reason.status === 404)));
  }, []);
  const portal = process.env.NEXT_PUBLIC_BUILD_VERSION ?? 'local';
  return <div className="settings-card version-card">
    <div><span>Admin portal</span><strong>{portal}</strong></div>
    <div><span>API server</span><strong>{api ? (api.ok ? api.version ?? 'unknown' : 'unreachable') : 'checking…'}</strong></div>
    {adminFeatures === false && <p className="error-notice" role="alert"><span>The API server is older than this admin panel: People, Business rules, Attestation bookings, Reviews and Announcements will not load. Redeploy the API on Render (Manual Deploy → Deploy latest commit), then reload.</span></p>}
    {adminFeatures && api?.ok && <p className="operational-note">API and admin portal are compatible.</p>}
  </div>;
}

function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const tone = ['approved', 'active', 'online', 'open', 'enabled', 'paid', 'delivered', 'completed'].includes(normalized)
    ? 'positive'
    : ['pending', 'pending_acceptance', 'accepted', 'printing', 'ready_for_pickup', 'rider_assigned', 'picked_up', 'out_for_delivery', 'processing'].includes(normalized)
      ? 'warning'
      : ['rejected', 'suspended', 'failed', 'cancelled', 'delivery_failed', 'disabled', 'refunded'].includes(normalized)
        ? 'negative'
        : 'neutral';
  return <span className={`status-badge status-badge--${tone}`}><i aria-hidden="true" />{formatStatus(status)}</span>;
}

function ErrorNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="error-notice" role="alert"><span>{message}</span><button type="button" onClick={onRetry}>Retry</button></div>;
}

function LoadingBlock({ label }: { label: string }) {
  return <div className="loading-block" role="status"><span className="loading-indicator" />{label}…</div>;
}

function formatStatus(value: string) {
  return value.toLowerCase().split('_').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatMoney(value: number | string, currency: string) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}
