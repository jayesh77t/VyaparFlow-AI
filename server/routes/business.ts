import { Router } from 'express';
import crypto from 'node:crypto';
import Decimal from 'decimal.js';
import multer from 'multer';
import { getDb } from '../db/schema.ts';
import { DEMO_WORKSPACE_ID, resetDemoWorkspace } from '../db/seed.ts';
import { issueDemoSession, loginWithPassword, requireAuth, requirePermission } from '../services/auth.ts';
import { calculateCreditAssessment, computeDashboardMetrics, generateGroundedInsights } from '../services/engines.ts';
import { processUploadedDocument } from '../services/documents.ts';
import { recordAuditLog } from '../services/guardrails.ts';
import { transitionOrderStatus } from '../services/orchestrator.ts';
import type { RoleName } from '../types.ts';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

export const businessRouter = Router();

// --- AUTH & WORKSPACE ---
businessRouter.post('/auth/demo-session', (req, res) => {
  try {
    const db = getDb();
    const role = (req.body?.role as RoleName) || 'Owner';
    const session = issueDemoSession(db, role);
    res.json(session);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start demo session' });
  }
});

businessRouter.post('/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }
  const db = getDb();
  const result = loginWithPassword(db, String(email), String(password));
  if (!result) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }
  res.json(result);
});

businessRouter.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.authUser });
});

businessRouter.post('/auth/logout', requireAuth, (req, res) => {
  const token = req.headers.authorization?.slice(7).trim();
  if (token) {
    getDb().prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.json({ ok: true });
});

businessRouter.get('/workspace', requireAuth, (req, res) => {
  const db = getDb();
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.authUser!.workspaceId);
  const roles = ['Owner', 'Admin', 'Sales Manager', 'Sales Executive', 'Accountant', 'Inventory Manager', 'Viewer'];
  res.json({ workspace: ws, roles });
});

businessRouter.post('/workspace/reset-demo', requireAuth, requirePermission('workspace:manage'), (req, res) => {
  const db = getDb();
  resetDemoWorkspace(db);
  const freshSession = issueDemoSession(db, req.authUser!.role);
  res.json({ ok: true, ...freshSession });
});

// --- DASHBOARD ---
businessRouter.get('/dashboard', requireAuth, (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const metrics = computeDashboardMetrics(db, wsId);
  const insights = generateGroundedInsights(db, wsId);
  res.json({ ...metrics, insights });
});

// --- CUSTOMERS ---
businessRouter.get('/customers', requireAuth, requirePermission('customers:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const rows = db.prepare('SELECT * FROM customers WHERE workspace_id = ? ORDER BY name ASC').all(wsId) as Array<Record<string, unknown>>;
  const enriched = rows.map((c) => {
    const assessment = calculateCreditAssessment(db, wsId, String(c.id), 0, null, false);
    return {
      ...c,
      aliases: JSON.parse(String(c.aliases_json || '[]')),
      outstanding: assessment.existingExposure,
      overdue: assessment.overdueAmount,
      utilizationPct: assessment.utilizationPct,
      creditStatus: assessment.status,
    };
  });
  res.json({ customers: enriched });
});

businessRouter.get('/customers/:id', requireAuth, requirePermission('customers:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId) as Record<string, unknown> | undefined;
  if (!customer) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  const credit = calculateCreditAssessment(db, wsId, String(customer.id), 0, null, false);
  const orders = db.prepare('SELECT * FROM orders WHERE customer_id = ? AND workspace_id = ? ORDER BY order_date DESC').all(customer.id, wsId);
  const invoices = db.prepare('SELECT * FROM invoices WHERE customer_id = ? AND workspace_id = ? ORDER BY issue_date DESC').all(customer.id, wsId);
  const payments = db.prepare('SELECT * FROM payments WHERE customer_id = ? AND workspace_id = ? ORDER BY payment_date DESC').all(customer.id, wsId);
  const notes = db.prepare('SELECT * FROM customer_notes WHERE customer_id = ? AND workspace_id = ? ORDER BY created_at DESC').all(customer.id, wsId);
  const assessments = db.prepare('SELECT * FROM credit_assessments WHERE customer_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT 10').all(customer.id, wsId);
  const topProducts = db
    .prepare(
      `SELECT p.name, p.sku, SUM(oi.quantity) as total_qty, ROUND(SUM(CAST(oi.line_total AS REAL)), 2) as total_spent
       FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id
       WHERE o.customer_id = ? AND o.workspace_id = ? AND o.status != 'cancelled'
       GROUP BY p.id ORDER BY total_spent DESC`
    )
    .all(customer.id, wsId);

  const typedOrders = orders as Array<{ total_amount: string }>;
  const avgOrderVal =
    typedOrders.length > 0
      ? typedOrders.reduce((s, o) => s + Number(o.total_amount), 0) / typedOrders.length
      : 0;

  res.json({
    customer: { ...customer, aliases: JSON.parse(String(customer.aliases_json || '[]')) },
    credit,
    orders,
    invoices,
    payments,
    notes,
    assessments,
    topProducts,
    intelligence: {
      totalOrders: orders.length,
      averageOrderValue: Number(avgOrderVal.toFixed(2)),
    },
  });
});

businessRouter.post('/customers', requireAuth, requirePermission('customers:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { name, phone, email, city, address, category, gstin, credit_limit, payment_terms_days, aliases } = req.body || {};
  if (!name || !phone || !city) {
    res.status(400).json({ error: 'Name, phone, and city are required' });
    return;
  }
  const id = `cust_${crypto.randomUUID().slice(0, 10)}`;
  const count = (db.prepare('SELECT COUNT(*) as c FROM customers WHERE workspace_id = ?').get(wsId) as { c: number }).c;
  const code = `CUS-${1001 + count}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO customers (id, workspace_id, code, name, aliases_json, phone, email, city, address, category, gstin, credit_limit, payment_terms_days, status, risk_level, preferences_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'low', '{}', ?, ?)`
  ).run(id, wsId, code, name, JSON.stringify(aliases || []), phone, email || '', city, address || city, category || 'Retail Hardware', gstin || '', new Decimal(credit_limit || 100000).toFixed(2), Number(payment_terms_days || 30), now, now);
  recordAuditLog(db, {
    workspaceId: wsId,
    actor: req.authUser!.name,
    actorRole: req.authUser!.role,
    eventType: 'customer_created',
    action: 'create_customer',
    entityType: 'customer',
    entityId: id,
    payloadSummary: `Created ${name} (${code}) in ${city}`,
    outcome: 'success',
  });
  res.status(201).json({ customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(id) });
});

businessRouter.post('/customers/:id/notes', requireAuth, requirePermission('customers:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { content } = req.body || {};
  if (!content) {
    res.status(400).json({ error: 'Note content required' });
    return;
  }
  const id = `note_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(`INSERT INTO customer_notes (id, workspace_id, customer_id, author, content, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    id,
    wsId,
    req.params.id,
    req.authUser!.name,
    String(content),
    new Date().toISOString()
  );
  res.status(201).json({ note: db.prepare('SELECT * FROM customer_notes WHERE id = ?').get(id) });
});

// --- PRODUCTS ---
businessRouter.get('/products', requireAuth, requirePermission('products:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const rows = db
    .prepare(
      `SELECT p.*,
              COALESCE((SELECT SUM(i.on_hand - i.reserved) FROM inventory i WHERE i.product_id = p.id AND i.workspace_id = p.workspace_id), 0) as total_available,
              COALESCE((SELECT GROUP_CONCAT(pa.alias, ', ') FROM product_aliases pa WHERE pa.product_id = p.id), '') as aliases_text
       FROM products p WHERE p.workspace_id = ? ORDER BY p.name ASC`
    )
    .all(wsId);
  res.json({ products: rows });
});

businessRouter.get('/products/:id', requireAuth, requirePermission('products:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const product = db.prepare('SELECT * FROM products WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId);
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  const aliases = db.prepare('SELECT * FROM product_aliases WHERE product_id = ? AND workspace_id = ?').all(req.params.id, wsId);
  const stock = db
    .prepare(
      `SELECT i.*, w.name as warehouse_name, w.city, (i.on_hand - i.reserved) as available
       FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id
       WHERE i.product_id = ? AND i.workspace_id = ?`
    )
    .all(req.params.id, wsId);
  const vendors = db
    .prepare(
      `SELECT vp.*, v.name as vendor_name, v.city, v.reliability_score, v.payment_terms
       FROM vendor_products vp JOIN vendors v ON v.id = vp.vendor_id
       WHERE vp.product_id = ? AND vp.workspace_id = ?`
    )
    .all(req.params.id, wsId);
  res.json({ product, aliases, stock, vendors });
});

businessRouter.post('/products', requireAuth, requirePermission('products:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { sku, name, category, unit, unit_price, cost_price, tax_rate, description, initial_stock, reorder_threshold } = req.body || {};
  if (!sku || !name || !unit_price) {
    res.status(400).json({ error: 'SKU, name, and unit price are required' });
    return;
  }
  const id = `prod_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO products (id, workspace_id, sku, name, category, unit, unit_price, cost_price, tax_rate, description, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(id, wsId, sku, name, category || 'Cement & Building', unit || 'unit', new Decimal(unit_price).toFixed(2), new Decimal(cost_price || unit_price).toFixed(2), new Decimal(tax_rate || 18).toFixed(2), description || '', now, now);
    db.prepare(
      `INSERT INTO inventory (id, workspace_id, product_id, warehouse_id, on_hand, reserved, reorder_threshold, updated_at)
       VALUES (?, ?, ?, 'wh_pune', ?, 0, ?, ?)`
    ).run(`inv_${id}_pune`, wsId, id, Number(initial_stock || 0), Number(reorder_threshold || 20), now);
    db.prepare(
      `INSERT INTO inventory (id, workspace_id, product_id, warehouse_id, on_hand, reserved, reorder_threshold, updated_at)
       VALUES (?, ?, ?, 'wh_mumbai', 0, 0, ?, ?)`
    ).run(`inv_${id}_mum`, wsId, id, Number(reorder_threshold || 15), now);
  });
  tx();
  res.status(201).json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(id) });
});

businessRouter.post('/products/:id/aliases', requireAuth, requirePermission('products:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { alias, language } = req.body || {};
  if (!alias) {
    res.status(400).json({ error: 'Alias text is required' });
    return;
  }
  const id = `pal_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(`INSERT INTO product_aliases (id, workspace_id, product_id, alias, language) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    wsId,
    req.params.id,
    alias,
    language || 'hinglish'
  );
  res.status(201).json({ id, alias, language: language || 'hinglish' });
});

// --- INVENTORY & WAREHOUSES ---
businessRouter.get('/warehouses', requireAuth, requirePermission('inventory:read'), (req, res) => {
  const db = getDb();
  res.json({ warehouses: db.prepare('SELECT * FROM warehouses WHERE workspace_id = ?').all(req.authUser!.workspaceId) });
});

businessRouter.get('/inventory', requireAuth, requirePermission('inventory:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const items = db
    .prepare(
      `SELECT i.*, (i.on_hand - i.reserved) as available, p.name as product_name, p.sku, p.category, p.unit, p.cost_price, w.name as warehouse_name, w.city as warehouse_city
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       JOIN warehouses w ON w.id = i.warehouse_id
       WHERE i.workspace_id = ?
       ORDER BY (i.on_hand - i.reserved) ASC`
    )
    .all(wsId);
  const movements = db
    .prepare(
      `SELECT m.*, p.name as product_name, p.sku, w.name as warehouse_name
       FROM inventory_movements m
       JOIN products p ON p.id = m.product_id
       JOIN warehouses w ON w.id = m.warehouse_id
       WHERE m.workspace_id = ?
       ORDER BY m.created_at DESC LIMIT 40`
    )
    .all(wsId);
  res.json({ inventory: items, movements });
});

businessRouter.post('/inventory/adjust', requireAuth, requirePermission('inventory:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { productId, warehouseId, quantityDelta, notes } = req.body || {};
  const delta = Number(quantityDelta);
  if (!productId || !warehouseId || !Number.isInteger(delta) || delta === 0) {
    res.status(400).json({ error: 'Valid productId, warehouseId, and non-zero integer quantityDelta required' });
    return;
  }
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT * FROM inventory WHERE workspace_id = ? AND product_id = ? AND warehouse_id = ?')
      .get(wsId, productId, warehouseId) as { id: string; on_hand: number; reserved: number } | undefined;
    if (!row) throw new Error('Inventory row not found');
    const newOnHand = row.on_hand + delta;
    if (newOnHand < row.reserved) {
      throw new Error(`Stock safeguard blocked adjustment: resulting on_hand (${newOnHand}) cannot be less than reserved (${row.reserved}).`);
    }
    db.prepare('UPDATE inventory SET on_hand = ?, updated_at = ? WHERE id = ?').run(newOnHand, now, row.id);
    db.prepare(
      `INSERT INTO inventory_movements (id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'adjustment', ?, ?, ?, ?)`
    ).run(`mov_${crypto.randomUUID().slice(0, 10)}`, wsId, productId, warehouseId, delta > 0 ? 'stock_addition' : 'stock_adjustment', delta, row.id, notes || 'Manual adjustment', req.authUser!.name, now);
  });
  try {
    tx();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Stock adjustment failed' });
  }
});

businessRouter.post('/inventory/transfer', requireAuth, requirePermission('inventory:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { productId, fromWarehouseId, toWarehouseId, quantity } = req.body || {};
  const qty = Number(quantity);
  if (!productId || !fromWarehouseId || !toWarehouseId || fromWarehouseId === toWarehouseId || !Number.isInteger(qty) || qty <= 0) {
    res.status(400).json({ error: 'Valid product, distinct source/target warehouses, and positive quantity required' });
    return;
  }
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    const src = db
      .prepare('SELECT * FROM inventory WHERE workspace_id = ? AND product_id = ? AND warehouse_id = ?')
      .get(wsId, productId, fromWarehouseId) as { id: string; on_hand: number; reserved: number } | undefined;
    if (!src || src.on_hand - src.reserved < qty) {
      throw new Error('Insufficient available stock at source warehouse for transfer');
    }
    db.prepare('UPDATE inventory SET on_hand = on_hand - ?, updated_at = ? WHERE id = ?').run(qty, now, src.id);
    db.prepare('UPDATE inventory SET on_hand = on_hand + ?, updated_at = ? WHERE workspace_id = ? AND product_id = ? AND warehouse_id = ?').run(qty, now, wsId, productId, toWarehouseId);
    db.prepare(
      `INSERT INTO inventory_movements (id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, 'transfer_out', ?, 'warehouse', ?, ?, ?, ?)`
    ).run(`mov_${crypto.randomUUID().slice(0, 10)}`, wsId, productId, fromWarehouseId, -qty, toWarehouseId, `Transfer to ${toWarehouseId}`, req.authUser!.name, now);
    db.prepare(
      `INSERT INTO inventory_movements (id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, 'transfer_in', ?, 'warehouse', ?, ?, ?, ?)`
    ).run(`mov_${crypto.randomUUID().slice(0, 10)}`, wsId, productId, toWarehouseId, qty, fromWarehouseId, `Transfer from ${fromWarehouseId}`, req.authUser!.name, now);
  });
  try {
    tx();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Transfer failed' });
  }
});

// --- VENDORS ---
businessRouter.get('/vendors', requireAuth, requirePermission('vendors:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const vendors = db
    .prepare(
      `SELECT v.*,
              (SELECT COUNT(*) FROM vendor_products vp WHERE vp.vendor_id = v.id AND vp.workspace_id = v.workspace_id) as product_count,
              (SELECT COUNT(*) FROM purchase_orders po WHERE po.vendor_id = v.id AND po.workspace_id = v.workspace_id) as po_count
       FROM vendors v WHERE v.workspace_id = ? ORDER BY v.reliability_score DESC`
    )
    .all(wsId);
  const vendorProducts = db
    .prepare(
      `SELECT vp.*, v.name as vendor_name, v.reliability_score, v.payment_terms, p.name as product_name, p.sku
       FROM vendor_products vp
       JOIN vendors v ON v.id = vp.vendor_id
       JOIN products p ON p.id = vp.product_id
       WHERE vp.workspace_id = ? ORDER BY p.name ASC, CAST(vp.unit_cost AS REAL) ASC`
    )
    .all(wsId);
  res.json({ vendors, vendorProducts });
});

// --- ORDERS ---
businessRouter.get('/orders', requireAuth, requirePermission('orders:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const orders = db
    .prepare(
      `SELECT o.*, c.name as customer_name, c.city as customer_city, w.name as warehouse_name,
              (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) as item_count
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       JOIN warehouses w ON w.id = o.warehouse_id
       WHERE o.workspace_id = ?
       ORDER BY o.order_date DESC, o.created_at DESC`
    )
    .all(wsId);
  res.json({ orders });
});

businessRouter.get('/orders/:id', requireAuth, requirePermission('orders:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const order = db
    .prepare(
      `SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.city as customer_city, w.name as warehouse_name
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       JOIN warehouses w ON w.id = o.warehouse_id
       WHERE o.id = ? AND o.workspace_id = ?`
    )
    .get(req.params.id, wsId) as Record<string, unknown> | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const items = db
    .prepare(
      `SELECT oi.*, p.name as product_name, p.sku, p.unit
       FROM order_items oi JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = ? AND oi.workspace_id = ?`
    )
    .all(req.params.id, wsId);
  const credit = calculateCreditAssessment(db, wsId, String(order.customer_id), Number(order.total_amount), null, false);
  const approvals = db.prepare(`SELECT * FROM approvals WHERE entity_id = ? AND workspace_id = ?`).all(req.params.id, wsId);
  const auditEvents = db.prepare(`SELECT * FROM audit_logs WHERE entity_id = ? AND workspace_id = ? ORDER BY created_at DESC`).all(req.params.id, wsId);
  res.json({ order, items, credit, approvals, auditEvents });
});

businessRouter.post('/orders', requireAuth, requirePermission('orders:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { customerId, warehouseId, deliveryDate, discountPct = 0, notes = '', items } = req.body || {};
  if (!customerId || !warehouseId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Customer, warehouse, and at least one item are required' });
    return;
  }
  const now = new Date().toISOString();
  const orderId = `ord_${crypto.randomUUID().slice(0, 10)}`;
  const count = (db.prepare('SELECT COUNT(*) as c FROM orders WHERE workspace_id = ?').get(wsId) as { c: number }).c;
  const orderNum = `ORD-${2001 + count}`;
  let subtotal = new Decimal(0);
  let discTotal = new Decimal(0);
  let taxTotal = new Decimal(0);

  const tx = db.transaction(() => {
    const lineRows: Array<unknown[]> = [];
    for (const item of items as Array<{ productId: string; quantity: number }>) {
      const prod = db.prepare('SELECT id, unit_price, tax_rate FROM products WHERE id = ? AND workspace_id = ?').get(item.productId, wsId) as
        | { id: string; unit_price: string; tax_rate: string }
        | undefined;
      if (!prod) throw new Error(`Product ${item.productId} not found`);
      const up = new Decimal(prod.unit_price);
      const qty = new Decimal(item.quantity);
      const raw = up.mul(qty);
      const disc = raw.mul(discountPct).div(100);
      const taxable = raw.minus(disc);
      const tax = taxable.mul(new Decimal(prod.tax_rate)).div(100);
      const lineTotal = taxable.plus(tax).toDecimalPlaces(2);
      subtotal = subtotal.plus(raw);
      discTotal = discTotal.plus(disc);
      taxTotal = taxTotal.plus(tax);
      lineRows.push([`oi_${crypto.randomUUID().slice(0, 10)}`, wsId, orderId, prod.id, item.quantity, prod.unit_price, Number(discountPct).toFixed(2), prod.tax_rate, lineTotal.toFixed(2)]);
    }
    const total = subtotal.minus(discTotal).plus(taxTotal).toDecimalPlaces(2);
    const totalNum = Number(total.toFixed(2));
    const credit = calculateCreditAssessment(db, wsId, customerId, totalNum, null, true);
    const needsApproval = totalNum > 25000 || credit.approvalRequired || Number(discountPct) > 5;
    const status = needsApproval ? 'pending_approval' : 'draft';

    db.prepare(
      `INSERT INTO orders (id, workspace_id, order_number, customer_id, warehouse_id, order_date, delivery_date, subtotal, discount_amount, tax_amount, total_amount, status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(orderId, wsId, orderNum, customerId, warehouseId, now.slice(0, 10), deliveryDate || now.slice(0, 10), subtotal.toFixed(2), discTotal.toFixed(2), taxTotal.toFixed(2), total.toFixed(2), status, notes, req.authUser!.name, now, now);

    for (const lr of lineRows) {
      db.prepare(`INSERT INTO order_items (id, workspace_id, order_id, product_id, quantity, unit_price, discount_pct, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...lr);
    }

    if (needsApproval) {
      const payload = { order_id: orderId, order_number: orderNum, customer_id: customerId, total_amount: total.toFixed(2) };
      db.prepare(
        `INSERT INTO approvals (id, workspace_id, action_type, entity_type, entity_id, title, reason, business_impact, risk_level, payload_json, payload_hash, evidence_json, status, requested_by, expires_at, created_at)
         VALUES (?, ?, 'confirm_order', 'order', ?, ?, ?, ?, ?, ?, ?, '[]', 'pending', ?, ?, ?)`
      ).run(
        `apr_${crypto.randomUUID().slice(0, 10)}`,
        wsId,
        orderId,
        `Approve Manual Order ${orderNum} (₹${total.toFixed(2)})`,
        credit.approvalRequired ? credit.explanation : 'Order exceeds autonomous threshold or discount cap.',
        `Reserves stock and increases exposure for customer.`,
        credit.status === 'exceeded_limit' ? 'high' : 'medium',
        JSON.stringify(payload),
        crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
        req.authUser!.name,
        new Date(Date.now() + 72 * 3600000).toISOString(),
        now
      );
    }
  });
  try {
    tx();
    res.status(201).json({ order: db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Order creation failed' });
  }
});

businessRouter.patch('/orders/:id/status', requireAuth, requirePermission('orders:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { status } = req.body || {};
  if (typeof status !== 'string' || !status.trim()) {
    res.status(400).json({ error: 'Target status is required.' });
    return;
  }
  try {
    transitionOrderStatus(db, req.authUser!, String(req.params.id), status.trim());
    const order = db
      .prepare(
        `SELECT o.*, c.name as customer_name, c.city as customer_city, w.name as warehouse_name,
                (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) as item_count
         FROM orders o
         JOIN customers c ON c.id = o.customer_id
         JOIN warehouses w ON w.id = o.warehouse_id
         WHERE o.id = ? AND o.workspace_id = ?`
      )
      .get(req.params.id, wsId);
    const auditEvents = db
      .prepare(`SELECT * FROM audit_logs WHERE entity_id = ? AND workspace_id = ? ORDER BY created_at DESC`)
      .all(req.params.id, wsId);
    res.json({ order, auditEvents });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to update order status';
    res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
  }
});

// --- PURCHASE ORDERS ---
businessRouter.get('/purchase-orders', requireAuth, requirePermission('purchase_orders:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const pos = db
    .prepare(
      `SELECT po.*, v.name as vendor_name, w.name as warehouse_name
       FROM purchase_orders po
       JOIN vendors v ON v.id = po.vendor_id
       JOIN warehouses w ON w.id = po.warehouse_id
       WHERE po.workspace_id = ? ORDER BY po.order_date DESC`
    )
    .all(wsId);
  const items = db
    .prepare(
      `SELECT poi.*, p.name as product_name, p.sku, p.unit
       FROM purchase_order_items poi JOIN products p ON p.id = poi.product_id
       WHERE poi.workspace_id = ?`
    )
    .all(wsId);
  res.json({ purchaseOrders: pos, items });
});

businessRouter.post('/purchase-orders', requireAuth, requirePermission('purchase_orders:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { vendorId, warehouseId, expectedDate, productId, quantity, unitCost, notes } = req.body || {};
  if (!vendorId || !warehouseId || !productId || !quantity || !unitCost) {
    res.status(400).json({ error: 'Vendor, warehouse, product, quantity, and unit cost are required' });
    return;
  }
  const id = `po_${crypto.randomUUID().slice(0, 10)}`;
  const count = (db.prepare('SELECT COUNT(*) as c FROM purchase_orders WHERE workspace_id = ?').get(wsId) as { c: number }).c;
  const poNum = `PO-${3001 + count}`;
  const total = new Decimal(unitCost).mul(Number(quantity)).toDecimalPlaces(2).toFixed(2);
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO purchase_orders (id, workspace_id, po_number, vendor_id, warehouse_id, order_date, expected_date, total_amount, status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?, ?, ?)`
    ).run(id, wsId, poNum, vendorId, warehouseId, now.slice(0, 10), expectedDate || now.slice(0, 10), total, notes || '', req.authUser!.name, now, now);
    db.prepare(
      `INSERT INTO purchase_order_items (id, workspace_id, purchase_order_id, product_id, quantity, received_quantity, unit_cost, line_total)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(`poi_${crypto.randomUUID().slice(0, 10)}`, wsId, id, productId, Number(quantity), new Decimal(unitCost).toFixed(2), total);
    const payload = { po_id: id, po_number: poNum, vendor_id: vendorId, total_amount: total };
    db.prepare(
      `INSERT INTO approvals (id, workspace_id, action_type, entity_type, entity_id, title, reason, business_impact, risk_level, payload_json, payload_hash, evidence_json, status, requested_by, expires_at, created_at)
       VALUES (?, ?, 'issue_purchase_order', 'purchase_order', ?, ?, 'Purchase Order Execution Gate requires manager/owner approval.', ?, 'medium', ?, ?, '[]', 'pending', ?, ?, ?)`
    ).run(`apr_${crypto.randomUUID().slice(0, 10)}`, wsId, id, `Approve Purchase Order ${poNum} (₹${total})`, `Issues PO for ${quantity} units.`, JSON.stringify(payload), crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'), req.authUser!.name, new Date(Date.now() + 72 * 3600000).toISOString(), now);
  });
  tx();
  res.status(201).json({ purchaseOrder: db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id) });
});

businessRouter.post('/purchase-orders/:id/receive', requireAuth, requirePermission('inventory:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId) as
      | { id: string; po_number: string; warehouse_id: string; status: string }
      | undefined;
    if (!po) throw new Error('Purchase order not found');
    if (po.status === 'received' || po.status === 'cancelled') throw new Error(`Cannot receive goods for PO in "${po.status}" state`);
    const items = db.prepare('SELECT * FROM purchase_order_items WHERE purchase_order_id = ? AND workspace_id = ?').all(po.id, wsId) as Array<{
      id: string;
      product_id: string;
      quantity: number;
      received_quantity: number;
    }>;
    for (const it of items) {
      const rem = it.quantity - it.received_quantity;
      if (rem <= 0) continue;
      db.prepare('UPDATE purchase_order_items SET received_quantity = quantity WHERE id = ?').run(it.id);
      db.prepare('UPDATE inventory SET on_hand = on_hand + ?, updated_at = ? WHERE workspace_id = ? AND product_id = ? AND warehouse_id = ?').run(rem, now, wsId, it.product_id, po.warehouse_id);
      db.prepare(
        `INSERT INTO inventory_movements (id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, 'goods_receipt', ?, 'purchase_order', ?, ?, ?, ?)`
      ).run(`mov_${crypto.randomUUID().slice(0, 10)}`, wsId, it.product_id, po.warehouse_id, rem, po.id, `Received against ${po.po_number}`, req.authUser!.name, now);
    }
    db.prepare(`UPDATE purchase_orders SET status = 'received', updated_at = ? WHERE id = ?`).run(now, po.id);
    recordAuditLog(db, {
      workspaceId: wsId,
      actor: req.authUser!.name,
      actorRole: req.authUser!.role,
      eventType: 'po_received',
      action: 'receive_goods',
      entityType: 'purchase_order',
      entityId: po.id,
      payloadSummary: `Received goods in full for ${po.po_number}`,
      outcome: 'success',
    });
  });
  try {
    tx();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Goods receipt failed' });
  }
});

// --- INVOICES ---
businessRouter.get('/invoices', requireAuth, requirePermission('invoices:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const invoices = db
    .prepare(
      `SELECT i.*, c.name as customer_name, c.city as customer_city, c.gstin as customer_gstin
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.workspace_id = ? ORDER BY i.issue_date DESC`
    )
    .all(wsId);
  const items = db.prepare('SELECT * FROM invoice_items WHERE workspace_id = ?').all(wsId);
  res.json({ invoices, items });
});

businessRouter.post('/invoices/from-order/:orderId', requireAuth, requirePermission('invoices:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND workspace_id = ?').get(req.params.orderId, wsId) as
    | { id: string; order_number: string; customer_id: string; subtotal: string; tax_amount: string; total_amount: string }
    | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const existing = db.prepare('SELECT * FROM invoices WHERE order_id = ? AND workspace_id = ?').get(order.id, wsId);
  if (existing) {
    res.json({ invoice: existing });
    return;
  }
  const invId = `inv_${crypto.randomUUID().slice(0, 10)}`;
  const count = (db.prepare('SELECT COUNT(*) as c FROM invoices WHERE workspace_id = ?').get(wsId) as { c: number }).c;
  const invNum = `INV-${1001 + count}`;
  const now = new Date();
  const due = new Date(now.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  const items = db
    .prepare(
      `SELECT oi.*, p.name as product_name FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`
    )
    .all(order.id) as Array<{ product_id: string; product_name: string; quantity: number; unit_price: string; tax_rate: string; line_total: string }>;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO invoices (id, workspace_id, invoice_number, customer_id, order_id, issue_date, due_date, subtotal, tax_amount, total_amount, paid_amount, outstanding_amount, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', ?, 'issued', ?)`
    ).run(invId, wsId, invNum, order.customer_id, order.id, now.toISOString().slice(0, 10), due, order.subtotal, order.tax_amount, order.total_amount, order.total_amount, now.toISOString());
    for (const it of items) {
      db.prepare(
        `INSERT INTO invoice_items (id, workspace_id, invoice_id, product_id, description, quantity, unit_price, tax_rate, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(`ii_${crypto.randomUUID().slice(0, 10)}`, wsId, invId, it.product_id, it.product_name, it.quantity, it.unit_price, it.tax_rate, it.line_total);
    }
  });
  tx();
  res.status(201).json({ invoice: db.prepare('SELECT * FROM invoices WHERE id = ?').get(invId) });
});

// --- PAYMENTS ---
businessRouter.get('/payments', requireAuth, requirePermission('payments:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const payments = db
    .prepare(
      `SELECT p.*, c.name as customer_name
       FROM payments p JOIN customers c ON c.id = p.customer_id
       WHERE p.workspace_id = ? ORDER BY p.payment_date DESC`
    )
    .all(wsId);
  const allocations = db
    .prepare(
      `SELECT pa.*, i.invoice_number
       FROM payment_allocations pa JOIN invoices i ON i.id = pa.invoice_id
       WHERE pa.workspace_id = ?`
    )
    .all(wsId);
  res.json({ payments, allocations });
});

businessRouter.post('/payments', requireAuth, requirePermission('payments:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { customerId, amount, mode, reference, invoiceId, notes } = req.body || {};
  if (!customerId || !amount || Number(amount) <= 0 || !reference) {
    res.status(400).json({ error: 'Customer, positive amount, and reference are required' });
    return;
  }

  const dup = db.prepare('SELECT id FROM payments WHERE workspace_id = ? AND reference = ?').get(wsId, String(reference));
  if (dup) {
    res.status(409).json({ error: `Duplicate payment reference "${reference}" already recorded.` });
    return;
  }

  const payId = `pay_${crypto.randomUUID().slice(0, 10)}`;
  const count = (db.prepare('SELECT COUNT(*) as c FROM payments WHERE workspace_id = ?').get(wsId) as { c: number }).c;
  const payNum = `PAY-${5001 + count}`;
  const amtDec = new Decimal(amount).toDecimalPlaces(2);
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    let unalloc = amtDec;
    let allocAmt = new Decimal(0);

    if (invoiceId) {
      const inv = db.prepare('SELECT * FROM invoices WHERE id = ? AND workspace_id = ? AND customer_id = ?').get(invoiceId, wsId, customerId) as
        | { id: string; paid_amount: string; total_amount: string; outstanding_amount: string }
        | undefined;
      if (!inv) throw new Error('Target invoice not found for this customer');
      const out = new Decimal(inv.outstanding_amount);
      allocAmt = Decimal.min(amtDec, out);
      unalloc = amtDec.minus(allocAmt);
      const newPaid = new Decimal(inv.paid_amount).plus(allocAmt).toDecimalPlaces(2);
      const newOut = new Decimal(inv.total_amount).minus(newPaid).toDecimalPlaces(2);
      const newStatus = newOut.lte(0) ? 'paid' : 'partially_paid';
      db.prepare('UPDATE invoices SET paid_amount = ?, outstanding_amount = ?, status = ? WHERE id = ?').run(
        newPaid.toFixed(2),
        newOut.toFixed(2),
        newStatus,
        inv.id
      );
    }

    db.prepare(
      `INSERT INTO payments (id, workspace_id, payment_number, customer_id, amount, unallocated_amount, payment_date, mode, reference, status, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)`
    ).run(payId, wsId, payNum, customerId, amtDec.toFixed(2), unalloc.toFixed(2), now.slice(0, 10), mode || 'NEFT', String(reference), notes || '', req.authUser!.name, now);

    if (invoiceId && allocAmt.gt(0)) {
      db.prepare(
        `INSERT INTO payment_allocations (id, workspace_id, payment_id, invoice_id, amount, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(`palc_${crypto.randomUUID().slice(0, 10)}`, wsId, payId, invoiceId, allocAmt.toFixed(2), now);
    }

    recordAuditLog(db, {
      workspaceId: wsId,
      actor: req.authUser!.name,
      actorRole: req.authUser!.role,
      eventType: 'payment_recorded',
      action: 'record_payment',
      entityType: 'payment',
      entityId: payId,
      payloadSummary: `Recorded ${payNum} ₹${amtDec.toFixed(2)} (${mode || 'NEFT'}, Ref: ${reference})`,
      outcome: 'success',
    });
  });

  try {
    tx();
    res.status(201).json({ payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(payId) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Payment failed' });
  }
});

// --- COLLECTIONS ---
businessRouter.get('/collections', requireAuth, requirePermission('collections:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const overdueInvoices = db
    .prepare(
      `SELECT i.*, c.name as customer_name, c.phone as customer_phone, c.city as customer_city
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.workspace_id = ? AND i.status IN ('overdue', 'issued', 'partially_paid') AND CAST(i.outstanding_amount AS REAL) > 0
       ORDER BY i.due_date ASC`
    )
    .all(wsId) as Array<{
    id: string;
    invoice_number: string;
    customer_id: string;
    customer_name: string;
    customer_phone: string;
    due_date: string;
    outstanding_amount: string;
    status: string;
  }>;

  const todayMs = Date.now();
  const buckets = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
  const enriched = overdueInvoices.map((inv) => {
    const daysPastDue = Math.max(0, Math.floor((todayMs - new Date(inv.due_date).getTime()) / 86400000));
    const amt = Number(inv.outstanding_amount);
    if (daysPastDue <= 30) buckets['0-30'] += amt;
    else if (daysPastDue <= 60) buckets['31-60'] += amt;
    else if (daysPastDue <= 90) buckets['61-90'] += amt;
    else buckets['90+'] += amt;
    return { ...inv, daysPastDue };
  });

  const collectionTasks = db
    .prepare(`SELECT * FROM tasks WHERE workspace_id = ? AND task_type = 'Collection Follow-up' ORDER BY created_at DESC`)
    .all(wsId);

  res.json({
    overdueInvoices: enriched.filter((i) => i.daysPastDue > 0 || i.status === 'overdue'),
    agingBuckets: Object.entries(buckets).map(([bucket, amount]) => ({ bucket, amount: Number(amount.toFixed(2)) })),
    collectionTasks,
  });
});

// --- DOCUMENTS ---
businessRouter.get('/documents', requireAuth, requirePermission('documents:read'), (req, res) => {
  const db = getDb();
  const docs = db.prepare('SELECT * FROM documents WHERE workspace_id = ? ORDER BY created_at DESC').all(req.authUser!.workspaceId);
  res.json({ documents: docs });
});

businessRouter.post('/documents/upload', requireAuth, requirePermission('documents:write'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }
    const db = getDb();
    const doc = await processUploadedDocument(db, req.authUser!, req.file, {
      associatedEntityType: req.body?.associatedEntityType,
      associatedEntityId: req.body?.associatedEntityId,
    });
    res.status(201).json({ document: doc });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Document upload failed' });
  }
});

businessRouter.patch('/documents/:id/associate', requireAuth, requirePermission('documents:write'), (req, res) => {
  const db = getDb();
  const { entityType, entityId } = req.body || {};
  db.prepare(`UPDATE documents SET associated_entity_type = ?, associated_entity_id = ? WHERE id = ? AND workspace_id = ?`).run(
    entityType || null,
    entityId || null,
    req.params.id,
    req.authUser!.workspaceId
  );
  res.json({ document: db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) });
});
