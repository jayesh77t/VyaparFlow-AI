import { useEffect, useState } from 'react';
import { Download, FileUp, PackageCheck, Plus, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch, formatDateShort, formatINR, generateInvoicePDF, generateReceiptPDF } from '../lib/api';

// --- VENDORS VIEW ---
export function VendorsView() {
  const [vendors, setVendors] = useState<any[]>([]);
  const [vendorProducts, setVendorProducts] = useState<any[]>([]);
  const [selectedProdId, setSelectedProdId] = useState('prod_cem_ut');

  useEffect(() => {
    apiFetch<{ vendors: any[]; vendorProducts: any[] }>('/vendors').then((res) => {
      setVendors(res.vendors);
      setVendorProducts(res.vendorProducts);
    });
  }, []);

  const comparableProds = Array.from(
    new Map(vendorProducts.map((vp) => [vp.product_id, { id: vp.product_id, name: vp.product_name, sku: vp.sku }])).values()
  );
  const offers = vendorProducts.filter((vp) => vp.product_id === selectedProdId);

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div>
        <h1 className="font-display text-lg font-bold text-[#0F172A]">Vendors &amp; Supplier Comparison</h1>
        <p className="text-xs text-[#64748B]">Compare supplier pricing, lead time, reliability score, and payment terms</p>
      </div>

      {/* Multi-Vendor Comparison Card */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">Side-by-Side Offer Comparison</h2>
          <select
            value={selectedProdId}
            onChange={(e) => setSelectedProdId(e.target.value)}
            className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium"
          >
            {comparableProds.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {offers.map((off, idx) => (
            <div key={off.id} className={`rounded-xl border p-4 ${idx === 0 ? 'border-[#0D9488] bg-teal-50/30' : 'border-[#E2E8F0] bg-[#F8FAFC]'}`}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#0F172A]">{off.vendor_name}</span>
                {idx === 0 && <span className="font-mono text-[11px] font-semibold text-[#0D9488]">Best Unit Cost</span>}
              </div>
              <p className="mt-2 font-mono text-xl font-bold text-[#0F172A] tabular-nums">{formatINR(off.unit_cost)}<span className="text-xs font-normal text-[#64748B]">/unit</span></p>
              <div className="mt-3 space-y-1 text-xs text-[#64748B]">
                <p>Lead Time: <span className="font-mono text-[#0F172A]">{off.lead_time_days} days</span></p>
                <p>Reliability: <span className="font-mono text-[#0F172A]">{off.reliability_score}%</span></p>
                <p>Payment Terms: <span className="text-[#0F172A]">{off.payment_terms}</span></p>
                <p>MOQ: <span className="font-mono text-[#0F172A]">{off.min_order_qty}</span> · Rating: <span className="font-mono text-[#0F172A]">{off.quality_rating}/5</span></p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Vendors Directory */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">Code</th>
              <th className="px-4 py-3 font-medium">Vendor Name</th>
              <th className="px-4 py-3 font-medium">Contact</th>
              <th className="px-4 py-3 font-medium">City</th>
              <th className="px-4 py-3 font-medium">Terms</th>
              <th className="px-4 py-3 font-medium text-right">Lead Time</th>
              <th className="px-4 py-3 font-medium text-right">Reliability</th>
              <th className="px-4 py-3 font-medium text-right">SKUs</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {vendors.map((v) => (
              <tr key={v.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-mono text-[#64748B]">{v.code}</td>
                <td className="px-4 py-3 font-medium text-[#0F172A]">{v.name}</td>
                <td className="px-4 py-3 text-[#64748B]">{v.contact_name} · {v.phone}</td>
                <td className="px-4 py-3 text-[#64748B]">{v.city}</td>
                <td className="px-4 py-3 text-[#0F172A]">{v.payment_terms}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{v.avg_lead_time_days}d</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-[#16A34A]">{v.reliability_score}%</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{v.product_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// --- PURCHASE ORDERS VIEW ---
export function PurchaseOrdersView() {
  const [pos, setPos] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    vendorId: 'ven_birla',
    warehouseId: 'wh_pune',
    productId: 'prod_cem_ut',
    quantity: '100',
    unitCost: '332.00',
    expectedDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    notes: 'Manual restock PO',
  });

  const load = async () => {
    const [poRes, vRes, pRes, wRes] = await Promise.all([
      apiFetch<{ purchaseOrders: any[] }>('/purchase-orders'),
      apiFetch<{ vendors: any[] }>('/vendors'),
      apiFetch<{ products: any[] }>('/products'),
      apiFetch<{ warehouses: any[] }>('/warehouses'),
    ]);
    setPos(poRes.purchaseOrders);
    setVendors(vRes.vendors);
    setProducts(pRes.products);
    setWarehouses(wRes.warehouses);
  };
  useEffect(() => {
    load();
  }, []);

  const handleReceive = async (id: string) => {
    await apiFetch(`/purchase-orders/${id}/receive`, { method: 'POST' });
    load();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/purchase-orders', { method: 'POST', body: JSON.stringify(form) });
    setShowCreate(false);
    load();
  };

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Purchase Orders</h1>
          <p className="text-xs text-[#64748B]">Approval-gated vendor procurement &amp; transactional goods receipt</p>
        </div>
        <button onClick={() => setShowCreate(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3.5 py-2 text-xs font-medium text-white cursor-pointer">
          <Plus className="h-3.5 w-3.5" />
          <span>Create Purchase Order</span>
        </button>
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">PO #</th>
              <th className="px-4 py-3 font-medium">Vendor</th>
              <th className="px-4 py-3 font-medium">Warehouse</th>
              <th className="px-4 py-3 font-medium">Order Date</th>
              <th className="px-4 py-3 font-medium">Expected</th>
              <th className="px-4 py-3 font-medium text-right">Total</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {pos.map((po) => (
              <tr key={po.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-mono font-medium text-[#4338CA]">{po.po_number}</td>
                <td className="px-4 py-3 font-medium text-[#0F172A]">{po.vendor_name}</td>
                <td className="px-4 py-3 text-[#64748B]">{po.warehouse_name}</td>
                <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(po.order_date)}</td>
                <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(po.expected_date)}</td>
                <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{formatINR(po.total_amount)}</td>
                <td className="px-4 py-3 font-mono">{po.status.replace(/_/g, ' ')}</td>
                <td className="px-4 py-3 text-right">
                  {(po.status === 'issued' || po.status === 'partially_received') && (
                    <button
                      onClick={() => handleReceive(po.id)}
                      className="inline-flex items-center gap-1 rounded border border-[#0D9488] px-2.5 py-1 text-[11px] font-medium text-[#0D9488] hover:bg-teal-50 cursor-pointer"
                    >
                      <PackageCheck className="h-3 w-3" />
                      <span>Receive Goods</span>
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6">
            <h3 className="font-display text-base font-bold mb-4">Create Purchase Order (Submits for Approval)</h3>
            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <select value={form.vendorId} onChange={(e) => setForm({ ...form, vendorId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
              <select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <input type="number" min="1" placeholder="Quantity" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
                <input type="number" step="0.01" placeholder="Unit Cost" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
              </div>
              <input type="date" value={form.expectedDate} onChange={(e) => setForm({ ...form, expectedDate: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 cursor-pointer">Cancel</button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 font-medium text-white cursor-pointer">Submit PO</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// --- INVOICES VIEW ---
export function InvoicesView() {
  const [invoices, setInvoices] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    apiFetch<{ invoices: any[]; items: any[] }>('/invoices').then((res) => {
      setInvoices(res.invoices);
      setItems(res.items);
    });
  }, []);

  const filtered = invoices.filter((i) => statusFilter === 'all' || i.status === statusFilter);

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Invoices</h1>
          <p className="text-xs text-[#64748B]">Decimal tax calculation, payment allocation tracking &amp; PDF generation</p>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100">
          {['all', 'issued', 'partially_paid', 'paid', 'overdue'].map((st) => (
            <button key={st} onClick={() => setStatusFilter(st)} className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${statusFilter === st ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]'}`}>
              {st === 'all' ? 'All' : st.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">Invoice #</th>
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Issue Date</th>
              <th className="px-4 py-3 font-medium">Due Date</th>
              <th className="px-4 py-3 font-medium text-right">Total</th>
              <th className="px-4 py-3 font-medium text-right">Paid</th>
              <th className="px-4 py-3 font-medium text-right">Outstanding</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium text-right">PDF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {filtered.map((inv) => (
              <tr key={inv.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-mono font-medium text-[#4338CA]">{inv.invoice_number}</td>
                <td className="px-4 py-3 font-medium text-[#0F172A]">{inv.customer_name}</td>
                <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(inv.issue_date)}</td>
                <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(inv.due_date)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(inv.total_amount)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-[#16A34A]">{formatINR(inv.paid_amount)}</td>
                <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{formatINR(inv.outstanding_amount)}</td>
                <td className={`px-4 py-3 font-mono ${inv.status === 'overdue' ? 'text-[#DC2626]' : inv.status === 'paid' ? 'text-[#16A34A]' : 'text-[#F59E0B]'}`}>
                  {inv.status.replace(/_/g, ' ')}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() =>
                      generateInvoicePDF({
                        ...inv,
                        items: items.filter((it) => it.invoice_id === inv.id),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] px-2 py-1 text-[11px] hover:border-[#4338CA] cursor-pointer"
                  >
                    <Download className="h-3 w-3" />
                    <span>PDF</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// --- PAYMENTS VIEW ---
export function PaymentsView() {
  const [payments, setPayments] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [showRecord, setShowRecord] = useState(false);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ customerId: '', invoiceId: '', amount: '', mode: 'NEFT', reference: '', notes: '' });

  const load = async () => {
    const [pRes, cRes, iRes] = await Promise.all([
      apiFetch<{ payments: any[] }>('/payments'),
      apiFetch<{ customers: any[] }>('/customers'),
      apiFetch<{ invoices: any[] }>('/invoices'),
    ]);
    setPayments(pRes.payments);
    setCustomers(cRes.customers);
    setInvoices(iRes.invoices.filter((inv) => Number(inv.outstanding_amount) > 0));
    if (!form.customerId && cRes.customers[0]) setForm((f) => ({ ...f, customerId: cRes.customers[0].id }));
  };
  useEffect(() => {
    load();
  }, []);

  const handleRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/payments', { method: 'POST', body: JSON.stringify(form) });
      setShowRecord(false);
      load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to record payment');
    }
  };

  const customerOpenInvoices = invoices.filter((i) => i.customer_id === form.customerId);

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Payments</h1>
          <p className="text-xs text-[#64748B]">Transactional payment recording, duplicate UTR protection &amp; invoice allocation</p>
        </div>
        <button onClick={() => setShowRecord(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3.5 py-2 text-xs font-medium text-white cursor-pointer">
          <Plus className="h-3.5 w-3.5" />
          <span>Record Payment</span>
        </button>
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-3 font-medium">Payment #</th>
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Mode</th>
              <th className="px-4 py-3 font-medium">Reference / UTR</th>
              <th className="px-4 py-3 font-medium text-right">Amount</th>
              <th className="px-4 py-3 font-medium text-right">Unallocated</th>
              <th className="px-4 py-3 font-medium text-right">Receipt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {payments.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-mono font-medium text-[#4338CA]">{p.payment_number}</td>
                <td className="px-4 py-3 font-medium text-[#0F172A]">{p.customer_name}</td>
                <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(p.payment_date)}</td>
                <td className="px-4 py-3 font-mono">{p.mode}</td>
                <td className="px-4 py-3 font-mono text-[#64748B]">{p.reference}</td>
                <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-[#16A34A]">{formatINR(p.amount)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F59E0B]">{Number(p.unallocated_amount) > 0 ? formatINR(p.unallocated_amount) : '—'}</td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => generateReceiptPDF(p)} className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] px-2 py-1 text-[11px] hover:border-[#4338CA] cursor-pointer">
                    <Download className="h-3 w-3" />
                    <span>PDF</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6">
            <h3 className="font-display text-base font-bold mb-4">Record Customer Payment</h3>
            <form onSubmit={handleRecord} className="space-y-3 text-xs">
              <select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value, invoiceId: '' })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select value={form.invoiceId} onChange={(e) => setForm({ ...form, invoiceId: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2">
                <option value="">Unallocated / On-Account Advance</option>
                {customerOpenInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>{inv.invoice_number} (Due {formatINR(inv.outstanding_amount)})</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <input required type="number" step="0.01" placeholder="Amount (INR)" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2" />
                <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-3 py-2">
                  <option value="NEFT">NEFT</option>
                  <option value="RTGS">RTGS</option>
                  <option value="UPI">UPI</option>
                  <option value="Cheque">Cheque</option>
                </select>
              </div>
              <input required placeholder="UTR / Reference Number" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2" />
              {err && <p className="text-[#DC2626]">{err}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowRecord(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 cursor-pointer">Cancel</button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 font-medium text-white cursor-pointer">Post Payment</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// --- COLLECTIONS VIEW ---
export function CollectionsView({ onLaunchAgentPrompt }: { onLaunchAgentPrompt: (p: string) => void }) {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    apiFetch('/collections').then(setData);
  }, []);

  if (!data) return <div className="h-48 rounded-xl border border-[#E2E8F0] bg-white animate-pulse" />;

  const totalOverdue = data.overdueInvoices.reduce((s: number, i: any) => s + Number(i.outstanding_amount), 0);

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Collections Operations</h1>
          <p className="text-xs text-[#64748B]">Aging buckets (0–30, 31–60, 61–90, 90+ days) &amp; approval-gated reminder drafts</p>
        </div>
        <button
          onClick={() => onLaunchAgentPrompt('Follow up with Gupta Traders regarding their overdue invoices.')}
          className="rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white hover:bg-[#3730A3] cursor-pointer"
        >
          Draft Gupta Traders Follow-up in AI
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Receivables Aging Buckets</h2>
            <span className="font-mono text-sm font-bold text-[#DC2626]">{formatINR(totalOverdue)}</span>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.agingBuckets}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: any) => formatINR(Number(val))} />
                <Bar dataKey="amount" fill="#DC2626" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
              <tr>
                <th className="px-4 py-3 font-medium">Invoice #</th>
                <th className="px-4 py-3 font-medium">Customer</th>
                <th className="px-4 py-3 font-medium">Due Date</th>
                <th className="px-4 py-3 font-medium text-right">Days Overdue</th>
                <th className="px-4 py-3 font-medium text-right">Outstanding</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {data.overdueInvoices.map((inv: any) => (
                <tr key={inv.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-[#4338CA]">{inv.invoice_number}</td>
                  <td className="px-4 py-3 font-medium text-[#0F172A]">{inv.customer_name}</td>
                  <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(inv.due_date)}</td>
                  <td className="px-4 py-3 text-right font-mono text-[#DC2626]">{inv.daysPastDue}d</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{formatINR(inv.outstanding_amount)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => onLaunchAgentPrompt(`Follow up with ${inv.customer_name} regarding overdue invoice ${inv.invoice_number} in Hinglish.`)}
                      className="text-xs font-medium text-[#4338CA] hover:underline cursor-pointer"
                    >
                      Draft Reminder
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// --- DOCUMENTS VIEW ---
export function DocumentsView({ onLaunchAgentPrompt }: { onLaunchAgentPrompt: (p: string) => void }) {
  const [docs, setDocs] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');

  const load = async () => {
    const res = await apiFetch<{ documents: any[] }>('/documents');
    setDocs(res.documents);
  };
  useEffect(() => {
    load();
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ document: any }>('/documents/upload', { method: 'POST', body: fd });
      setSelected(res.document);
      await load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">Documents &amp; Document Intelligence</h1>
          <p className="text-xs text-[#64748B]">Upload PDF, XLSX, XLS, CSV, DOCX, JPG, PNG, or TXT · MIME validated &amp; prompt-injection scanned</p>
        </div>
        <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-4 py-2 text-xs font-medium text-white hover:bg-[#3730A3] cursor-pointer">
          <FileUp className="h-3.5 w-3.5" />
          <span>{uploading ? 'Parsing & Scanning...' : 'Upload Document'}</span>
          <input type="file" accept=".pdf,.xlsx,.xls,.csv,.jpg,.jpeg,.png,.docx,.txt" className="hidden" onChange={(e) => { if (e.target.files?.[0]) handleUpload(e.target.files[0]); e.target.value = ''; }} />
        </label>
      </div>

      {err && <p className="rounded-lg bg-red-50 border border-[#DC2626]/30 p-3 text-xs text-[#DC2626]">{err}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
              <tr>
                <th className="px-4 py-3 font-medium">Filename</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Safety Scan</th>
                <th className="px-4 py-3 font-medium">Uploaded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {docs.map((d) => (
                <tr key={d.id} onClick={() => setSelected(d)} className={`hover:bg-slate-50 cursor-pointer ${selected?.id === d.id ? 'bg-indigo-50/40' : ''}`}>
                  <td className="px-4 py-3 font-medium text-[#0F172A]">{d.filename}</td>
                  <td className="px-4 py-3 text-[#64748B]">{d.doc_type}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 font-mono ${d.safety_status === 'clean' ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                      {d.safety_status === 'clean' ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                      {d.safety_status}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[#64748B]">{formatDateShort(d.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
          {!selected ? (
            <p className="text-xs text-[#64748B]">Select a document to inspect extracted fields and safety scan results.</p>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#0F172A]">{selected.filename}</h3>
                <button
                  onClick={() => onLaunchAgentPrompt(`Review uploaded document "${selected.filename}" (${selected.id}) and prepare a grounded draft.`)}
                  className="text-xs font-medium text-[#4338CA] hover:underline cursor-pointer"
                >
                  Process in AI Agent
                </button>
              </div>
              <p className="text-xs text-[#64748B]">{selected.safety_notes}</p>
              <div>
                <p className="text-xs font-semibold text-[#0F172A] mb-1">Extracted Structured Data (Untrusted Isolation)</p>
                <pre className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[11px] overflow-x-auto max-h-60">
                  {JSON.stringify(JSON.parse(selected.extracted_json || '{}'), null, 2)}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
