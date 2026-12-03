import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  FileUp,
  Plus,
  Search,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatDateShort, formatINR } from '../lib/api';
import type { AuthUser, NavSection } from '../types';

interface DashboardViewProps {
  user: AuthUser;
  onNavigate: (view: NavSection) => void;
  onLaunchAgentPrompt: (prompt: string) => void;
}

const CHART_COLORS = ['#4338CA', '#0D9488', '#F59E0B', '#16A34A', '#64748B', '#DC2626'];

export function DashboardView({ user, onNavigate, onLaunchAgentPrompt }: DashboardViewProps) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quickQuery, setQuickQuery] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch('/dashboard')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.workspaceId]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
          <div className="h-72 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center">
        <p className="text-sm font-medium text-[#DC2626]">{error || 'Unable to load dashboard'}</p>
      </div>
    );
  }

  const { kpis, charts, insights, recentRuns } = data;
  const invHealthData = [
    { name: 'Healthy', value: charts.inventoryHealth?.healthy || 0, color: '#16A34A' },
    { name: 'Low Stock', value: charts.inventoryHealth?.low_stock || 0, color: '#F59E0B' },
    { name: 'Out of Stock', value: charts.inventoryHealth?.out_of_stock || 0, color: '#DC2626' },
  ];

  const handleQuickAsk = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickQuery.trim()) return;
    onLaunchAgentPrompt(quickQuery.trim());
  };

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      {/* Top Greeting & Quick Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-white p-5">
        <div>
          <p className="text-xs text-[#64748B]">
            {user.workspaceName} <span aria-hidden="true">·</span> {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
          <h1 className="font-display text-xl font-bold text-[#0F172A] mt-0.5">
            Namaste, {user.name.split(' ')[0]}
          </h1>
        </div>

        <form onSubmit={handleQuickAsk} className="flex flex-1 max-w-xl items-center gap-2">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder='Ask VyaparFlow AI (e.g., "Rahul bhai, 20 cement ke bag bhejo")...'
              className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 py-2 text-sm text-[#0F172A] focus:border-[#4338CA] focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-4 py-2 text-sm font-medium text-white hover:bg-[#3730A3] cursor-pointer whitespace-nowrap"
          >
            <Bot className="h-4 w-4" />
            <span>Run Agent</span>
          </button>
        </form>
      </div>

      {/* Quick Actions */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { label: 'Create Order', icon: ShoppingCart, view: 'orders' as NavSection },
          { label: 'Ask VyaparFlow AI', icon: Bot, view: 'agent' as NavSection },
          { label: 'Add Customer', icon: Plus, view: 'customers' as NavSection },
          { label: 'Add Product', icon: Plus, view: 'products' as NavSection },
          { label: 'Record Payment', icon: Plus, view: 'payments' as NavSection },
          { label: 'Create Purchase Order', icon: Plus, view: 'purchase_orders' as NavSection },
          { label: 'Upload Document', icon: FileUp, view: 'documents' as NavSection },
        ].map((qa) => {
          const Icon = qa.icon;
          return (
            <button
              key={qa.label}
              onClick={() => onNavigate(qa.view)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:border-[#4338CA] hover:text-[#4338CA] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Icon className="h-3.5 w-3.5 text-[#64748B]" />
              <span>{qa.label}</span>
            </button>
          );
        })}
      </div>

      {/* 8 Database-Driven KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Total Sales', value: formatINR(kpis.totalSales), sub: 'All active orders', tone: 'text-[#0F172A]', view: 'orders' as NavSection },
          { label: 'Orders This Month', value: String(kpis.ordersThisMonth), sub: 'Current billing month', tone: 'text-[#4338CA]', view: 'orders' as NavSection },
          { label: 'Pending Orders', value: String(kpis.pendingOrders), sub: 'Draft, approval & processing', tone: 'text-[#F59E0B]', view: 'orders' as NavSection },
          { label: 'Outstanding Receivables', value: formatINR(kpis.outstandingReceivables), sub: 'Unpaid & partial invoices', tone: 'text-[#0F172A]', view: 'invoices' as NavSection },
          { label: 'Overdue Invoices', value: `${kpis.overdueInvoicesCount} (${formatINR(kpis.overdueInvoicesAmount)})`, sub: 'Requires collection follow-up', tone: 'text-[#DC2626]', view: 'collections' as NavSection },
          { label: 'Inventory Value', value: formatINR(kpis.inventoryValue), sub: 'Cost valuation across 2 hubs', tone: 'text-[#0D9488]', view: 'inventory' as NavSection },
          { label: 'Low Stock Items', value: String(kpis.lowStockItems), sub: 'Below reorder threshold', tone: 'text-[#F59E0B]', view: 'inventory' as NavSection },
          { label: 'Pending Approvals', value: String(kpis.pendingApprovals), sub: 'Awaiting human sign-off', tone: 'text-[#4338CA]', view: 'approvals' as NavSection },
        ].map((kpi) => (
          <button
            key={kpi.label}
            onClick={() => onNavigate(kpi.view)}
            className="text-left rounded-xl border border-[#E2E8F0] bg-white p-4 hover:border-[#4338CA]/50 transition-colors cursor-pointer"
          >
            <p className="text-xs font-medium text-[#64748B]">{kpi.label}</p>
            <p className={`mt-1.5 font-mono text-lg font-semibold tabular-nums truncate ${kpi.tone}`}>
              {kpi.value}
            </p>
            <p className="mt-1 text-[11px] text-[#64748B] truncate">{kpi.sub}</p>
          </button>
        ))}
      </div>

      {/* Business Insights & Agent Activity Widget */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">Business Insights</h2>
            <span className="text-xs text-[#64748B]">Calculated from live SQLite records</span>
          </div>
          <div className="divide-y divide-[#E2E8F0]">
            {insights.map((ins: any) => (
              <div key={ins.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className={`h-4 w-4 mt-0.5 shrink-0 ${
                      ins.severity === 'critical' ? 'text-[#DC2626]' : 'text-[#F59E0B]'
                    }`}
                  />
                  <div>
                    <p className="text-sm font-medium text-[#0F172A]">{ins.title}</p>
                    <p className="text-xs text-[#64748B] mt-0.5">{ins.detail}</p>
                  </div>
                </div>
                <button
                  onClick={() => onNavigate(ins.targetView)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4338CA] hover:underline shrink-0 cursor-pointer"
                >
                  <span>{ins.actionLabel}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">Recent Agent Activity</h2>
            <button onClick={() => onNavigate('activity')} className="text-xs font-medium text-[#4338CA] hover:underline cursor-pointer">
              View All
            </button>
          </div>
          <div className="divide-y divide-[#E2E8F0]">
            {recentRuns.map((run: any) => (
              <div key={run.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#0F172A] truncate">{run.request_text}</p>
                  <p className="text-[11px] text-[#64748B] mt-0.5 font-mono">
                    {run.workflow_type} · {run.tools_count} tools · {run.duration_ms}ms · {formatDateShort(run.created_at)}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-medium shrink-0 ${
                    run.status === 'completed'
                      ? 'text-[#16A34A]'
                      : run.status === 'waiting_for_approval'
                      ? 'text-[#F59E0B]'
                      : run.status === 'failed'
                      ? 'text-[#DC2626]'
                      : 'text-[#4338CA]'
                  }`}
                >
                  {run.status === 'completed' ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <Clock className="h-3 w-3" />
                  )}
                  <span>{run.status.replace(/_/g, ' ')}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 6 Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Sales Trend */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-display text-sm font-semibold text-[#0F172A]">Monthly Sales Trend (INR)</h3>
            <TrendingUp className="h-4 w-4 text-[#4338CA]" />
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.salesTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: any) => formatINR(Number(val))} />
                <Area type="monotone" dataKey="revenue" stroke="#4338CA" fill="#4338CA" fillOpacity={0.12} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 2. Top Products */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
          <h3 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Top Products by Revenue</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.topProducts} layout="vertical" margin={{ left: 10, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                <YAxis type="category" dataKey="sku" tick={{ fontSize: 11, fill: '#0F172A' }} width={86} />
                <Tooltip formatter={(val: any) => formatINR(Number(val))} />
                <Bar dataKey="revenue" fill="#0D9488" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 3. Customer Sales Ranking */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
          <h3 className="font-display text-sm font-semibold text-[#0F172A] mb-4">Top Customers by Order Volume</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.topCustomers}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#64748B' }} interval={0} angle={-12} textAnchor="end" height={45} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: any) => formatINR(Number(val))} />
                <Bar dataKey="revenue" fill="#4338CA" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 4. Order Status & Inventory Health Split */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h3 className="font-display text-sm font-semibold text-[#0F172A] mb-2">Order Status</h3>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={charts.orderStatusDist} dataKey="count" nameKey="status" innerRadius={36} outerRadius={62} paddingAngle={2}>
                    {charts.orderStatusDist.map((_: any, i: number) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-1 text-xs">
              {charts.orderStatusDist.slice(0, 4).map((s: any, i: number) => (
                <div key={s.status} className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[#64748B]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: CHART_COLORS[i % CHART_COLORS.length] }} />
                    {s.status}
                  </span>
                  <span className="font-mono tabular-nums text-[#0F172A]">{s.count}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h3 className="font-display text-sm font-semibold text-[#0F172A] mb-2">Inventory Health</h3>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={invHealthData} dataKey="value" nameKey="name" innerRadius={36} outerRadius={62} paddingAngle={2}>
                    {invHealthData.map((entry, i) => (
                      <Cell key={i} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-1 text-xs">
              {invHealthData.map((item) => (
                <div key={item.name} className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[#64748B]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                    {item.name}
                  </span>
                  <span className="font-mono tabular-nums text-[#0F172A]">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
