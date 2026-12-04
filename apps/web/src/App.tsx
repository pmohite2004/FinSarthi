import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api';
type User = { id: string; email: string; role: 'USER' | 'ADMIN' };
type Tokens = { accessToken: string; refreshToken: string; user: User };
type Instrument = { _id: string; symbol: string; name: string; assetClass: string; price: number };
type Holding = {
  id?: string;
  _id?: string;
  symbol?: string;
  name?: string;
  assetClass?: string;
  quantity: number;
  investedAmount?: number;
  currentPrice?: number;
  currentValue?: number;
  userId?: { email: string } | string;
  instrumentId?: { symbol: string; name: string } | string;
};
type Dashboard = {
  totalValue: number;
  totalInvested: number;
  profitLoss: number;
  holdings: Holding[];
  byAssetClass: Record<string, number>;
};
type Goal = {
  _id: string;
  name: string;
  targetAmount: number;
  targetDate: string;
  monthlyContribution: number;
  expectedReturnPercent: number;
  currentValue: number;
  projectedValue: number;
  monthlyNeeded: number;
  monthlyGap: number;
};
type Alert = { _id: string; direction: string; targetPrice: number; isActive: boolean; instrumentId: Instrument };
type Order = { _id: string; side: string; quantity: number; amount: number; status: string; instrumentId: Instrument };
type LedgerEntry = { _id: string; type: string; quantityChange: number; amountChange: number; source: string; instrumentId: Instrument };
type NotificationItem = { _id: string; title: string; body: string; readAt?: string };
type EmailLogItem = { _id: string; kind: string; status: string; attemptedAt: string };
type ReconReport = { id: string; status: string; checkedUsers: number; checkedHoldings: number; differences: Array<Record<string, unknown>>; note: string };
type Page = 'Overview' | 'Portfolio' | 'Goals' | 'Price alerts' | 'Simulated orders' | 'Activity' | 'Admin';
type Data = {
  dashboard: Dashboard;
  instruments: Instrument[];
  goals: Goal[];
  alerts: Alert[];
  orders: Order[];
  ledger: LedgerEntry[];
  notifications: NotificationItem[];
  emailLogs: EmailLogItem[];
};
const emptyData: Data = { dashboard: { totalValue: 0, totalInvested: 0, profitLoss: 0, holdings: [], byAssetClass: {} }, instruments: [], goals: [], alerts: [], orders: [], ledger: [], notifications: [], emailLogs: [] };
const basePages: Page[] = ['Overview', 'Portfolio', 'Goals', 'Price alerts', 'Simulated orders', 'Activity'];

function storedTokens(): Tokens | null {
  try {
    const stored = localStorage.getItem('finsarthi.tokens');
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (isRecord(parsed) && typeof parsed.accessToken === 'string' && typeof parsed.refreshToken === 'string'
      && isRecord(parsed.user) && typeof parsed.user.id === 'string' && typeof parsed.user.email === 'string'
      && (parsed.user.role === 'USER' || parsed.user.role === 'ADMIN')) {
      return parsed as Tokens;
    }
    localStorage.removeItem('finsarthi.tokens');
    return null;
  } catch {
    localStorage.removeItem('finsarthi.tokens');
    return null;
  }
}

async function request<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  const text = await response.text();
  const payload: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message = isRecord(payload) && 'message' in payload ? payload.message : `Request failed (${response.status})`;
    throw new Error(Array.isArray(message) ? message.join(', ') : String(message));
  }
  return payload as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function money(value: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
}

export default function App() {
  const [tokens, setTokens] = useState<Tokens | null>(storedTokens);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [page, setPage] = useState<Page>('Overview');
  const [data, setData] = useState<Data>(emptyData);
  const [adminHoldings, setAdminHoldings] = useState<Holding[]>([]);
  const [report, setReport] = useState<ReconReport | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!tokens) return;
    setLoading(true);
    setError('');
    try {
      const [dashboard, instruments, goals, alerts, orders, ledger, notifications, emailLogs] = await Promise.all([
        request<Dashboard>('/dashboard', tokens.accessToken),
        request<Instrument[]>('/instruments', tokens.accessToken),
        request<Goal[]>('/goals', tokens.accessToken),
        request<Alert[]>('/alerts', tokens.accessToken),
        request<Order[]>('/orders', tokens.accessToken),
        request<LedgerEntry[]>('/ledger', tokens.accessToken),
        request<NotificationItem[]>('/notifications', tokens.accessToken),
        request<EmailLogItem[]>('/email-logs', tokens.accessToken),
      ]);
      setData({ dashboard, instruments, goals, alerts, orders, ledger, notifications, emailLogs });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load FinSarthi data');
    } finally {
      setLoading(false);
    }
  }, [tokens]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!tokens || tokens.user.role !== 'ADMIN' || page !== 'Admin') return;
    void request<Holding[]>('/admin/holdings', tokens.accessToken)
      .then(setAdminHoldings)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load audit holdings'));
  }, [page, tokens]);

  const activeAlerts = useMemo(() => data.alerts.filter((alert) => alert.isActive).length, [data.alerts]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${API_URL}/auth/${authMode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message = isRecord(result) && 'message' in result ? result.message : 'Authentication failed';
        throw new Error(Array.isArray(message) ? message.join(', ') : String(message));
      }
      const next = result as Tokens;
      localStorage.setItem('finsarthi.tokens', JSON.stringify(next));
      setTokens(next);
      setNotice(`Welcome, ${next.user.email}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function submitForm(
    event: FormEvent<HTMLFormElement>,
    path: string,
    convert: (form: FormData) => Record<string, string | number>,
    message: string,
  ) {
    event.preventDefault();
    if (!tokens) return;
    const target = event.currentTarget;
    const payload = convert(new FormData(target));
    try {
      await request(path, tokens.accessToken, { method: 'POST', body: JSON.stringify(payload) });
      target.reset();
      setNotice(message);
      setError('');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your changes');
    }
  }

  async function settle(order: Order) {
    if (!tokens) return;
    try {
      const result = await request<{ duplicate: boolean }>(`/orders/${order._id}/settle`, tokens.accessToken, {
        method: 'POST',
        body: JSON.stringify({ eventId: crypto.randomUUID() }),
      });
      setNotice(result.duplicate ? 'Settlement was already processed.' : 'Simulated order settled once.');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not settle the order');
    }
  }

  async function adminAction(path: string, options: RequestInit = {}) {
    if (!tokens) return;
    try {
      const result = await request<ReconReport | unknown>(path, tokens.accessToken, options);
      if (path === '/admin/reconciliation') setReport(result as ReconReport);
      if (path === '/admin/holdings') setAdminHoldings(result as Holding[]);
      setNotice('Admin action completed.');
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Admin action failed');
    }
  }

  async function markRead(item: NotificationItem) {
    if (!tokens) return;
    try {
      await request(`/notifications/${item._id}/read`, tokens.accessToken, { method: 'PATCH' });
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not mark notification read');
    }
  }

  function signOut() {
    localStorage.removeItem('finsarthi.tokens');
    setTokens(null);
    setData(emptyData);
    setNotice('');
    setError('');
  }

  if (!tokens) {
    return <main className="auth-page"><section className="auth-card">
      <div className="brand-mark">F</div><p className="eyebrow">PERSONAL WEALTH, CLEARLY</p><h1>Your money story, in one place.</h1>
      <p className="muted">A simulated portfolio workspace for seeing the whole picture and checking the numbers behind it.</p>
      <form className="form-stack" onSubmit={submitAuth}>
        <label>Email<input name="email" type="email" autoComplete="email" required defaultValue={authMode === 'login' ? 'demo@finsarthi.local' : ''} /></label>
        <label>Password<input name="password" type="password" minLength={8} required autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} defaultValue={authMode === 'login' ? 'DemoPass123!' : ''} /></label>
        {error && <div className="alert error">{error}</div>}
        <button className="button primary" disabled={loading}>{loading ? 'Please wait…' : authMode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>
      <button className="text-button" onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}>
        {authMode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}
      </button>
      <p className="demo-hint">Demo: demo@finsarthi.local / DemoPass123!<br />Create seed data with <code>npm run seed</code>.</p>
      <p className="fine-print">Simulation only · No real money or trading · Not financial advice</p>
    </section></main>;
  }

  const pages = tokens.user.role === 'ADMIN' ? [...basePages, 'Admin' as const] : basePages;
  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage('Overview'); }}>
        <span className="brand-mark">F</span><span>FinSarthi<small>WEALTH COMPANION</small></span>
      </a>
      <p className="nav-label">YOUR SPACE</p>
      <nav>{pages.map((item) => <button key={item} className={`nav-item ${page === item ? 'selected' : ''}`} onClick={() => setPage(item)}>
        <span className="nav-dot" />{item}{item === 'Price alerts' && activeAlerts > 0 && <span className="nav-count">{activeAlerts}</span>}
      </button>)}</nav>
      <div className="sidebar-bottom">
        <div className="profile-chip"><span className="avatar">{tokens.user.email[0]?.toUpperCase() ?? 'U'}</span><span>{tokens.user.email}<small>{tokens.user.role.toLowerCase()}</small></span></div>
        <button className="nav-item signout" onClick={signOut}>↗ Sign out</button>
        <div className="simulation-note"><span className="status-dot" /> SIMULATED DATA ONLY</div>
      </div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div><p className="eyebrow">YOUR FINANCIAL OVERVIEW</p><h1>{page}</h1></div>
        <div className="topbar-actions"><span>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(new Date())}</span><button className="text-button topbar-signout" onClick={signOut}>Sign out</button><button className="icon-button" aria-label="Refresh" onClick={() => void refresh()}>↻</button></div>
      </header>
      <div className="safety-banner"><span>ⓘ</span><span>Simulated prices and activity only. This is not financial advice, and no real transactions take place.</span></div>
      {error && <div className="alert error page-alert" role="alert">{error}</div>}
      {notice && <div className="alert success page-alert" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
      {loading && <div className="loading">Updating workspace…</div>}
      {page === 'Overview' && <Overview dashboard={data.dashboard} goals={data.goals} notifications={data.notifications} />}
      {page === 'Portfolio' && <Portfolio dashboard={data.dashboard} instruments={data.instruments} onSubmit={(event) => void submitForm(event, '/holdings', (form) => ({ symbol: String(form.get('symbol')), quantity: Number(form.get('quantity')) }), 'Simulated units added to the ledger.')} />}
      {page === 'Goals' && <Goals goals={data.goals} instruments={data.instruments} onSubmit={(event) => void submitForm(event, '/goals', (form) => ({
        name: String(form.get('name')), targetAmount: Number(form.get('targetAmount')), targetDate: new Date(String(form.get('targetDate'))).toISOString(),
        monthlyContribution: Number(form.get('monthlyContribution')), expectedReturnPercent: Number(form.get('expectedReturnPercent')), linkedSymbol: String(form.get('linkedSymbol') ?? ''),
      }), 'Goal saved. Check its monthly SIP gap below.')} />}
      {page === 'Price alerts' && <Alerts alerts={data.alerts} instruments={data.instruments} onSubmit={(event) => void submitForm(event, '/alerts', (form) => ({
        symbol: String(form.get('symbol')), direction: String(form.get('direction')), targetPrice: Number(form.get('targetPrice')),
      }), 'Simulated alert created.')} />}
      {page === 'Simulated orders' && <Orders orders={data.orders} instruments={data.instruments}
        onCreate={(event) => void submitForm(event, '/orders', (form) => ({ symbol: String(form.get('symbol')), side: String(form.get('side')), quantity: Number(form.get('quantity')) }), 'Simulated order placed.')}
        onSettle={settle} />}
      {page === 'Activity' && <Activity ledger={data.ledger} notifications={data.notifications} emailLogs={data.emailLogs} onMarkRead={markRead} />}
      {page === 'Admin' && tokens.user.role === 'ADMIN' && <Admin holdings={adminHoldings} report={report}
        onReconcile={() => void adminAction('/admin/reconciliation', { method: 'POST' })}
        onReload={() => void adminAction('/admin/holdings')}
        onJob={(name) => void adminAction(`/admin/jobs/${name}`, { method: 'POST' })}
        onTamper={(holding) => void adminAction(`/admin/holdings/${holding._id}/tamper`, { method: 'PUT', body: JSON.stringify({ quantity: holding.quantity + 7 }), headers: { 'Content-Type': 'application/json' } })}
        onRepair={(holding) => void adminAction(`/admin/holdings/${holding._id}/repair`, { method: 'POST' })} />}
    </main>
  </div>;
}

function Overview({ dashboard, goals, notifications }: { dashboard: Dashboard; goals: Goal[]; notifications: NotificationItem[] }) {
  const unread = notifications.filter((item) => !item.readAt).length;
  return <>
    <section className="metric-grid">
      <Metric label="TOTAL PORTFOLIO VALUE" value={money(dashboard.totalValue)} caption="Across simulated assets" icon="◈" />
      <Metric label="TOTAL INVESTED" value={money(dashboard.totalInvested)} caption="Based on ledger entries" icon="↗" />
      <Metric label="UNREALISED P&L" value={money(dashboard.profitLoss)} caption="Value less invested" icon="∿" positive={dashboard.profitLoss >= 0} />
    </section>
    <section className="content-grid">
      <div className="panel wide-panel"><div className="panel-heading"><div><p className="eyebrow">ASSET MIX</p><h2>Where your money sits</h2></div><span className="count-pill">{dashboard.holdings.length} assets</span></div>
        {Object.keys(dashboard.byAssetClass).length === 0 ? <Empty>No holdings yet. Add simulated units from Portfolio.</Empty> : <div className="asset-list">
          {Object.entries(dashboard.byAssetClass).sort((a, b) => b[1] - a[1]).map(([assetClass, value], index) => {
            const percent = dashboard.totalValue > 0 ? Math.max(4, value / dashboard.totalValue * 100) : 0;
            return <div className="asset-row" key={assetClass}><div className={`asset-icon tone-${index % 4}`}>{assetClass.slice(0, 1)}</div><div className="asset-main"><div className="asset-label"><strong>{assetClass.replace(/_/g, ' ')}</strong><span>{money(value)}</span></div><div className="progress-track"><span style={{ width: `${percent}%` }} /></div></div><span className="asset-percent">{Math.round(value / dashboard.totalValue * 100 || 0)}%</span></div>;
          })}
        </div>}
      </div>
      <div className="panel"><div className="panel-heading"><div><p className="eyebrow">YOUR PLAN</p><h2>Goals in focus</h2></div><span className="count-pill">{goals.length}</span></div>
        {goals.length === 0 ? <Empty>Create a goal to see a SIP projection.</Empty> : goals.slice(0, 3).map((goal) => <div className="mini-goal" key={goal._id}><strong>{goal.name}</strong><span>{money(goal.currentValue)} of {money(goal.targetAmount)}</span><div className="progress-track"><span style={{ width: `${Math.min(100, goal.currentValue / goal.targetAmount * 100)}%` }} /></div><small>Monthly SIP gap <b>{money(goal.monthlyGap)}</b></small></div>)}
        <div className="unread-note"><span className="status-dot" />{unread} unread notification{unread === 1 ? '' : 's'}</div>
      </div>
    </section><p className="footnote">Numbers shown are generated from simulated holdings and ledger activity.</p>
  </>;
}

function Metric({ label, value, caption, icon, positive }: { label: string; value: string; caption: string; icon: string; positive?: boolean }) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><span className="metric-icon">{icon}</span></div><strong className={positive === undefined ? '' : positive ? 'positive' : 'negative'}>{value}</strong><small>{caption}</small></article>;
}

function Portfolio({ dashboard, instruments, onSubmit }: { dashboard: Dashboard; instruments: Instrument[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <section className="panel"><div className="panel-heading"><div><p className="eyebrow">YOUR ASSETS</p><h2>Holdings & valuation</h2></div><span className="count-pill">{dashboard.holdings.length} holdings</span></div>
    {dashboard.holdings.length === 0 ? <Empty>No holdings yet. Add one below.</Empty> : <div className="table-wrap"><table><thead><tr><th>INSTRUMENT</th><th>ASSET CLASS</th><th>QUANTITY</th><th>PRICE</th><th>INVESTED</th><th>VALUE</th></tr></thead><tbody>{dashboard.holdings.map((item) => <tr key={item.id}><td><strong>{item.symbol}</strong><small className="table-sub">{item.name}</small></td><td>{item.assetClass?.replace(/_/g, ' ')}</td><td>{item.quantity.toLocaleString('en-IN', { maximumFractionDigits: 4 })}</td><td>{money(item.currentPrice ?? 0)}</td><td>{money(item.investedAmount ?? 0)}</td><td><strong>{money(item.currentValue ?? 0)}</strong></td></tr>)}</tbody></table></div>}
    <form className="inline-form" onSubmit={onSubmit}><div><p className="eyebrow">SIMULATED TRANSACTION</p><h3>Add to a holding</h3></div><label>Instrument<select name="symbol" required>{instruments.map((item) => <option value={item.symbol} key={item._id}>{item.symbol} · {item.name}</option>)}</select></label><label>Quantity<input name="quantity" type="number" min="0.000001" step="0.000001" required /></label><button className="button primary">Add simulated units</button></form>
  </section>;
}

function Goals({ goals, instruments, onSubmit }: { goals: Goal[]; instruments: Instrument[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <section className="content-grid stacked"><div className="panel"><div className="panel-heading"><div><p className="eyebrow">PLAN WITH PURPOSE</p><h2>Goals & SIP projections</h2></div></div>
    {goals.length === 0 ? <Empty>No goals yet. Add one to estimate the monthly contribution gap.</Empty> : goals.map((goal) => <article className="goal-card" key={goal._id}><div className="goal-heading"><div><h3>{goal.name}</h3><span>Target · {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(new Date(goal.targetDate))}</span></div><span className="goal-tag">SIMULATED</span></div><div className="goal-values"><div><small>CURRENT VALUE</small><strong>{money(goal.currentValue)}</strong></div><div><small>PROJECTED VALUE</small><strong>{money(goal.projectedValue)}</strong></div><div><small>MONTHLY CONTRIBUTION NEEDED</small><strong>{money(goal.monthlyNeeded)}</strong></div><div className="gap-value"><small>MONTHLY SIP GAP</small><strong>{money(goal.monthlyGap)}</strong></div></div><div className="progress-track"><span style={{ width: `${Math.min(100, goal.currentValue / goal.targetAmount * 100)}%` }} /></div><p className="footnote">Projection assumes {goal.expectedReturnPercent}% annual return. Actual outcomes can differ.</p></article>)}
  </div><div className="panel"><p className="eyebrow">ADD A GOAL</p><h2>What are you working toward?</h2><form className="form-grid" onSubmit={onSubmit}>
    <label>Goal name<input name="name" minLength={2} placeholder="e.g. Education fund" required /></label><label>Target amount (₹)<input name="targetAmount" type="number" min="1" step="1" required /></label>
    <label>Target date<input name="targetDate" type="date" min={new Date().toISOString().slice(0, 10)} required /></label><label>Monthly contribution (₹)<input name="monthlyContribution" type="number" min="0" step="100" required /></label>
    <label>Expected annual return (%)<input name="expectedReturnPercent" type="number" min="0" max="100" step="0.1" defaultValue="8" required /></label><label>Linked simulated asset<select name="linkedSymbol"><option value="">None</option>{instruments.map((item) => <option value={item.symbol} key={item._id}>{item.symbol}</option>)}</select></label><button className="button primary span-all">Save goal</button>
  </form></div></section>;
}

function Alerts({ alerts, instruments, onSubmit }: { alerts: Alert[]; instruments: Instrument[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <section className="content-grid"><div className="panel"><div className="panel-heading"><div><p className="eyebrow">PRICE WATCH</p><h2>Your alerts</h2></div><span className="count-pill">{alerts.filter((item) => item.isActive).length} active</span></div>
    {alerts.length === 0 ? <Empty>No alerts yet. Add a simulated price threshold.</Empty> : alerts.map((item) => <div className="list-row" key={item._id}><span className="asset-icon tone-1">↗</span><div className="row-main"><strong>{item.instrumentId.symbol} {item.direction.toLowerCase()} {money(item.targetPrice)}</strong><small>Current simulated price: {money(item.instrumentId.price)}</small></div><span className={`status-tag ${item.isActive ? 'active' : ''}`}>{item.isActive ? 'WATCHING' : 'TRIGGERED'}</span></div>)}
  </div><div className="panel"><p className="eyebrow">CREATE AN ALERT</p><h2>Choose a threshold</h2><form className="form-stack" onSubmit={onSubmit}>
    <label>Instrument<select name="symbol" required>{instruments.map((item) => <option key={item._id} value={item.symbol}>{item.symbol} · {money(item.price)}</option>)}</select></label><label>Notify me when<select name="direction"><option value="ABOVE">Price rises above</option><option value="BELOW">Price falls below</option></select></label><label>Target price (₹)<input name="targetPrice" type="number" min="0" step="0.01" required /></label><button className="button primary">Create simulated alert</button>
  </form></div></section>;
}

function Orders({ orders, instruments, onCreate, onSettle }: { orders: Order[]; instruments: Instrument[]; onCreate: (event: FormEvent<HTMLFormElement>) => void; onSettle: (order: Order) => void }) {
  return <section className="content-grid"><div className="panel"><div className="panel-heading"><div><p className="eyebrow">ORDER BOOK</p><h2>Simulated orders</h2></div><span className="count-pill">{orders.length} total</span></div>
    {orders.length === 0 ? <Empty>No simulated orders yet.</Empty> : orders.map((item) => <div className="list-row" key={item._id}><span className={`side-badge ${item.side.toLowerCase()}`}>{item.side}</span><div className="row-main"><strong>{item.quantity} {item.instrumentId.symbol}</strong><small>Order value {money(item.amount)} · {item.instrumentId.name}</small></div><span className={`status-tag ${item.status === 'SETTLED' ? 'active' : ''}`}>{item.status}</span>{item.status === 'PLACED' && <button className="button small-button" onClick={() => onSettle(item)}>Settle</button>}</div>)}
  </div><div className="panel"><p className="eyebrow">PAPER TRADING ONLY</p><h2>Place an order</h2><form className="form-stack" onSubmit={onCreate}>
    <label>Instrument<select name="symbol" required>{instruments.map((item) => <option key={item._id} value={item.symbol}>{item.symbol} · {money(item.price)}</option>)}</select></label><label>Side<select name="side"><option value="BUY">Buy</option><option value="SELL">Sell</option></select></label><label>Quantity<input name="quantity" type="number" min="0.000001" step="0.000001" required /></label><button className="button primary">Place simulated order</button>
  </form><p className="footnote">Settlement writes one ledger entry. Repeated event IDs are idempotent.</p></div></section>;
}

function Activity({ ledger, notifications, emailLogs, onMarkRead }: { ledger: LedgerEntry[]; notifications: NotificationItem[]; emailLogs: EmailLogItem[]; onMarkRead: (item: NotificationItem) => void }) {
  return <section className="content-grid"><div className="panel"><div className="panel-heading"><div><p className="eyebrow">SOURCE OF TRUTH</p><h2>Recent ledger entries</h2></div><span className="count-pill">{ledger.length} entries</span></div>
    {ledger.length === 0 ? <Empty>No ledger activity yet.</Empty> : ledger.map((item) => <div className="list-row" key={item._id}><span className="side-badge">{item.type}</span><div className="row-main"><strong>{item.instrumentId.symbol} · {item.quantityChange > 0 ? '+' : ''}{item.quantityChange}</strong><small>{item.source.replace(/_/g, ' ')} · cost basis {money(item.amountChange)}</small></div></div>)}
  </div><div className="panel"><div className="panel-heading"><div><p className="eyebrow">INBOX</p><h2>Notifications</h2></div></div>
    {notifications.length === 0 ? <Empty>No notifications yet.</Empty> : notifications.map((item) => <div className={`notification ${item.readAt ? '' : 'unread'}`} key={item._id}><div><strong>{item.title}</strong><p>{item.body}</p></div>{!item.readAt && <button className="text-button" onClick={() => onMarkRead(item)}>Mark read</button>}</div>)}
  </div><div className="panel"><div className="panel-heading"><div><p className="eyebrow">DELIVERY RECORD</p><h2>Email attempts</h2></div><span className="count-pill">{emailLogs.length}</span></div>
    {emailLogs.length === 0 ? <Empty>No email attempts logged yet. Simulated summary and alert jobs write here.</Empty> : emailLogs.map((item) => <div className="list-row" key={item._id}><span className="side-badge">LOG</span><div className="row-main"><strong>{item.kind.replace(/_/g, ' ')}</strong><small>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.attemptedAt))}</small></div><span className="status-tag active">{item.status}</span></div>)}
  </div></section>;
}

function Admin({ holdings, report, onReconcile, onReload, onJob, onTamper, onRepair }: {
  holdings: Holding[];
  report: ReconReport | null;
  onReconcile: () => void;
  onReload: () => void;
  onJob: (name: string) => void;
  onTamper: (holding: Holding) => void;
  onRepair: (holding: Holding) => void;
}) {
  const jobs = ['price-updates', 'valuation-snapshots', 'monthly-sip', 'price-alerts', 'pending-orders', 'reconciliation'];
  return <section className="content-grid"><div className="panel"><p className="eyebrow">SYSTEM-WIDE CHECK</p><h2>Ledger reconciliation</h2><p className="muted">Checks every user’s holdings against ledger quantity and invested value.</p><button className="button primary" onClick={onReconcile}>Run reconciliation</button>
    {report && <div className={`recon-result ${report.status === 'MATCHED' ? 'matched' : 'mismatch'}`}><strong>{report.status}</strong><p>{report.note}</p><small>Checked {report.checkedUsers} users · {report.checkedHoldings} holdings</small>{report.differences.length > 0 && <pre>{JSON.stringify(report.differences, null, 2)}</pre>}</div>}
    <div className="admin-holdings"><div className="panel-heading"><h3>Tamper test</h3><button className="text-button" onClick={onReload}>Reload holdings</button></div><p className="footnote">Admin-only demo control: change a holding without changing its ledger, run reconciliation, then repair it.</p>
      {holdings.map((holding) => { const name = typeof holding.userId === 'object' ? holding.userId.email : String(holding.userId); const symbol = typeof holding.instrumentId === 'object' ? holding.instrumentId.symbol : String(holding.instrumentId); return <div className="list-row" key={holding._id}><div className="row-main"><strong>{name} · {symbol}</strong><small>Quantity {holding.quantity}</small></div><button className="button small-button" onClick={() => onTamper(holding)}>Add 7 test units</button><button className="button small-button" onClick={() => onRepair(holding)}>Repair</button></div>; })}
    </div>
  </div><div className="panel"><p className="eyebrow">BACKGROUND WORK</p><h2>Run a simulated job</h2><p className="muted">Scheduled job outcomes are persisted. These controls are admin-only.</p><div className="job-buttons">{jobs.map((name) => <button key={name} className="button subtle" onClick={() => onJob(name)}>{name.replace(/-/g, ' ')}</button>)}</div></div></section>;
}

function Empty({ children }: { children: string }) {
  return <div className="empty-state"><span>◌</span><p>{children}</p></div>;
}
