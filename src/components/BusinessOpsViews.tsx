import { useEffect, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { apiFetch, formatDateShort, formatINR } from '../lib/api';
import type { AuthUser, NavSection } from '../types';

function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  const cls =
    s === 'delivered' || s === 'paid' || s === 'active' || s === 'healthy' || s === 'confirmed' || s === 'within_limit'
      ? 'text-[#16A34A]'
      : s === 'pending_approval' || s === 'low_stock' || s === 'approaching_limit' || s === 'medium' || s === 'processing'
      ? 'text-[#F59E0B]'
      : s === 'cancelled' || s === 'overdue' || s === 'exceeded_limit' || s === 'overdue_risk' || s === 'high' || s === 'out_of_stock'
      ? 'text-[#DC2626]'
      : 'text-[#4338CA]';
  return <span className={`font-mono text-xs font-medium ${cls}`}>{status.replace(/_/g, ' ')}</span>;
}

const ORDER_TRANSITIONS: Record<string, string[]> = {
  draft: ['confirmed', 'cancelled'],
  pending_approval: [],
  confirmed: ['processing', 'shipped', 'delivered', 'cancelled'],
  processing: ['shipped', 'delivered', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

const STATUS_ACTION_LABELS: Record<string, string> = {
  confirmed: 'Confirm Order',
  processing: 'Start Processing',
  shipped: 'Mark Shipped',
  delivered: 'Mark Delivered',
  cancelled: 'Cancel Order',
};

const ORDER_STAGE_STEPS = ['draft', 'confirmed', 'processing', 'shipped', 'delivered'];

function getStatusTextClass(status: string): string {
  const s = (status || '').toLowerCase();
  return s === 'delivered' || s === 'paid' || s === 'active' || s === 'healthy' || s === 'confirmed' || s === 'within_limit'
    ? 'text-[#16A34A]'
    : s === 'pending_approval' || s === 'low_stock' || s === 'approaching_limit' || s === 'medium' || s === 'processing'
    ? 'text-[#F59E0B]'
    : s === 'cancelled' || s === 'overdue' || s === 'exceeded_limit' || s === 'overdue_risk' || s === 'high' || s === 'out_of_stock'
    ? 'text-[#DC2626]'
    : 'text-[#4338CA]';
}

// --- ORDERS VIEW ---
export function OrdersView({ user, onNavigate }: { user?: AuthUser; onNavigate?: (view: NavSection) => void }) {
  const [orders, setOrders] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [err, setErr] = useState('');
  const [statusErr, setStatusErr] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  const canWrite = user ? user.permissions.includes('orders:write') : true;

  const [form, setForm] = useState({
    customerId: '',
    warehouseId: 'wh_pune',
    deliveryDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    discountPct: '0',
    notes: '',
    productId: '',
    quantity: '10',
  });

  const load = async () => {
    const [oRes, cRes, pRes, wRes] = await Promise.all([
      apiFetch<{ orders: any[] }>('/orders'),
      apiFetch<{ customers: any[] }>('/customers'),
      apiFetch<{ products: any[] }>('/products'),
      apiFetch<{ warehouses: any[] }>('/warehouses'),
    ]);
    setOrders(oRes.orders);
    setCustomers(cRes.customers);
    setProducts(pRes.products);
    setWarehouses(wRes.warehouses);
    if (!form.customerId && cRes.customers[0]) setForm((f) => ({ ...f, customerId: cRes.customers[0].id }));
    if (!form.productId && pRes.products[0]) setForm((f) => ({ ...f, productId: pRes.products[0].id }));
  };

  useEffect(() => {
    load();
  }, []);

  const openDetail = async (id: string) => {
    setStatusErr('');
    setStatusMsg('');
    const d = await apiFetch(`/orders/${id}`);
    setSelectedOrder(d);
  };

  const handleStatusChange = async (orderId: string, nextStatus: string) => {
    setUpdatingOrderId(orderId);
    setStatusErr('');
    setStatusMsg('');
    try {
      const res = await apiFetch<{ order: any; auditEvents: any[] }>(`/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setOrders((prev) => prev.map((o) => (o.id === orderId ? res.order : o)));
      if (selectedOrder?.order?.id === orderId) {
        setSelectedOrder((prev: any) => (prev ? { ...prev, order: { ...prev.order, ...res.order }, auditEvents: res.auditEvents } : prev));
      }
      setStatusMsg(`Order ${res.order.order_number} updated to "${nextStatus.replace(/_/g, ' ')}".`);
    } catch (error) {
      setStatusErr(error instanceof Error ? error.message : 'Unable to update order status');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/orders', {
        method: 'POST',
        body: JSON.stringify({
          customerId: form.customerId,
          warehouseId: form.warehouseId,
          deliveryDate: form.deliveryDate,
          discountPct: Number(form.discountPct),
          notes: form.notes,
          items: [{ productId: form.productId, quantity: Number(form.quantity) }],
        }),
      });
      setShowCreate(false);
      await load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Order creation failed');
    }
  };

  const handleCreateInvoice = async (orderId: string) => {
    await apiFetch(`/invoices/from-order/${orderId}`, { method: 'POST' });
    await openDetail(orderId);
  };

  const filtered = orders.filter((o) => {
    const matchQ =
      o.order_number.toLowerCase().includes(search.toLowerCase()) ||
      o.customer_name.toLowerCase().includes(search.toLowerCase());
    const matchS = statusFilter === 'all' || o.status === statusFilter;
    return matchQ && matchS;
  });

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Orders</h1>
          <p className="text-xs text-[#64748B]">Manual and AI-assisted order lifecycle · {orders.length} total records</p>
        </div>
        {canWrite && (
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#3730A3] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create Order</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order # or customer..."
            className="w-full rounded-lg border border-[#E2E8F0] bg-white pl-9 pr-3 py-1.5 text-sm focus:border-[#4338CA] focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100">
          {['all', 'draft', 'pending_approval', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === st ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {st === 'all' ? 'All' : st.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>

      {statusErr && !selectedOrder && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-[#DC2626] flex items-center justify-between">
          <span>{statusErr}</span>
          <button onClick={() => setStatusErr('')} className="text-[#DC2626] cursor-pointer"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {statusMsg && !selectedOrder && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-[#16A34A] flex items-center justify-between">
          <span>{statusMsg}</span>
          <button onClick={() => setStatusMsg('')} className="text-[#16A34A] cursor-pointer"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">Order ID</th>
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Order Date</th>
              <th className="px-4 py-3 font-medium">Warehouse</th>
              <th className="px-4 py-3 font-medium text-right">Items</th>
              <th className="px-4 py-3 font-medium text-right">Total</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Created By</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {filtered.map((o) => {
              const nextOptions = ORDER_TRANSITIONS[o.status] || [];
              return (
                <tr key={o.id} onClick={() => openDetail(o.id)} className="hover:bg-slate-50 cursor-pointer">
                  <td className="px-4 py-3 font-mono font-medium text-[#4338CA]">{o.order_number}</td>
                  <td className="px-4 py-3 font-medium text-[#0F172A]">{o.customer_name}</td>
                  <td className="px-4 py-3 font-mono text-[#64748B] tabular-nums">{formatDateShort(o.order_date)}</td>
                  <td className="px-4 py-3 text-[#64748B]">{o.warehouse_name}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{o.item_count}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{formatINR(o.total_amount)}</td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    {canWrite && nextOptions.length > 0 ? (
                      <select
                        aria-label={`Status for ${o.order_number}`}
                        value={o.status}
                        disabled={updatingOrderId === o.id}
                        onChange={(e) => handleStatusChange(o.id, e.target.value)}
                        className={`rounded-md border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs font-medium focus:border-[#4338CA] focus:outline-none cursor-pointer disabled:opacity-50 ${getStatusTextClass(o.status)}`}
                      >
                        <option value={o.status}>{o.status.replace(/_/g, ' ')}</option>
                        {nextOptions.map((ns) => (
                          <option key={ns} value={ns} className="text-[#0F172A]">
                            → {ns.replace(/_/g, ' ')}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <StatusBadge status={o.status} />
                    )}
                  </td>
                  <td className="px-4 py-3 text-[#64748B]">{o.created_by}</td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-xs text-[#64748B]">
                  No orders match the selected search or status filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Create Order Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-white p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold">Create Manual Order</h3>
              <button onClick={() => setShowCreate(false)} className="p-1 text-[#64748B] cursor-pointer"><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Customer</label>
                <select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.city})</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Warehouse</label>
                  <select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Delivery Date</label>
                  <input type="date" value={form.deliveryDate} onChange={(e) => setForm({ ...form, deliveryDate: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block font-medium mb-1">Product</label>
                  <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({formatINR(p.unit_price)})</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Quantity</label>
                  <input type="number" min="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Discount %</label>
                  <input type="number" min="0" max="25" step="0.5" value={form.discountPct} onChange={(e) => setForm({ ...form, discountPct: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Notes</label>
                  <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
                </div>
              </div>
              {err && <p className="text-[#DC2626] font-medium">{err}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 cursor-pointer">Cancel</button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 font-medium text-white cursor-pointer">Save Order</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Order Detail Drawer */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto p-6 border-l border-[#E2E8F0] space-y-5">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <p className="font-mono text-xs text-[#4338CA]">{selectedOrder.order.order_number}</p>
                <h3 className="font-display text-lg font-bold">{selectedOrder.order.customer_name}</h3>
              </div>
              <button onClick={() => setSelectedOrder(null)} className="p-1 text-[#64748B] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <span className="text-[#64748B] block">Status</span>
                <StatusBadge status={selectedOrder.order.status} />
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <span className="text-[#64748B] block">Warehouse</span>
                <span className="font-medium text-[#0F172A]">{selectedOrder.order.warehouse_name}</span>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <span className="text-[#64748B] block">Total</span>
                <span className="font-mono font-semibold text-[#0F172A]">{formatINR(selectedOrder.order.total_amount)}</span>
              </div>
            </div>

            <div>
              <h4 className="font-display text-xs font-semibold text-[#0F172A] mb-2">Line Items</h4>
              <div className="rounded-lg border border-[#E2E8F0] divide-y divide-[#E2E8F0] text-xs">
                {selectedOrder.items.map((it: any) => (
                  <div key={it.id} className="p-3 flex items-center justify-between">
                    <div>
                      <p className="font-medium text-[#0F172A]">{it.product_name}</p>
                      <p className="font-mono text-[#64748B]">{it.sku} · {it.quantity} {it.unit} × {formatINR(it.unit_price)}</p>
                    </div>
                    <span className="font-mono font-semibold">{formatINR(it.line_total)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-display text-xs font-semibold text-[#0F172A]">Fulfillment Lifecycle</h4>
                <span className="text-[11px] font-mono text-[#64748B]">
                  {selectedOrder.order.status === 'cancelled'
                    ? 'Cancelled'
                    : selectedOrder.order.status === 'pending_approval'
                    ? 'Awaiting Approval'
                    : `Stage ${Math.max(1, ORDER_STAGE_STEPS.indexOf(selectedOrder.order.status) + 1)} of ${ORDER_STAGE_STEPS.length}`}
                </span>
              </div>

              {selectedOrder.order.status !== 'cancelled' && (
                <div className="grid grid-cols-5 gap-1.5 text-[11px]">
                  {ORDER_STAGE_STEPS.map((st, idx) => {
                    const currentIdx = ORDER_STAGE_STEPS.indexOf(selectedOrder.order.status);
                    const isCompleted = currentIdx >= idx;
                    const isCurrent = selectedOrder.order.status === st;
                    return (
                      <div key={st} className="space-y-1">
                        <div className={`h-1.5 rounded-full ${isCompleted ? 'bg-[#4338CA]' : 'bg-slate-200'}`} />
                        <span className={`block truncate font-mono ${isCurrent ? 'font-semibold text-[#4338CA]' : isCompleted ? 'text-[#0F172A]' : 'text-[#64748B]'}`}>
                          {st}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedOrder.order.status === 'pending_approval' && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <span>Awaiting manager approval before stock reservation and dispatch.</span>
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOrder(null);
                        onNavigate('approvals');
                      }}
                      className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Open Approvals
                    </button>
                  )}
                </div>
              )}

              {canWrite && (ORDER_TRANSITIONS[selectedOrder.order.status] || []).length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(ORDER_TRANSITIONS[selectedOrder.order.status] || []).map((nextSt) => {
                    const isCancel = nextSt === 'cancelled';
                    const isPrimary =
                      nextSt === 'delivered' ||
                      nextSt === 'confirmed' ||
                      (nextSt === 'shipped' && !(ORDER_TRANSITIONS[selectedOrder.order.status] || []).includes('processing'));
                    return (
                      <button
                        key={nextSt}
                        type="button"
                        disabled={updatingOrderId === selectedOrder.order.id}
                        onClick={() => handleStatusChange(selectedOrder.order.id, nextSt)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${
                          isCancel
                            ? 'border border-red-200 bg-white text-[#DC2626] hover:bg-red-50'
                            : isPrimary
                            ? 'bg-[#4338CA] text-white hover:bg-[#3730A3]'
                            : 'border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-slate-50'
                        }`}
                      >
                        {updatingOrderId === selectedOrder.order.id ? 'Updating...' : STATUS_ACTION_LABELS[nextSt] || nextSt}
                      </button>
                    );
                  })}
                </div>
              )}

              {statusErr && <p className="text-xs font-medium text-[#DC2626]">{statusErr}</p>}
              {statusMsg && (
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#16A34A]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{statusMsg}</span>
                </p>
              )}
            </div>

            {selectedOrder.credit && (
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1">
                <p className="font-semibold text-[#0F172A]">Credit Snapshot: <StatusBadge status={selectedOrder.credit.status} /></p>
                <p className="text-[#64748B]">{selectedOrder.credit.explanation}</p>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                onClick={() => handleCreateInvoice(selectedOrder.order.id)}
                className="rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white hover:bg-[#3730A3] cursor-pointer whitespace-nowrap shrink-0"
              >
                Generate / View Invoice
              </button>
            </div>

            {(selectedOrder.auditEvents || []).length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
                <h4 className="font-display text-xs font-semibold text-[#0F172A]">Audit History</h4>
                <div className="rounded-lg border border-[#E2E8F0] divide-y divide-[#E2E8F0] text-xs">
                  {selectedOrder.auditEvents.map((ev: any) => (
                    <div key={ev.id} className="p-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-[#0F172A] truncate">{ev.payload_summary || ev.action}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {ev.actor} · <span className="font-mono">{ev.action}</span>
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] whitespace-nowrap shrink-0">
                        {formatDateShort(ev.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// --- CUSTOMERS VIEW ---
export function CustomersView() {
  const [customers, setCustomers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [noteText, setNoteText] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', city: '', category: 'Retail Hardware', credit_limit: '150000', aliases: '' });

  const load = async () => {
    const res = await apiFetch<{ customers: any[] }>('/customers');
    setCustomers(res.customers);
  };
  useEffect(() => {
    load();
  }, []);

  const openDetail = async (id: string) => {
    const d = await apiFetch(`/customers/${id}`);
    setSelected(d);
  };

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/customers', {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        aliases: form.aliases.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    });
    setShowAdd(false);
    setForm({ name: '', phone: '', city: '', category: 'Retail Hardware', credit_limit: '150000', aliases: '' });
    load();
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim() || !selected) return;
    await apiFetch(`/customers/${selected.customer.id}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content: noteText }),
    });
    setNoteText('');
    openDetail(selected.customer.id);
  };

  const filtered = customers.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.city.toLowerCase().includes(search.toLowerCase()) ||
      c.code.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Customers</h1>
          <p className="text-xs text-[#64748B]">Credit limits, live exposure, overdue risk &amp; multilingual aliases</p>
        </div>
        <button onClick={() => setShowAdd(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3.5 py-2 text-xs font-medium text-white cursor-pointer">
          <Plus className="h-3.5 w-3.5" />
          <span>Add Customer</span>
        </button>
      </div>

      <div className="relative max-w-sm">
        <Search className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search customer, code, or city..."
          className="w-full rounded-lg border border-[#E2E8F0] bg-white pl-9 pr-3 py-1.5 text-sm focus:border-[#4338CA] focus:outline-none"
        />
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">Code</th>
              <th className="px-4 py-3 font-medium">Customer Name</th>
              <th className="px-4 py-3 font-medium">City</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium text-right">Credit Limit</th>
              <th className="px-4 py-3 font-medium text-right">Outstanding</th>
              <th className="px-4 py-3 font-medium text-right">Overdue</th>
              <th className="px-4 py-3 font-medium">Credit Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {filtered.map((c) => (
              <tr key={c.id} onClick={() => openDetail(c.id)} className="hover:bg-slate-50 cursor-pointer">
                <td className="px-4 py-3 font-mono text-[#64748B]">{c.code}</td>
                <td className="px-4 py-3 font-medium text-[#0F172A]">{c.name}</td>
                <td className="px-4 py-3 text-[#64748B]">{c.city}</td>
                <td className="px-4 py-3 text-[#64748B]">{c.category}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(c.credit_limit)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(c.outstanding)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-[#DC2626]">{Number(c.overdue) > 0 ? formatINR(c.overdue) : '—'}</td>
                <td className="px-4 py-3"><StatusBadge status={c.creditStatus} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6">
            <h3 className="font-display text-base font-bold mb-4">Add Customer</h3>
            <form onSubmit={handleAddCustomer} className="space-y-3 text-xs">
              <input required placeholder="Business Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              <div className="grid grid-cols-2 gap-3">
                <input required placeholder="Phone (+91 ...)" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
                <input required placeholder="City" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              </div>
              <input placeholder="Credit Limit (INR)" type="number" value={form.credit_limit} onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              <input placeholder="Aliases (comma separated, e.g. Ramesh bhai)" value={form.aliases} onChange={(e) => setForm({ ...form, aliases: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 cursor-pointer">Cancel</button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 font-medium text-white cursor-pointer">Save Customer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto p-6 border-l border-[#E2E8F0] space-y-5">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <p className="font-mono text-xs text-[#64748B]">{selected.customer.code} · {selected.customer.city}</p>
                <h3 className="font-display text-lg font-bold">{selected.customer.name}</h3>
              </div>
              <button onClick={() => setSelected(null)} className="p-1 text-[#64748B] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <span className="text-[#64748B] block">Credit Limit</span>
                <span className="font-mono font-semibold">{formatINR(selected.credit.creditLimit)}</span>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <span className="text-[#64748B] block">Exposure</span>
                <span className="font-mono font-semibold">{formatINR(selected.credit.existingExposure)}</span>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <span className="text-[#64748B] block">Overdue</span>
                <span className="font-mono font-semibold text-[#DC2626]">{formatINR(selected.credit.overdueAmount)}</span>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] p-3">
                <span className="text-[#64748B] block">Avg Order</span>
                <span className="font-mono font-semibold">{formatINR(selected.intelligence.averageOrderValue)}</span>
              </div>
            </div>

            <div className="text-xs space-y-1">
              <p className="font-semibold text-[#0F172A]">Aliases &amp; Contact</p>
              <p className="text-[#64748B]">Aliases: {(selected.customer.aliases || []).join(', ') || 'None'} · Phone: {selected.customer.phone} · GSTIN: {selected.customer.gstin || '—'}</p>
            </div>

            <div>
              <h4 className="font-display text-xs font-semibold mb-2">Customer Notes (Retrieved by Agent)</h4>
              <div className="space-y-2 mb-3">
                {selected.notes.map((n: any) => (
                  <div key={n.id} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                    <p className="text-[#0F172A]">{n.content}</p>
                    <p className="text-[#64748B] mt-1 font-mono">{n.author} · {formatDateShort(n.created_at)}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddNote} className="flex gap-2">
                <input value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Add customer note or preference..." className="flex-1 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs" />
                <button type="submit" className="rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-medium text-white cursor-pointer">Add Note</button>
              </form>
            </div>

            <div>
              <h4 className="font-display text-xs font-semibold mb-2">Recent Orders ({selected.orders.length})</h4>
              <div className="rounded-lg border border-[#E2E8F0] divide-y divide-[#E2E8F0] text-xs">
                {selected.orders.slice(0, 5).map((o: any) => (
                  <div key={o.id} className="p-2.5 flex justify-between">
                    <span className="font-mono">{o.order_number} · {formatDateShort(o.order_date)}</span>
                    <span className="font-mono font-semibold">{formatINR(o.total_amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// --- PRODUCTS VIEW ---
export function ProductsView() {
  const [products, setProducts] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [newAlias, setNewAlias] = useState('');
  const [aliasLang, setAliasLang] = useState('hinglish');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ sku: '', name: '', category: 'Cement & Building', unit: 'bag', unit_price: '', cost_price: '', tax_rate: '18', initial_stock: '50' });

  const load = async () => {
    const res = await apiFetch<{ products: any[] }>('/products');
    setProducts(res.products);
  };
  useEffect(() => {
    load();
  }, []);

  const openDetail = async (id: string) => {
    setSelected(await apiFetch(`/products/${id}`));
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlias.trim() || !selected) return;
    await apiFetch(`/products/${selected.product.id}/aliases`, {
      method: 'POST',
      body: JSON.stringify({ alias: newAlias.trim(), language: aliasLang }),
    });
    setNewAlias('');
    openDetail(selected.product.id);
    load();
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/products', { method: 'POST', body: JSON.stringify(form) });
    setShowAdd(false);
    load();
  };

  const filtered = products.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.sku.toLowerCase().includes(search.toLowerCase()) ||
      p.aliases_text.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Products &amp; Catalogue</h1>
          <p className="text-xs text-[#64748B]">Authoritative SKU pricing, GST rates, and English/Hindi/Hinglish/Marathi aliases</p>
        </div>
        <button onClick={() => setShowAdd(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3.5 py-2 text-xs font-medium text-white cursor-pointer">
          <Plus className="h-3.5 w-3.5" />
          <span>Add Product</span>
        </button>
      </div>

      <div className="relative max-w-sm">
        <Search className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search SKU, product name, or alias..." className="w-full rounded-lg border border-[#E2E8F0] bg-white pl-9 pr-3 py-1.5 text-sm" />
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">SKU</th>
              <th className="px-4 py-3 font-medium">Product Name</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Unit</th>
              <th className="px-4 py-3 font-medium text-right">Sell Price</th>
              <th className="px-4 py-3 font-medium text-right">Tax %</th>
              <th className="px-4 py-3 font-medium text-right">Available</th>
              <th className="px-4 py-3 font-medium">Aliases</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {filtered.map((p) => (
              <tr key={p.id} onClick={() => openDetail(p.id)} className="hover:bg-slate-50 cursor-pointer">
                <td className="px-4 py-3 font-mono text-[#4338CA]">{p.sku}</td>
                <td className="px-4 py-3 font-medium text-[#0F172A]">{p.name}</td>
                <td className="px-4 py-3 text-[#64748B]">{p.category}</td>
                <td className="px-4 py-3 text-[#64748B]">{p.unit}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(p.unit_price)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{p.tax_rate}%</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{p.total_available}</td>
                <td className="px-4 py-3 text-[#64748B] max-w-[200px] truncate">{p.aliases_text || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6">
            <h3 className="font-display text-base font-bold mb-4">Add Catalogue Product</h3>
            <form onSubmit={handleAddProduct} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <input required placeholder="SKU (e.g. CEM-NEW-50)" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
                <input required placeholder="Unit (bag, bucket)" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
              </div>
              <input required placeholder="Product Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              <div className="grid grid-cols-3 gap-3">
                <input required placeholder="Price (INR)" type="number" value={form.unit_price} onChange={(e) => setForm({ ...form, unit_price: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
                <input required placeholder="Cost (INR)" type="number" value={form.cost_price} onChange={(e) => setForm({ ...form, cost_price: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
                <input placeholder="Initial Stock" type="number" value={form.initial_stock} onChange={(e) => setForm({ ...form, initial_stock: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 cursor-pointer">Cancel</button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 font-medium text-white cursor-pointer">Save Product</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="w-full max-w-lg bg-white h-full overflow-y-auto p-6 border-l border-[#E2E8F0] space-y-5">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <p className="font-mono text-xs text-[#4338CA]">{selected.product.sku}</p>
                <h3 className="font-display text-lg font-bold">{selected.product.name}</h3>
              </div>
              <button onClick={() => setSelected(null)} className="p-1 text-[#64748B] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <p className="text-xs text-[#64748B]">{selected.product.description}</p>
            <div>
              <h4 className="font-display text-xs font-semibold mb-2">Multilingual Aliases (Used by SIE Retrieval)</h4>
              <div className="flex flex-wrap gap-2 mb-3">
                {selected.aliases.map((a: any) => (
                  <span key={a.id} className="text-xs font-mono text-[#0F172A] border border-[#E2E8F0] rounded px-2 py-1 bg-[#F8FAFC]">
                    {a.alias} · {a.language}
                  </span>
                ))}
              </div>
              <form onSubmit={handleAddAlias} className="flex gap-2">
                <input value={newAlias} onChange={(e) => setNewAlias(e.target.value)} placeholder="Add alias (e.g. सीमेंट, cement ka bag)..." className="flex-1 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs" />
                <select value={aliasLang} onChange={(e) => setAliasLang(e.target.value)} className="rounded-lg border border-[#E2E8F0] px-2 py-1.5 text-xs">
                  <option value="hinglish">hinglish</option>
                  <option value="hi">hi</option>
                  <option value="mr">mr</option>
                  <option value="en">en</option>
                </select>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-medium text-white cursor-pointer">Add</button>
              </form>
            </div>
            <div>
              <h4 className="font-display text-xs font-semibold mb-2">Stock by Warehouse</h4>
              <div className="rounded-lg border border-[#E2E8F0] divide-y divide-[#E2E8F0] text-xs">
                {selected.stock.map((s: any) => (
                  <div key={s.id} className="p-3 flex justify-between">
                    <span>{s.warehouse_name} ({s.warehouse_city || s.city})</span>
                    <span className="font-mono">On Hand: {s.on_hand} · Reserved: {s.reserved} · Avail: {s.available}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// --- INVENTORY VIEW ---
export function InventoryView() {
  const [inventory, setInventory] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [whFilter, setWhFilter] = useState('all');
  const [showAdjust, setShowAdjust] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [err, setErr] = useState('');

  const [adjForm, setAdjForm] = useState({ productId: '', warehouseId: 'wh_pune', quantityDelta: '25', notes: 'Physical stock count addition' });
  const [trfForm, setTrfForm] = useState({ productId: '', fromWarehouseId: 'wh_mumbai', toWarehouseId: 'wh_pune', quantity: '10' });

  const load = async () => {
    const [iRes, pRes, wRes] = await Promise.all([
      apiFetch<{ inventory: any[]; movements: any[] }>('/inventory'),
      apiFetch<{ products: any[] }>('/products'),
      apiFetch<{ warehouses: any[] }>('/warehouses'),
    ]);
    setInventory(iRes.inventory);
    setMovements(iRes.movements);
    setProducts(pRes.products);
    setWarehouses(wRes.warehouses);
    if (pRes.products[0]) {
      setAdjForm((f) => ({ ...f, productId: f.productId || pRes.products[0].id }));
      setTrfForm((f) => ({ ...f, productId: f.productId || pRes.products[0].id }));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/inventory/adjust', { method: 'POST', body: JSON.stringify(adjForm) });
      setShowAdjust(false);
      load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Adjustment failed');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/inventory/transfer', { method: 'POST', body: JSON.stringify(trfForm) });
      setShowTransfer(false);
      load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Transfer failed');
    }
  };

  const filtered = inventory.filter((r) => whFilter === 'all' || r.warehouse_id === whFilter);

  return (
    <div className="space-y-5 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Inventory &amp; Warehouses</h1>
          <p className="text-xs text-[#64748B]">Deterministic stock ledger: Available = On Hand − Reserved</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowTransfer(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] cursor-pointer">
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>Transfer Stock</span>
          </button>
          <button onClick={() => setShowAdjust(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3.5 py-2 text-xs font-medium text-white cursor-pointer">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Adjust Stock</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 w-fit">
        <button onClick={() => setWhFilter('all')} className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${whFilter === 'all' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]'}`}>
          All Warehouses
        </button>
        {warehouses.map((w) => (
          <button key={w.id} onClick={() => setWhFilter(w.id)} className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${whFilter === w.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]'}`}>
            {w.name}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">SKU</th>
              <th className="px-4 py-3 font-medium">Product</th>
              <th className="px-4 py-3 font-medium">Warehouse</th>
              <th className="px-4 py-3 font-medium text-right">On Hand</th>
              <th className="px-4 py-3 font-medium text-right">Reserved</th>
              <th className="px-4 py-3 font-medium text-right">Available</th>
              <th className="px-4 py-3 font-medium text-right">Reorder At</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {filtered.map((row) => {
              const st = row.available <= 0 ? 'out_of_stock' : row.available < row.reorder_threshold ? 'low_stock' : 'healthy';
              return (
                <tr key={row.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-[#64748B]">{row.sku}</td>
                  <td className="px-4 py-3 font-medium text-[#0F172A]">{row.product_name}</td>
                  <td className="px-4 py-3 text-[#64748B]">{row.warehouse_name}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{row.on_hand}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{row.reserved}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{row.available}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#64748B]">{row.reorder_threshold}</td>
                  <td className="px-4 py-3"><StatusBadge status={st} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Stock Movement Audit History */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
        <h2 className="font-display text-sm font-semibold text-[#0F172A] mb-3">Recent Stock Movements</h2>
        <div className="divide-y divide-[#E2E8F0] text-xs">
          {movements.slice(0, 12).map((m) => (
            <div key={m.id} className="py-2 flex items-center justify-between gap-4">
              <div>
                <span className="font-medium text-[#0F172A]">{m.product_name}</span>
                <span className="text-[#64748B]"> · {m.warehouse_name} · {m.movement_type.replace(/_/g, ' ')} · {m.notes}</span>
              </div>
              <span className={`font-mono font-semibold ${m.quantity_delta >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
              </span>
            </div>
          ))}
        </div>
      </div>

      {showAdjust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6">
            <h3 className="font-display text-base font-bold mb-4">Stock Adjustment</h3>
            <form onSubmit={handleAdjust} className="space-y-3 text-xs">
              <select value={adjForm.productId} onChange={(e) => setAdjForm({ ...adjForm, productId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select value={adjForm.warehouseId} onChange={(e) => setAdjForm({ ...adjForm, warehouseId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <input type="number" placeholder="Quantity Delta (+ or -)" value={adjForm.quantityDelta} onChange={(e) => setAdjForm({ ...adjForm, quantityDelta: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              <input placeholder="Reason / Notes" value={adjForm.notes} onChange={(e) => setAdjForm({ ...adjForm, notes: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              {err && <p className="text-[#DC2626]">{err}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAdjust(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 cursor-pointer">Cancel</button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 font-medium text-white cursor-pointer">Apply</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6">
            <h3 className="font-display text-base font-bold mb-4">Inter-Warehouse Transfer</h3>
            <form onSubmit={handleTransfer} className="space-y-3 text-xs">
              <select value={trfForm.productId} onChange={(e) => setTrfForm({ ...trfForm, productId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <select value={trfForm.fromWarehouseId} onChange={(e) => setTrfForm({ ...trfForm, fromWarehouseId: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>From: {w.name}</option>)}
                </select>
                <select value={trfForm.toWarehouseId} onChange={(e) => setTrfForm({ ...trfForm, toWarehouseId: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>To: {w.name}</option>)}
                </select>
              </div>
              <input type="number" min="1" value={trfForm.quantity} onChange={(e) => setTrfForm({ ...trfForm, quantity: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              {err && <p className="text-[#DC2626]">{err}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowTransfer(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 cursor-pointer">Cancel</button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 font-medium text-white cursor-pointer">Transfer</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
