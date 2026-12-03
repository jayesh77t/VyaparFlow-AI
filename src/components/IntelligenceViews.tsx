import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FlaskConical,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, exportRowsToCSV, exportRowsToXLSX, formatDateShort, formatINR } from '../lib/api';
import type { AuthUser, NavSection } from '../types';

function OutcomeText({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  const cls =
    s === 'completed' || s === 'approved' || s === 'executed' || s === 'success' || s === 'healthy' || s === 'enabled'
      ? 'text-[#16A34A]'
      : s === 'pending' || s === 'waiting_for_approval' || s === 'waiting_for_clarification' || s === 'running' || s === 'in_progress'
      ? 'text-[#F59E0B]'
      : s === 'failed' || s === 'rejected' || s === 'blocked' || s === 'cancelled' || s === 'high' || s === 'l3'
      ? 'text-[#DC2626]'
      : 'text-[#4338CA]';
  return <span className={`font-mono text-xs font-medium ${cls}`}>{status.replace(/_/g, ' ')}</span>;
}

// ==========================================
// 1. ANALYTICS VIEW (6 TABS + EXPORTS)
// ==========================================
type AnalyticsTab = 'sales' | 'customers' | 'inventory' | 'credit' | 'procurement' | 'ai_sie';

export function AnalyticsView() {
  const [tab, setTab] = useState<AnalyticsTab>('sales');
  const [analytics, setAnalytics] = useState<any>(null);
  const [dashboard, setDashboard] = useState<any>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [sieStatus, setSieStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch('/analytics'),
      apiFetch('/dashboard'),
      apiFetch<{ customers: any[] }>('/customers'),
      apiFetch<{ inventory: any[] }>('/inventory'),
      apiFetch('/sie/status'),
    ])
      .then(([an, dash, cust, inv, sie]) => {
        if (!active) return;
        setAnalytics(an);
        setDashboard(dash);
        setCustomers(cust.customers || []);
        setInventory(inv.inventory || []);
        setSieStatus(sie);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load analytics');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-4 max-w-[1400px] mx-auto">
        <div className="h-12 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
        <div className="h-80 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
      </div>
    );
  }

  if (error || !analytics || !dashboard) {
    return (
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#DC2626]">
        {error || 'Analytics unavailable'}
      </div>
    );
  }

  const getExportRows = (): Array<Record<string, unknown>> => {
    if (tab === 'sales') return analytics.salesByCategory || [];
    if (tab === 'customers')
      return customers.map((c) => ({
        code: c.code,
        name: c.name,
        city: c.city,
        credit_limit: c.credit_limit,
        outstanding: c.outstanding,
        overdue: c.overdue,
        utilization_pct: c.utilizationPct,
        credit_status: c.creditStatus,
      }));
    if (tab === 'inventory')
      return inventory.map((i) => ({
        sku: i.sku,
        product: i.product_name,
        warehouse: i.warehouse_name,
        on_hand: i.on_hand,
        reserved: i.reserved,
        available: i.available,
        reorder_level: i.reorder_level,
      }));
    if (tab === 'credit') return dashboard.charts?.receivablesAging || [];
    if (tab === 'procurement') return analytics.vendorPerf || [];
    return analytics.toolUsage || [];
  };

  const tabs: Array<{ id: AnalyticsTab; label: string }> = [
    { id: 'sales', label: 'Sales' },
    { id: 'customers', label: 'Customers' },
    { id: 'inventory', label: 'Inventory' },
    { id: 'credit', label: 'Credit & Aging' },
    { id: 'procurement', label: 'Procurement' },
    { id: 'ai_sie', label: 'AI & SIE' },
  ];

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Enterprise Analytics</h1>
          <p className="text-xs text-[#64748B]">Grounded SQLite telemetry across sales, credit exposure, stock, vendors, and AI runs</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => exportRowsToCSV(`vyaparflow_${tab}_analytics.csv`, getExportRows())}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#64748B]" />
            <span>Export CSV</span>
          </button>
          <button
            onClick={() => exportRowsToXLSX(`vyaparflow_${tab}_analytics.xlsx`, tab.toUpperCase(), getExportRows())}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3730A3] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export XLSX</span>
          </button>
        </div>
      </div>

      {/* Tab Strip */}
      <div className="flex flex-wrap gap-1 border-b border-[#E2E8F0]">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              tab === t.id
                ? 'border-[#4338CA] text-[#4338CA]'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'sales' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Revenue by Product Category (INR)</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.salesByCategory}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                  <Bar dataKey="revenue" fill="#4338CA" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Daily Sales Revenue Trend</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dashboard.charts?.salesTrend || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                  <Area type="monotone" dataKey="revenue" stroke="#0D9488" fill="#CCFBF1" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {tab === 'customers' && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0]">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Top Customer Exposure &amp; Utilization</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 font-semibold">City</th>
                  <th className="px-4 py-3 font-semibold text-right">Credit Limit</th>
                  <th className="px-4 py-3 font-semibold text-right">Outstanding</th>
                  <th className="px-4 py-3 font-semibold text-right">Overdue</th>
                  <th className="px-4 py-3 font-semibold text-right">Utilization</th>
                  <th className="px-4 py-3 font-semibold">Policy Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {customers
                  .slice()
                  .sort((a, b) => Number(b.utilizationPct) - Number(a.utilizationPct))
                  .slice(0, 15)
                  .map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-medium text-[#0F172A]">{c.name}</td>
                      <td className="px-4 py-3 text-[#64748B]">{c.city}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(c.credit_limit)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(c.outstanding)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#DC2626]">{formatINR(c.overdue)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{Number(c.utilizationPct).toFixed(1)}%</td>
                      <td className="px-4 py-3">
                        <OutcomeText status={c.creditStatus} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'inventory' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Stock Value &amp; Units by Warehouse</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.warehouseBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="warehouse" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="on_hand" name="On Hand Units" fill="#4338CA" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="reserved" name="Reserved Units" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Reorder Alert Watchlist</h2>
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {inventory
                .filter((i) => i.available <= i.reorder_level)
                .map((i) => (
                  <div key={i.id} className="flex items-center justify-between rounded-lg border border-[#E2E8F0] p-3 text-xs">
                    <div>
                      <p className="font-semibold text-[#0F172A]">{i.product_name}</p>
                      <p className="text-[#64748B]">{i.warehouse_name} · Reorder at {i.reorder_level}</p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <p className={i.available === 0 ? 'font-bold text-[#DC2626]' : 'font-semibold text-[#F59E0B]'}>
                        {i.available} avail
                      </p>
                      <p className="text-[11px] text-[#64748B]">{i.on_hand} on hand / {i.reserved} res</p>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'credit' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Receivables Aging Buckets (INR)</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dashboard.charts?.receivablesAging || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                  <Bar dataKey="amount" fill="#DC2626" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-4">High-Risk Accounts (&gt;80% Utilization or Overdue)</h2>
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {customers
                .filter((c) => c.utilizationPct >= 80 || Number(c.overdue) > 0)
                .map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-lg border border-[#E2E8F0] p-3 text-xs">
                    <div>
                      <p className="font-semibold text-[#0F172A]">{c.name}</p>
                      <p className="text-[#64748B]">Limit {formatINR(c.credit_limit)} · Util {Number(c.utilizationPct).toFixed(1)}%</p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <p className="font-semibold text-[#DC2626]">{formatINR(c.overdue)} overdue</p>
                      <OutcomeText status={c.creditStatus} />
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'procurement' && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">Supplier Spend &amp; Reliability</h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.vendorPerf}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="purchase_volume" name="PO Volume (INR)" fill="#0D9488" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {tab === 'ai_sie' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Tool Invocation Latency &amp; Volume</h2>
            <div className="space-y-2">
              {(analytics.toolUsage || []).map((t: any) => (
                <div key={t.tool_name} className="flex items-center justify-between rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs">
                  <span className="font-mono font-medium text-[#0F172A]">{t.tool_name}</span>
                  <span className="font-mono text-[#64748B] tabular-nums">
                    {t.calls} calls · {t.avg_ms} ms avg
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">SIE &amp; Agent Execution Summary</h2>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <p className="text-[#64748B]">SIE Mode</p>
                <p className="mt-1 font-mono font-semibold text-[#0F172A]">{sieStatus?.health?.mode || '—'}</p>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <p className="text-[#64748B]">Avg SIE Latency</p>
                <p className="mt-1 font-mono font-semibold text-[#0F172A] tabular-nums">{sieStatus?.stats?.avgLatencyMs ?? 0} ms</p>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <p className="text-[#64748B]">Total SIE Ops</p>
                <p className="mt-1 font-mono font-semibold text-[#0F172A] tabular-nums">{sieStatus?.stats?.totalOperations ?? 0}</p>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <p className="text-[#64748B]">Failed Ops</p>
                <p className="mt-1 font-mono font-semibold text-[#DC2626] tabular-nums">{sieStatus?.stats?.failedOperations ?? 0}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 2. SIE INTELLIGENCE CONSOLE
// ==========================================
export function SIEIntelligenceView({ user }: { user: AuthUser }) {
  const [data, setData] = useState<any>(null);
  const [selectedOp, setSelectedOp] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [form, setForm] = useState({
    sie_base_url: 'https://api.superlinked.com',
    sie_api_key: '',
    sie_encode_model: 'sentence-transformers/all-MiniLM-L6-v2',
    sie_rerank_model: 'cross-encoder/ms-marco-MiniLM-L-6-v2',
    sie_extract_model: 'superlinked/extract-v1',
  });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/sie/status');
      setData(res);
      if (res.health) {
        setForm((prev) => ({
          ...prev,
          sie_base_url: res.health.baseUrl || prev.sie_base_url,
          sie_encode_model: res.health.configured ? res.health.models?.encode || prev.sie_encode_model : prev.sie_encode_model,
          sie_rerank_model: res.health.configured ? res.health.models?.rerank || prev.sie_rerank_model : prev.sie_rerank_model,
        }));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to fetch SIE status');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch('/sie/config', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          sie_api_key: form.sie_api_key.trim() ? form.sie_api_key.trim() : 'KEEP_EXISTING',
        }),
      });
      setMsg(`Saved SIE configuration. Active mode: ${res.health?.mode}`);
      setForm((p) => ({ ...p, sie_api_key: '' }));
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update SIE config');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data) {
    return <div className="h-72 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />;
  }

  const health = data?.health;
  const stats = data?.stats;
  const operations = data?.operations || [];
  const canManage = user.permissions.includes('sie:manage');

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">SIE Intelligence Console</h1>
          <p className="text-xs text-[#64748B]">
            Superlinked Inference Engine health, capability matrix, model routing, and real operation audit trail
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#64748B]" />
          <span>Run Health Check</span>
        </button>
      </div>

      {/* Mode Banner (Explicit Honesty) */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#0D9488]" />
            <span className="font-display text-sm font-semibold text-[#0F172A]">
              Active Retrieval Mode: <span className="font-mono text-[#4338CA]">{health?.mode}</span>
            </span>
          </div>
          <p className="text-xs text-[#64748B]">{health?.lastError || 'Connected to remote Superlinked SIE endpoint.'}</p>
        </div>
        <div className="text-right text-xs font-mono text-[#64748B] space-y-0.5">
          <p>API Key: {health?.apiKeyMasked}</p>
          <p>Groq Cloud: {data?.groqConfigured ? 'Configured (server-side)' : 'Missing GROQ_API_KEY'}</p>
        </div>
      </div>

      {/* Metrics & Capabilities */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <p className="text-xs text-[#64748B]">Logged SIE Operations</p>
          <p className="mt-1 font-display text-xl font-bold text-[#0F172A] tabular-nums">{stats?.totalOperations ?? 0}</p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <p className="text-xs text-[#64748B]">Success / Failed</p>
          <p className="mt-1 font-display text-xl font-bold text-[#0F172A] tabular-nums">
            <span className="text-[#16A34A]">{stats?.successfulOperations ?? 0}</span> /{' '}
            <span className="text-[#DC2626]">{stats?.failedOperations ?? 0}</span>
          </p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <p className="text-xs text-[#64748B]">Measured Avg Latency</p>
          <p className="mt-1 font-display text-xl font-bold text-[#0F172A] tabular-nums">{stats?.avgLatencyMs ?? 0} ms</p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <p className="text-xs text-[#64748B]">Capabilities Ready</p>
          <p className="mt-1 font-mono text-xs font-semibold text-[#0F172A]">
            {Object.entries(health?.capabilities || {})
              .filter(([, v]) => v)
              .map(([k]) => k)
              .join(' · ')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Server-Side Config Form */}
        <form onSubmit={handleSaveConfig} className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">Endpoint &amp; Model Configuration</h2>
          <p className="text-xs text-[#64748B]">
            Credentials are stored server-side in SQLite integration settings and masked from browser reads.
          </p>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">SIE Base URL</label>
            <input
              value={form.sie_base_url}
              onChange={(e) => setForm((p) => ({ ...p, sie_base_url: e.target.value }))}
              disabled={!canManage}
              className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">SIE API Key (leave blank to keep existing)</label>
            <input
              type="password"
              value={form.sie_api_key}
              onChange={(e) => setForm((p) => ({ ...p, sie_api_key: e.target.value }))}
              placeholder={health?.apiKeyMasked || 'Enter SIE API key'}
              disabled={!canManage}
              className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Encode Model</label>
            <input
              value={form.sie_encode_model}
              onChange={(e) => setForm((p) => ({ ...p, sie_encode_model: e.target.value }))}
              disabled={!canManage}
              className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#0F172A] mb-1">Rerank Model</label>
            <input
              value={form.sie_rerank_model}
              onChange={(e) => setForm((p) => ({ ...p, sie_rerank_model: e.target.value }))}
              disabled={!canManage}
              className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-mono"
            />
          </div>
          {msg && <p className="text-xs text-[#16A34A]">{msg}</p>}
          {err && <p className="text-xs text-[#DC2626]">{err}</p>}
          <button
            type="submit"
            disabled={!canManage || saving}
            className="w-full rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white hover:bg-[#3730A3] disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving & Testing...' : canManage ? 'Save & Test SIE Endpoint' : 'Read-Only for Current Role'}
          </button>
        </form>

        {/* Operations History */}
        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Recent SIE Operations</h2>
            <span className="text-xs text-[#64748B]">Click row to inspect payload</span>
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-[#E2E8F0]">
            {operations.length === 0 ? (
              <p className="p-6 text-xs text-[#64748B]">No SIE operations recorded yet. Run an AI Agent workflow or Benchmark.</p>
            ) : (
              operations.map((op: any) => (
                <button
                  key={op.id}
                  onClick={() => setSelectedOp(op)}
                  className="w-full text-left px-5 py-3 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {op.operation_type} · {op.provider_mode}
                    </span>
                    <span className="font-mono text-[#64748B] tabular-nums">
                      {op.latency_ms} ms · <OutcomeText status={op.status} />
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#64748B] truncate">{op.input_summary}</p>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Operation Inspector Modal */}
      {selectedOp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-xl rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#0F172A]">
                SIE Operation · {selectedOp.operation_type}
              </h3>
              <button onClick={() => setSelectedOp(null)} className="text-[#64748B] hover:text-[#0F172A] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-[#64748B]">Provider Mode</p>
                <p className="font-mono font-medium">{selectedOp.provider_mode}</p>
              </div>
              <div>
                <p className="text-[#64748B]">Model</p>
                <p className="font-mono font-medium">{selectedOp.model_name}</p>
              </div>
              <div>
                <p className="text-[#64748B]">Workflow</p>
                <p className="font-mono font-medium">{selectedOp.workflow}</p>
              </div>
              <div>
                <p className="text-[#64748B]">Latency</p>
                <p className="font-mono font-medium tabular-nums">{selectedOp.latency_ms} ms</p>
              </div>
            </div>
            <div className="text-xs space-y-2">
              <p className="font-semibold text-[#0F172A]">Input Summary</p>
              <p className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3 font-mono">{selectedOp.input_summary}</p>
              <p className="font-semibold text-[#0F172A]">Output Summary</p>
              <p className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3 font-mono">{selectedOp.output_summary}</p>
              {selectedOp.error_message && (
                <>
                  <p className="font-semibold text-[#DC2626]">Error</p>
                  <p className="rounded-lg bg-red-50 border border-red-200 p-3 font-mono text-[#DC2626]">{selectedOp.error_message}</p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 3. SIE EVALUATION BENCHMARK VIEW
// ==========================================
export function SIEBenchmarkView({ user }: { user: AuthUser }) {
  const [cases, setCases] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [latestResults, setLatestResults] = useState<any[]>([]);
  const [running, setRunning] = useState(false);
  const [activeRunResult, setActiveRunResult] = useState<any>(null);
  const [error, setError] = useState('');

  const load = async () => {
    const res = await apiFetch('/benchmarks');
    setCases(res.cases || []);
    setRuns(res.runs || []);
    setLatestResults(res.latestResults || []);
  };

  useEffect(() => {
    load();
  }, []);

  const handleRunBenchmark = async () => {
    setRunning(true);
    setError('');
    try {
      const res = await apiFetch('/benchmarks/run', { method: 'POST' });
      setActiveRunResult(res);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Benchmark failed');
    } finally {
      setRunning(false);
    }
  };

  const summaries: any[] =
    activeRunResult?.summaries || (runs[0] ? JSON.parse(runs[0].summary_json || '[]') : []);

  const chartData = summaries.map((s) => ({
    mode:
      s.mode === 'exact_keyword'
        ? 'Exact Keyword'
        : s.mode === 'sie_retrieval'
        ? 'SIE Retrieval'
        : 'SIE + Rerank',
    Top1: s.top1Accuracy,
    Top3: s.top3Accuracy,
    AmbiguityDet: s.ambiguityDetectionRate,
  }));

  const canRun = user.permissions.includes('benchmarks:run');

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">SIE Retrieval &amp; Rerank Evaluation Benchmark</h1>
          <p className="text-xs text-[#64748B]">
            Synthetic ground-truth dataset ({cases.length} Hindi, Hinglish, typo &amp; ambiguous queries) comparing 3 retrieval modes
          </p>
        </div>
        <button
          onClick={handleRunBenchmark}
          disabled={!canRun || running}
          className="inline-flex items-center gap-2 rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white hover:bg-[#3730A3] disabled:opacity-50 cursor-pointer"
        >
          <Play className="h-3.5 w-3.5" />
          <span>{running ? 'Running 3-Mode Suite...' : 'Run Evaluation Benchmark'}</span>
        </button>
      </div>

      {/* Explicit Synthetic Dataset Notice */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white px-5 py-3 flex items-center justify-between text-xs">
        <div className="flex items-center gap-2 text-[#0F172A]">
          <FlaskConical className="h-4 w-4 text-[#0D9488]" />
          <span>
            Dataset: <strong>VyaparFlow Synthetic Multilingual Ground-Truth Dataset (v1)</strong> · Labelled synthetic evaluation set
          </span>
        </div>
        <span className="font-mono text-[#64748B]">{runs.length} recorded run(s)</span>
      </div>

      {error && <p className="text-xs text-[#DC2626]">{error}</p>}

      {summaries.length > 0 ? (
        <>
          {/* 3-Mode Comparison Table */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0]">
              <h2 className="font-display text-sm font-semibold text-[#0F172A]">Mode Comparison Metrics</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Retrieval Mode</th>
                    <th className="px-4 py-3 font-semibold text-right">Top-1 Acc</th>
                    <th className="px-4 py-3 font-semibold text-right">Top-3 Acc</th>
                    <th className="px-4 py-3 font-semibold text-right">Recall@3</th>
                    <th className="px-4 py-3 font-semibold text-right">Precision@3</th>
                    <th className="px-4 py-3 font-semibold text-right">MRR</th>
                    <th className="px-4 py-3 font-semibold text-right">Ambiguity Det</th>
                    <th className="px-4 py-3 font-semibold text-right">Abstention</th>
                    <th className="px-4 py-3 font-semibold text-right">Avg Latency</th>
                    <th className="px-4 py-3 font-semibold text-right">Failure Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] font-mono tabular-nums">
                  {summaries.map((s) => (
                    <tr key={s.mode} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-sans font-semibold text-[#0F172A]">{s.mode}</td>
                      <td className="px-4 py-3 text-right">{s.top1Accuracy}%</td>
                      <td className="px-4 py-3 text-right">{s.top3Accuracy}%</td>
                      <td className="px-4 py-3 text-right">{s.recallAt3}%</td>
                      <td className="px-4 py-3 text-right">{s.precisionAt3}%</td>
                      <td className="px-4 py-3 text-right">{s.mrr}</td>
                      <td className="px-4 py-3 text-right">{s.ambiguityDetectionRate}%</td>
                      <td className="px-4 py-3 text-right">{s.abstentionRate}%</td>
                      <td className="px-4 py-3 text-right">{s.avgLatencyMs} ms</td>
                      <td className="px-4 py-3 text-right">{s.failureRate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Accuracy &amp; Ambiguity Detection Comparison (%)</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="mode" tick={{ fontSize: 12, fill: '#0F172A' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="Top1" name="Top-1 Accuracy %" fill="#4338CA" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Top3" name="Top-3 Accuracy %" fill="#0D9488" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="AmbiguityDet" name="Ambiguity Detection %" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-10 text-center space-y-3">
          <FlaskConical className="h-8 w-8 text-[#4338CA] mx-auto" />
          <p className="font-display text-sm font-semibold text-[#0F172A]">No benchmark runs executed yet</p>
          <p className="text-xs text-[#64748B] max-w-md mx-auto">
            Click <strong>Run Evaluation Benchmark</strong> to evaluate all {cases.length} multilingual queries across Exact Keyword, SIE Retrieval, and SIE Retrieval + Rerank.
          </p>
        </div>
      )}

      {/* Ground-Truth Cases & Per-Case Drilldown */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">
            {latestResults.length > 0 ? 'Latest Run Per-Case Results' : 'Synthetic Benchmark Queries'}
          </h2>
          <span className="text-xs text-[#64748B]">Real-time evaluation records</span>
        </div>
        <div className="max-h-96 overflow-y-auto overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-4 py-3 font-semibold">Query</th>
                <th className="px-4 py-3 font-semibold">Category</th>
                {latestResults.length > 0 ? (
                  <>
                    <th className="px-4 py-3 font-semibold">Mode</th>
                    <th className="px-4 py-3 font-semibold">Top-1</th>
                    <th className="px-4 py-3 font-semibold">Top-3</th>
                    <th className="px-4 py-3 font-semibold text-right">MRR</th>
                    <th className="px-4 py-3 font-semibold text-right">Latency</th>
                  </>
                ) : (
                  <>
                    <th className="px-4 py-3 font-semibold">Entity Type</th>
                    <th className="px-4 py-3 font-semibold">Ambiguous?</th>
                    <th className="px-4 py-3 font-semibold">Notes</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {latestResults.length > 0
                ? latestResults.map((r: any) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium text-[#0F172A]">{r.query}</td>
                      <td className="px-4 py-2.5 text-[#64748B]">{r.category}</td>
                      <td className="px-4 py-2.5 font-mono">{r.mode}</td>
                      <td className="px-4 py-2.5">
                        <span className={r.top1_hit ? 'text-[#16A34A] font-semibold' : 'text-[#DC2626]'}>
                          {r.top1_hit ? 'Hit' : 'Miss'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={r.top3_hit ? 'text-[#16A34A] font-semibold' : 'text-[#DC2626]'}>
                          {r.top3_hit ? 'Hit' : 'Miss'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.reciprocal_rank}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.latency_ms} ms</td>
                    </tr>
                  ))
                : cases.map((c: any) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium text-[#0F172A]">{c.query}</td>
                      <td className="px-4 py-2.5 text-[#64748B]">{c.category}</td>
                      <td className="px-4 py-2.5 font-mono">{c.expected_entity_type}</td>
                      <td className="px-4 py-2.5">{c.is_ambiguous ? 'Yes' : 'No'}</td>
                      <td className="px-4 py-2.5 text-[#64748B]">{c.notes}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 4. GUARDRAILS & BUSINESS RULES VIEW
// ==========================================
export function GuardrailsRulesView({ user }: { user: AuthUser }) {
  const [subTab, setSubTab] = useState<'rules' | 'security'>('rules');
  const [rules, setRules] = useState<any[]>([]);
  const [guardrails, setGuardrails] = useState<any>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    name: '',
    description: '',
    category: 'credit',
    field: 'utilization_pct',
    operator: 'gt',
    value: '90',
    action_type: 'require_approval',
    priority: '20',
  });
  const [err, setErr] = useState('');

  const load = async () => {
    const [rRes, gRes] = await Promise.all([apiFetch<{ rules: any[] }>('/rules'), apiFetch('/guardrails')]);
    setRules(rRes.rules || []);
    setGuardrails(gRes);
  };

  useEffect(() => {
    load();
  }, []);

  const toggleRule = async (rule: any) => {
    setErr('');
    try {
      await apiFetch(`/rules/${rule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !rule.enabled }),
      });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to update rule');
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/rules', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          value: Number.isNaN(Number(form.value)) ? form.value : Number(form.value),
          priority: Number(form.priority),
        }),
      });
      setShowCreate(false);
      setForm({
        name: '',
        description: '',
        category: 'credit',
        field: 'utilization_pct',
        operator: 'gt',
        value: '90',
        action_type: 'require_approval',
        priority: '20',
      });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to create rule');
    }
  };

  const canWriteRules = user.permissions.includes('rules:write');

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Guardrails &amp; Business Rules</h1>
          <p className="text-xs text-[#64748B]">
            Deterministic policy engine, L0–L3 tool risk registry, execution budgets, and prompt-injection security log
          </p>
        </div>
        {subTab === 'rules' && canWriteRules && (
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3730A3] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Policy Rule</span>
          </button>
        )}
      </div>

      <div className="flex gap-2 border-b border-[#E2E8F0]">
        <button
          onClick={() => setSubTab('rules')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 cursor-pointer ${
            subTab === 'rules' ? 'border-[#4338CA] text-[#4338CA]' : 'border-transparent text-[#64748B]'
          }`}
        >
          Business Rules ({rules.length})
        </button>
        <button
          onClick={() => setSubTab('security')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 cursor-pointer ${
            subTab === 'security' ? 'border-[#4338CA] text-[#4338CA]' : 'border-transparent text-[#64748B]'
          }`}
        >
          Security Console &amp; Tool Registry
        </button>
      </div>

      {err && <p className="text-xs text-[#DC2626]">{err}</p>}

      {subTab === 'rules' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {rules.map((r) => (
            <div key={r.id} className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-display text-sm font-semibold text-[#0F172A]">{r.name}</p>
                  <p className="text-xs text-[#64748B] mt-0.5">{r.description}</p>
                </div>
                <button
                  onClick={() => toggleRule(r)}
                  disabled={!canWriteRules}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                    r.enabled ? 'bg-emerald-50 text-[#16A34A] border border-emerald-200' : 'bg-slate-100 text-[#64748B] border border-[#E2E8F0]'
                  }`}
                >
                  {r.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[#64748B]">
                <span>Category: {r.category}</span>
                <span>·</span>
                <span>Action: {r.action_type}</span>
                <span>·</span>
                <span>v{r.version}</span>
                <span>·</span>
                <span>Priority {r.priority}</span>
              </div>
              <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-2.5 font-mono text-[11px] text-[#0F172A]">
                {r.condition_json}
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'security' && guardrails && (
        <div className="space-y-6">
          {/* Blocked Security Events */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
                <h2 className="font-display text-sm font-semibold text-[#0F172A]">
                  Blocked Prompt Injections &amp; Security Events
                </h2>
              </div>
              <span className="font-mono text-xs text-[#64748B]">{guardrails.securityEvents?.length || 0} logged</span>
            </div>
            <div className="divide-y divide-[#E2E8F0]">
              {(guardrails.securityEvents || []).length === 0 ? (
                <p className="p-5 text-xs text-[#64748B]">No security incidents recorded yet. Try Scenario G or H in the AI Agent.</p>
              ) : (
                guardrails.securityEvents.map((ev: any) => (
                  <div key={ev.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#DC2626]">
                        {ev.event_type} · {ev.severity} ({ev.blocked ? 'BLOCKED' : 'LOGGED'})
                      </span>
                      <span className="font-mono text-[#64748B]">{formatDateShort(ev.created_at)}</span>
                    </div>
                    <p className="text-[#0F172A]">{ev.summary}</p>
                    <p className="font-mono text-[11px] text-[#64748B] truncate">
                      Source: {ev.source} · Actor: {ev.actor}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Tool Registry Table */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[#0F172A]">Typed Tool Registry (L0–L3 Autonomy)</h2>
              <span className="text-xs font-mono text-[#64748B]">
                Budget: {guardrails.settings?.max_steps_per_run} steps / {guardrails.settings?.max_tool_calls_per_run} tool calls
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Tool Name</th>
                    <th className="px-4 py-3 font-semibold">Category</th>
                    <th className="px-4 py-3 font-semibold">Risk</th>
                    <th className="px-4 py-3 font-semibold">Permission</th>
                    <th className="px-4 py-3 font-semibold">Approval Gate</th>
                    <th className="px-4 py-3 font-semibold text-right">Timeout</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {(guardrails.tools || []).map((t: any) => (
                    <tr key={t.name} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{t.name}</td>
                      <td className="px-4 py-2.5 text-[#64748B]">{t.category}</td>
                      <td className="px-4 py-2.5">
                        <OutcomeText status={t.riskLevel} />
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#64748B]">{t.requiredPermission}</td>
                      <td className="px-4 py-2.5">{t.requiresApproval ? 'Required' : 'No'}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{t.timeoutMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form onSubmit={handleCreateRule} className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#0F172A]">Create Business Policy Rule</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-[#64748B] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Rule Name</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Escalate High Credit Exposure"
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Description</label>
              <input
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                  className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
                >
                  <option value="credit">credit</option>
                  <option value="discount">discount</option>
                  <option value="order">order</option>
                  <option value="inventory">inventory</option>
                  <option value="procurement">procurement</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Action</label>
                <select
                  value={form.action_type}
                  onChange={(e) => setForm((p) => ({ ...p, action_type: e.target.value }))}
                  className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
                >
                  <option value="require_approval">require_approval</option>
                  <option value="block">block</option>
                  <option value="escalate">escalate</option>
                  <option value="warn">warn</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                value={form.field}
                onChange={(e) => setForm((p) => ({ ...p, field: e.target.value }))}
                placeholder="field"
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-xs font-mono"
              />
              <select
                value={form.operator}
                onChange={(e) => setForm((p) => ({ ...p, operator: e.target.value }))}
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-xs font-mono"
              >
                <option value="gt">&gt;</option>
                <option value="gte">&gt;=</option>
                <option value="lt">&lt;</option>
                <option value="eq">==</option>
              </select>
              <input
                value={form.value}
                onChange={(e) => setForm((p) => ({ ...p, value: e.target.value }))}
                placeholder="value"
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <button type="submit" className="w-full rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white cursor-pointer">
              Save Rule
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 5. APPROVALS & TASKS VIEW
// ==========================================
export function ApprovalsTasksView({ user }: { user: AuthUser }) {
  const [approvals, setApprovals] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [comments, setComments] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [showNewTask, setShowNewTask] = useState(false);
  const [taskForm, setTaskForm] = useState({ title: '', description: '', priority: 'high', task_type: 'Operations' });
  const [commentText, setCommentText] = useState<Record<string, string>>({});

  const load = async () => {
    const [aRes, tRes] = await Promise.all([apiFetch<{ approvals: any[] }>('/approvals'), apiFetch<{ tasks: any[]; comments: any[] }>('/tasks')]);
    setApprovals(aRes.approvals || []);
    setTasks(tRes.tasks || []);
    setComments(tRes.comments || []);
  };

  useEffect(() => {
    load();
  }, []);

  const handleDecision = async (id: string, decision: 'approved' | 'rejected') => {
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/approvals/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, notes: `${decision} by ${user.name} (${user.role})` }),
      });
      setMsg(`Approval ${id} ${decision} and payload hash verified.`);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Approval action failed');
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/tasks', { method: 'POST', body: JSON.stringify(taskForm) });
      setShowNewTask(false);
      setTaskForm({ title: '', description: '', priority: 'high', task_type: 'Operations' });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to create task');
    }
  };

  const handleTaskStatus = async (id: string, status: string) => {
    await apiFetch(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    await load();
  };

  const handleAddComment = async (taskId: string) => {
    const txt = (commentText[taskId] || '').trim();
    if (!txt) return;
    await apiFetch(`/tasks/${taskId}/comments`, { method: 'POST', body: JSON.stringify({ comment: txt }) });
    setCommentText((p) => ({ ...p, [taskId]: '' }));
    await load();
  };

  const canDecide = user.permissions.includes('approvals:decide');
  const canWriteTasks = user.permissions.includes('tasks:write');

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Approvals &amp; Operational Tasks</h1>
          <p className="text-xs text-[#64748B]">
            Payload-bound SHA-256 human-in-the-loop approval gates and operational follow-up queue
          </p>
        </div>
        {canWriteTasks && (
          <button
            onClick={() => setShowNewTask(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3730A3] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create Task</span>
          </button>
        )}
      </div>

      {err && <p className="text-xs text-[#DC2626]">{err}</p>}
      {msg && <p className="text-xs text-[#16A34A]">{msg}</p>}

      {/* Approvals Queue */}
      <div className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-[#0F172A]">Approval Queue ({approvals.length})</h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {approvals.map((ap) => (
            <div key={ap.id} className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-display text-sm font-bold text-[#0F172A]">{ap.title}</p>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {ap.action_type} · Requested by {ap.requested_by} · Risk: {ap.risk_level}
                  </p>
                </div>
                <OutcomeText status={ap.status} />
              </div>

              <p className="text-xs text-[#0F172A]">{ap.reason}</p>

              <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3 text-[11px] font-mono text-[#64748B] space-y-1">
                <p className="truncate">Payload Hash: {ap.payload_hash}</p>
                <pre className="whitespace-pre-wrap text-[#0F172A] max-h-28 overflow-y-auto">{ap.payload_json}</pre>
              </div>

              {ap.status === 'pending' && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => handleDecision(ap.id, 'approved')}
                    disabled={!canDecide}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#16A34A] px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{canDecide ? 'Approve & Execute' : 'Role Cannot Approve'}</span>
                  </button>
                  <button
                    onClick={() => handleDecision(ap.id, 'rejected')}
                    disabled={!canDecide}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Reject</span>
                  </button>
                </div>
              )}

              {ap.decision_notes && (
                <p className="text-xs text-[#64748B]">
                  Decision by {ap.decided_by}: {ap.decision_notes}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Tasks Queue */}
      <div className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-[#0F172A]">Operational Tasks ({tasks.length})</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {tasks.map((t) => {
            const taskComments = comments.filter((c) => c.task_id === t.id);
            return (
              <div key={t.id} className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-display text-sm font-semibold text-[#0F172A]">{t.title}</p>
                    <p className="text-xs text-[#64748B]">
                      {t.task_type} · Assignee: {t.assignee} · Due {t.due_date}
                    </p>
                  </div>
                  <OutcomeText status={t.status} />
                </div>
                <p className="text-xs text-[#0F172A]">{t.description}</p>

                {canWriteTasks && (
                  <div className="flex flex-wrap gap-2">
                    {['open', 'in_progress', 'completed'].map((st) => (
                      <button
                        key={st}
                        onClick={() => handleTaskStatus(t.id, st)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                          t.status === st
                            ? 'border-[#4338CA] bg-indigo-50 text-[#4338CA]'
                            : 'border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        {st.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                )}

                {taskComments.length > 0 && (
                  <div className="space-y-1 border-t border-[#E2E8F0] pt-2">
                    {taskComments.map((c) => (
                      <p key={c.id} className="text-xs text-[#64748B]">
                        <strong className="text-[#0F172A]">{c.author}:</strong> {c.comment}
                      </p>
                    ))}
                  </div>
                )}

                {canWriteTasks && (
                  <div className="flex gap-2">
                    <input
                      value={commentText[t.id] || ''}
                      onChange={(e) => setCommentText((p) => ({ ...p, [t.id]: e.target.value }))}
                      placeholder="Add task note..."
                      className="flex-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      onClick={() => handleAddComment(t.id)}
                      className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 cursor-pointer"
                    >
                      Post
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {showNewTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form onSubmit={handleCreateTask} className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#0F172A]">New Operational Task</h3>
              <button type="button" onClick={() => setShowNewTask(false)} className="text-[#64748B] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              required
              value={taskForm.title}
              onChange={(e) => setTaskForm((p) => ({ ...p, title: e.target.value }))}
              placeholder="Task title"
              className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
            />
            <textarea
              value={taskForm.description}
              onChange={(e) => setTaskForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Details and operational context..."
              rows={3}
              className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={taskForm.priority}
                onChange={(e) => setTaskForm((p) => ({ ...p, priority: e.target.value }))}
                className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
              >
                <option value="high">High priority</option>
                <option value="medium">Medium priority</option>
                <option value="low">Low priority</option>
              </select>
              <input
                value={taskForm.task_type}
                onChange={(e) => setTaskForm((p) => ({ ...p, task_type: e.target.value }))}
                className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs"
              />
            </div>
            <button type="submit" className="w-full rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white cursor-pointer">
              Create Task
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 6. AGENT ACTIVITY & AUDIT LOGS VIEW
// ==========================================
export function AgentActivityView() {
  const [tab, setTab] = useState<'runs' | 'audit'>('runs');
  const [runs, setRuns] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [selectedRunDetail, setSelectedRunDetail] = useState<any>(null);

  useEffect(() => {
    Promise.all([apiFetch<{ runs: any[] }>('/activity'), apiFetch<{ logs: any[] }>('/audit')]).then(([a, l]) => {
      setRuns(a.runs || []);
      setLogs(l.logs || []);
    });
  }, []);

  const inspectRun = async (runId: string) => {
    const detail = await apiFetch(`/agent/runs/${runId}`);
    setSelectedRunDetail(detail);
  };

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div>
        <h1 className="font-display text-lg font-bold text-[#0F172A]">Agent Activity &amp; Immutable Audit Logs</h1>
        <p className="text-xs text-[#64748B]">Full execution traces, redacted tool I/O, SIE calls, and workspace audit trail</p>
      </div>

      <div className="flex gap-2 border-b border-[#E2E8F0]">
        <button
          onClick={() => setTab('runs')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 cursor-pointer ${
            tab === 'runs' ? 'border-[#4338CA] text-[#4338CA]' : 'border-transparent text-[#64748B]'
          }`}
        >
          Agent Runs ({runs.length})
        </button>
        <button
          onClick={() => setTab('audit')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 cursor-pointer ${
            tab === 'audit' ? 'border-[#4338CA] text-[#4338CA]' : 'border-transparent text-[#64748B]'
          }`}
        >
          Audit Logs ({logs.length})
        </button>
      </div>

      {tab === 'runs' && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Run ID</th>
                  <th className="px-4 py-3 font-semibold">Workflow</th>
                  <th className="px-4 py-3 font-semibold">Initiator</th>
                  <th className="px-4 py-3 font-semibold">Current Step</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Duration</th>
                  <th className="px-4 py-3 font-semibold">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {runs.map((r) => (
                  <tr key={r.id} onClick={() => inspectRun(r.id)} className="hover:bg-slate-50 cursor-pointer">
                    <td className="px-4 py-3 font-mono font-medium text-[#4338CA]">{r.id}</td>
                    <td className="px-4 py-3 font-medium text-[#0F172A]">{r.workflow_type}</td>
                    <td className="px-4 py-3 text-[#64748B]">{r.initiated_by}</td>
                    <td className="px-4 py-3 text-[#0F172A]">{r.current_step}</td>
                    <td className="px-4 py-3">
                      <OutcomeText status={r.status} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{r.duration_ms ?? 0} ms</td>
                    <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Actor</th>
                  <th className="px-4 py-3 font-semibold">Event</th>
                  <th className="px-4 py-3 font-semibold">Entity</th>
                  <th className="px-4 py-3 font-semibold">Summary</th>
                  <th className="px-4 py-3 font-semibold">Outcome</th>
                  <th className="px-4 py-3 font-semibold">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-[#0F172A]">
                      {l.actor} <span className="text-[#64748B]">({l.actor_role})</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#0F172A]">{l.action}</td>
                    <td className="px-4 py-2.5 font-mono text-[#64748B]">
                      {l.entity_type}:{l.entity_id}
                    </td>
                    <td className="px-4 py-2.5 text-[#0F172A] max-w-md truncate">{l.payload_summary}</td>
                    <td className="px-4 py-2.5">
                      <OutcomeText status={l.outcome} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#64748B]">{formatDateShort(l.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Run Detail Modal */}
      {selectedRunDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#0F172A]">
                Run Trace · {selectedRunDetail.run?.id}
              </h3>
              <button onClick={() => setSelectedRunDetail(null)} className="text-[#64748B] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Execution Steps</p>
              {(selectedRunDetail.steps || []).map((s: any) => (
                <div key={s.id} className="rounded-lg border border-[#E2E8F0] p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0F172A]">
                      {s.step_order}. {s.step_name}
                    </span>
                    <OutcomeText status={s.status} />
                  </div>
                  <p className="mt-1 text-[#64748B]">{s.output_summary}</p>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F172A]">Tool Executions (Redacted)</p>
              {(selectedRunDetail.toolExecutions || []).map((t: any) => (
                <div key={t.id} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs font-mono">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0F172A]">{t.tool_name}</span>
                    <span className="text-[#64748B]">{t.duration_ms} ms</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#64748B] truncate">Input: {t.input_redacted_json}</p>
                  <p className="text-[11px] text-[#64748B] truncate">Output: {t.output_redacted_json}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 7. SETTINGS & WORKSPACE MANAGEMENT VIEW
// ==========================================
export function SettingsView({
  user,
  onResetDemo,
  onNavigate,
}: {
  user: AuthUser;
  onResetDemo: () => Promise<void>;
  onNavigate: (view: NavSection) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [groqModelsList, setGroqModelsList] = useState<Array<{ id: string; owned_by?: string; context_window?: number }>>([]);
  const [groqModelsErr, setGroqModelsErr] = useState('');
  const [loadingGroqModels, setLoadingGroqModels] = useState(false);
  const [selectedGroqModel, setSelectedGroqModel] = useState('');
  const [customGroqModel, setCustomGroqModel] = useState('');
  const [savingGroqModel, setSavingGroqModel] = useState(false);
  const [groqModelMsg, setGroqModelMsg] = useState('');

  const loadGroqModels = async (refresh = false) => {
    setLoadingGroqModels(true);
    setGroqModelsErr('');
    try {
      const res = await apiFetch(`/groq/models${refresh ? '?refresh=1' : ''}`);
      setGroqModelsList(res.models || []);
      setGroqModelsErr(res.error || '');
      const override = res.workspaceOverride || '';
      const listIds = new Set((res.models || []).map((m: any) => m.id));
      if (!override || listIds.has(override)) {
        setSelectedGroqModel(override);
        setCustomGroqModel('');
      } else {
        setSelectedGroqModel('__custom__');
        setCustomGroqModel(override);
      }
    } catch (e) {
      setGroqModelsErr(e instanceof Error ? e.message : 'Unable to fetch Groq models');
    } finally {
      setLoadingGroqModels(false);
    }
  };

  useEffect(() => {
    apiFetch('/settings')
      .then((res) => {
        setData(res);
        setForm(res.workspaceSettings || {});
        setSelectedGroqModel(res.groqWorkspaceOverride || '');
      })
      .catch((e) => setErr(e instanceof Error ? e.message : 'Unable to load settings'));
    loadGroqModels(false);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch('/settings', { method: 'PATCH', body: JSON.stringify(form) });
      setForm(res.workspaceSettings);
      setMsg('Workspace autonomy & policy thresholds updated.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGroqModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGroqModel(true);
    setGroqModelMsg('');
    setGroqModelsErr('');
    try {
      const targetModel = selectedGroqModel === '__custom__' ? customGroqModel.trim() : selectedGroqModel;
      const res = await apiFetch('/groq/model', {
        method: 'PATCH',
        body: JSON.stringify({ model: targetModel }),
      });
      setData((prev: any) => (prev ? { ...prev, groqModels: res.groqModels, groqWorkspaceOverride: res.workspaceOverride } : prev));
      setGroqModelMsg(
        res.workspaceOverride
          ? `Active Groq text model set to ${res.activeModel}.`
          : `Reset to environment/default model (${res.activeModel}).`
      );
    } catch (e) {
      setGroqModelsErr(e instanceof Error ? e.message : 'Failed to update Groq model');
    } finally {
      setSavingGroqModel(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      await onResetDemo();
      setMsg('Shree Ganesh Distributors demo workspace restored to clean baseline.');
    } finally {
      setResetting(false);
    }
  };

  if (!data) {
    return <div className="h-64 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />;
  }

  const canWrite = user.permissions.includes('settings:write');
  const canManageWs = user.permissions.includes('workspace:manage');

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div>
        <h1 className="font-display text-lg font-bold text-[#0F172A]">Workspace Settings &amp; RBAC Directory</h1>
        <p className="text-xs text-[#64748B]">
          Configure Shree Ganesh Distributors thresholds, autonomy levels (L0–L3), Groq model routing, and inspect team permissions
        </p>
      </div>

      {/* Demo Banner */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-display text-sm font-semibold text-[#0F172A]">
            Demo Workspace: {data.workspace?.name} ({data.workspace?.gstin})
          </p>
          <p className="text-xs text-[#64748B]">
            Server-side Groq Cloud:{' '}
            {data.groqConfigured ? (
              <>
                Configured (<span className="font-mono text-[#0F172A]">{data.groqModels?.text || 'openai/gpt-oss-120b'}</span>)
              </>
            ) : (
              'Not set in environment (add GROQ_API_KEY in Secrets or .env)'
            )}{' '}
            · Base Currency: INR
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('sie_intelligence')}
            className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 cursor-pointer"
          >
            SIE Integration Settings
          </button>
          {canManageWs && (
            <button
              onClick={handleReset}
              disabled={resetting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3730A3] disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
              <span>{resetting ? 'Resetting...' : 'Reset Demo Data'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Groq Model Configuration */}
      <form onSubmit={handleSaveGroqModel} className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Groq Text Model Routing</h2>
            <p className="text-xs text-[#64748B]">
              Select a model enabled on your Groq account or leave on default (<span className="font-mono">openai/gpt-oss-120b</span> with automatic accessible-model fallback).
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadGroqModels(true)}
            disabled={loadingGroqModels || !data.groqConfigured}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingGroqModels ? 'animate-spin' : ''}`} />
            <span>{loadingGroqModels ? 'Fetching Models...' : 'Refresh Account Models'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
          <div className="md:col-span-5">
            <label className="block font-medium text-[#0F172A] mb-1">Workspace Model Override</label>
            <select
              value={selectedGroqModel}
              onChange={(e) => setSelectedGroqModel(e.target.value)}
              disabled={!canWrite}
              className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 font-mono text-xs"
            >
              <option value="">Use .env / Default (openai/gpt-oss-120b)</option>
              {groqModelsList.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                  {m.owned_by ? ` · ${m.owned_by}` : ''}
                </option>
              ))}
              <option value="__custom__">Custom Model ID...</option>
            </select>
          </div>

          {selectedGroqModel === '__custom__' && (
            <div className="md:col-span-4">
              <label className="block font-medium text-[#0F172A] mb-1">Custom Groq Model ID</label>
              <input
                type="text"
                value={customGroqModel}
                onChange={(e) => setCustomGroqModel(e.target.value)}
                disabled={!canWrite}
                placeholder="e.g. openai/gpt-oss-120b"
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 font-mono text-xs"
              />
            </div>
          )}

          <div className={selectedGroqModel === '__custom__' ? 'md:col-span-3' : 'md:col-span-4'}>
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
              <p className="text-[11px] text-[#64748B]">Resolved Active Model</p>
              <p className="font-mono text-xs font-semibold text-[#0F172A] truncate">{data.groqModels?.text || 'openai/gpt-oss-120b'}</p>
            </div>
          </div>

          <div className="md:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={!canWrite || savingGroqModel || (selectedGroqModel === '__custom__' && !customGroqModel.trim())}
              className="w-full md:w-auto rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white hover:bg-[#3730A3] disabled:opacity-50 cursor-pointer"
            >
              {savingGroqModel ? 'Applying...' : canWrite ? 'Save Model Selection' : 'Read-Only Role'}
            </button>
          </div>
        </div>

        {groqModelMsg && <p className="text-xs text-[#16A34A]">{groqModelMsg}</p>}
        {groqModelsErr && <p className="text-xs text-[#DC2626]">{groqModelsErr}</p>}
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Autonomy & Policies */}
        <form onSubmit={handleSave} className="lg:col-span-6 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">Autonomy Levels &amp; Execution Budgets</h2>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Order Creation Autonomy</label>
              <select
                value={form.autonomy_order_create || 'L2'}
                onChange={(e) => setForm((p: any) => ({ ...p, autonomy_order_create: e.target.value }))}
                disabled={!canWrite}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2"
              >
                <option value="L1">L1 · Draft Only</option>
                <option value="L2">L2 · Require Human Approval</option>
                <option value="L3">L3 · Auto-Confirm Within Limits</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">PO Creation Autonomy</label>
              <select
                value={form.autonomy_po_create || 'L2'}
                onChange={(e) => setForm((p: any) => ({ ...p, autonomy_po_create: e.target.value }))}
                disabled={!canWrite}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2"
              >
                <option value="L1">L1 · Draft Only</option>
                <option value="L2">L2 · Require Human Approval</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">High-Value Order Threshold (INR)</label>
              <input
                type="number"
                value={form.high_value_order_threshold || '100000'}
                onChange={(e) => setForm((p: any) => ({ ...p, high_value_order_threshold: e.target.value }))}
                disabled={!canWrite}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Max Auto Discount (%)</label>
              <input
                type="number"
                value={form.max_auto_discount_pct || 5}
                onChange={(e) => setForm((p: any) => ({ ...p, max_auto_discount_pct: Number(e.target.value) }))}
                disabled={!canWrite}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Max Steps per Agent Run</label>
              <input
                type="number"
                value={form.max_steps_per_run || 8}
                onChange={(e) => setForm((p: any) => ({ ...p, max_steps_per_run: Number(e.target.value) }))}
                disabled={!canWrite}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Max Tool Calls per Run</label>
              <input
                type="number"
                value={form.max_tool_calls_per_run || 12}
                onChange={(e) => setForm((p: any) => ({ ...p, max_tool_calls_per_run: Number(e.target.value) }))}
                disabled={!canWrite}
                className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 font-mono"
              />
            </div>
          </div>

          {msg && <p className="text-xs text-[#16A34A]">{msg}</p>}
          {err && <p className="text-xs text-[#DC2626]">{err}</p>}

          <button
            type="submit"
            disabled={!canWrite || saving}
            className="rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white hover:bg-[#3730A3] disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : canWrite ? 'Save Policy Settings' : 'Read-Only for Current Role'}
          </button>
        </form>

        {/* RBAC Members Table */}
        <div className="lg:col-span-6 rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0]">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Workspace Team &amp; RBAC Roles (Demo Password: demo1234)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Member</th>
                  <th className="px-4 py-3 font-semibold">Email</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {(data.members || []).map((m: any) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-[#0F172A]">{m.name}</td>
                    <td className="px-4 py-2.5 font-mono text-[#64748B]">{m.email}</td>
                    <td className="px-4 py-2.5 font-semibold text-[#4338CA]">{m.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
