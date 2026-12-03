import type Database from 'better-sqlite3';
import Decimal from 'decimal.js';
import crypto from 'node:crypto';

export interface CreditAssessmentResult {
  assessmentId: string;
  customerId: string;
  customerName: string;
  creditLimit: string;
  existingExposure: string;
  proposedAmount: string;
  totalExposure: string;
  availableCredit: string;
  overdueAmount: string;
  maxOverdueDays: number;
  utilizationPct: string;
  status: 'within_limit' | 'approaching_limit' | 'exceeded_limit' | 'overdue_risk' | 'restricted';
  approvalRequired: boolean;
  explanation: string;
}

export function calculateCreditAssessment(
  db: Database.Database,
  workspaceId: string,
  customerId: string,
  proposedOrderAmount: string | number,
  agentRunId?: string | null,
  persist = true
): CreditAssessmentResult {
  const customer = db
    .prepare('SELECT id, name, credit_limit, status FROM customers WHERE id = ? AND workspace_id = ?')
    .get(customerId, workspaceId) as
    | { id: string; name: string; credit_limit: string; status: string }
    | undefined;

  if (!customer) {
    throw new Error(`Customer ${customerId} not found in workspace`);
  }

  const invRows = db
    .prepare(
      `SELECT outstanding_amount, due_date, status
       FROM invoices
       WHERE workspace_id = ? AND customer_id = ? AND status IN ('issued', 'partially_paid', 'overdue')`
    )
    .all(workspaceId, customerId) as Array<{ outstanding_amount: string; due_date: string; status: string }>;

  const unallocRow = db
    .prepare(
      `SELECT COALESCE(SUM(CAST(unallocated_amount AS REAL)), 0) as unalloc
       FROM payments WHERE workspace_id = ? AND customer_id = ? AND status = 'posted'`
    )
    .get(workspaceId, customerId) as { unalloc: number };

  let unpaidSum = new Decimal(0);
  let overdueSum = new Decimal(0);
  let maxOverdueDays = 0;
  const todayMs = Date.now();

  for (const inv of invRows) {
    const out = new Decimal(inv.outstanding_amount || '0');
    unpaidSum = unpaidSum.plus(out);
    const dueMs = new Date(inv.due_date).getTime();
    const diffDays = Math.floor((todayMs - dueMs) / 86400000);
    if (diffDays > 0 && out.gt(0)) {
      overdueSum = overdueSum.plus(out);
      if (diffDays > maxOverdueDays) maxOverdueDays = diffDays;
    }
  }

  const unallocDec = new Decimal(unallocRow?.unalloc || 0);
  const existingExposure = Decimal.max(0, unpaidSum.minus(unallocDec)).toDecimalPlaces(2);
  const proposedDec = new Decimal(proposedOrderAmount || 0).toDecimalPlaces(2);
  const totalExposure = existingExposure.plus(proposedDec).toDecimalPlaces(2);
  const limitDec = new Decimal(customer.credit_limit || '0').toDecimalPlaces(2);
  const availableCredit = limitDec.minus(totalExposure).toDecimalPlaces(2);
  const utilizationPct = limitDec.gt(0)
    ? totalExposure.div(limitDec).mul(100).toDecimalPlaces(1)
    : new Decimal(100);

  let status: CreditAssessmentResult['status'] = 'within_limit';
  let approvalRequired = false;
  let explanation = `Exposure ₹${totalExposure.toFixed(2)} is within ₹${limitDec.toFixed(2)} credit limit (${utilizationPct.toFixed(1)}% utilization).`;

  if (customer.status !== 'active') {
    status = 'restricted';
    approvalRequired = true;
    explanation = `Customer account status is "${customer.status}".`;
  } else if (totalExposure.gt(limitDec)) {
    status = 'exceeded_limit';
    approvalRequired = true;
    explanation = `Proposed order ₹${proposedDec.toFixed(2)} raises total exposure to ₹${totalExposure.toFixed(2)}, exceeding credit limit ₹${limitDec.toFixed(2)} by ₹${totalExposure.minus(limitDec).toFixed(2)}.`;
  } else if (maxOverdueDays > 30 && overdueSum.gt(0)) {
    status = 'overdue_risk';
    approvalRequired = true;
    explanation = `Customer has ₹${overdueSum.toFixed(2)} overdue (oldest ${maxOverdueDays} days past due > 30-day policy).`;
  } else if (utilizationPct.gte(80)) {
    status = 'approaching_limit';
    approvalRequired = false;
    explanation = `Credit utilization at ${utilizationPct.toFixed(1)}% (approaching ₹${limitDec.toFixed(2)} limit).`;
  }

  const assessmentId = `cra_${crypto.randomUUID().slice(0, 12)}`;
  if (persist) {
    db.prepare(
      `INSERT INTO credit_assessments (
        id, workspace_id, customer_id, credit_limit, existing_exposure, proposed_amount,
        total_exposure, available_credit, overdue_amount, utilization_pct, status, approval_required, explanation, agent_run_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      assessmentId,
      workspaceId,
      customerId,
      limitDec.toFixed(2),
      existingExposure.toFixed(2),
      proposedDec.toFixed(2),
      totalExposure.toFixed(2),
      availableCredit.toFixed(2),
      overdueSum.toFixed(2),
      utilizationPct.toFixed(1),
      status,
      approvalRequired ? 1 : 0,
      explanation,
      agentRunId ?? null,
      new Date().toISOString()
    );
  }

  return {
    assessmentId,
    customerId: customer.id,
    customerName: customer.name,
    creditLimit: limitDec.toFixed(2),
    existingExposure: existingExposure.toFixed(2),
    proposedAmount: proposedDec.toFixed(2),
    totalExposure: totalExposure.toFixed(2),
    availableCredit: availableCredit.toFixed(2),
    overdueAmount: overdueSum.toFixed(2),
    maxOverdueDays,
    utilizationPct: utilizationPct.toFixed(1),
    status,
    approvalRequired,
    explanation,
  };
}

export interface StockCheckLine {
  productId: string;
  productName: string;
  sku: string;
  requestedQty: number;
  preferredWarehouseId: string;
  preferredWarehouseName: string;
  onHand: number;
  reserved: number;
  available: number;
  sufficientInPreferred: boolean;
  totalAcrossWarehouses: number;
  canSplitAcrossWarehouses: boolean;
  belowReorderAfter: boolean;
  reorderThreshold: number;
  warehouseBreakdown: Array<{
    warehouseId: string;
    warehouseName: string;
    onHand: number;
    reserved: number;
    available: number;
  }>;
}

export function checkWarehouseStock(
  db: Database.Database,
  workspaceId: string,
  items: Array<{ productId: string; quantity: number }>,
  preferredWarehouseId = 'wh_pune'
): { allSufficientPreferred: boolean; anySplitPossible: boolean; lines: StockCheckLine[] } {
  const lines: StockCheckLine[] = [];
  let allSufficientPreferred = true;
  let anySplitPossible = true;

  for (const item of items) {
    const prod = db
      .prepare('SELECT id, name, sku FROM products WHERE id = ? AND workspace_id = ?')
      .get(item.productId, workspaceId) as { id: string; name: string; sku: string } | undefined;
    if (!prod) continue;

    const rows = db
      .prepare(
        `SELECT i.warehouse_id, w.name as warehouse_name, i.on_hand, i.reserved, i.reorder_threshold
         FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id
         WHERE i.workspace_id = ? AND i.product_id = ?
         ORDER BY w.is_primary DESC`
      )
      .all(workspaceId, item.productId) as Array<{
      warehouse_id: string;
      warehouse_name: string;
      on_hand: number;
      reserved: number;
      reorder_threshold: number;
    }>;

    const breakdown = rows.map((r) => ({
      warehouseId: r.warehouse_id,
      warehouseName: r.warehouse_name,
      onHand: r.on_hand,
      reserved: r.reserved,
      available: Math.max(0, r.on_hand - r.reserved),
      reorderThreshold: r.reorder_threshold,
    }));

    const pref = breakdown.find((b) => b.warehouseId === preferredWarehouseId) || breakdown[0];
    const totalAvail = breakdown.reduce((s, b) => s + b.available, 0);
    const sufficientPref = (pref?.available ?? 0) >= item.quantity;
    const splitOk = totalAvail >= item.quantity;
    if (!sufficientPref) allSufficientPreferred = false;
    if (!splitOk) anySplitPossible = false;

    const remainingAfter = (pref?.available ?? 0) - item.quantity;
    const threshold = pref?.reorderThreshold ?? 20;

    lines.push({
      productId: prod.id,
      productName: prod.name,
      sku: prod.sku,
      requestedQty: item.quantity,
      preferredWarehouseId: pref?.warehouseId ?? preferredWarehouseId,
      preferredWarehouseName: pref?.warehouseName ?? 'Primary Warehouse',
      onHand: pref?.onHand ?? 0,
      reserved: pref?.reserved ?? 0,
      available: pref?.available ?? 0,
      sufficientInPreferred: sufficientPref,
      totalAcrossWarehouses: totalAvail,
      canSplitAcrossWarehouses: !sufficientPref && splitOk,
      belowReorderAfter: remainingAfter < threshold,
      reorderThreshold: threshold,
      warehouseBreakdown: breakdown.map(({ warehouseId, warehouseName, onHand, reserved, available }) => ({
        warehouseId,
        warehouseName,
        onHand,
        reserved,
        available,
      })),
    });
  }

  return { allSufficientPreferred, anySplitPossible, lines };
}

export interface RuleEvaluationResult {
  ruleId: string;
  ruleName: string;
  category: string;
  triggered: boolean;
  actionType: string;
  reason: string;
}

export function evaluateBusinessRules(
  db: Database.Database,
  workspaceId: string,
  facts: {
    orderTotal?: number;
    creditExceeded?: boolean;
    overdueDays?: number;
    discountPct?: number;
    belowReorder?: boolean;
    poTotal?: number;
    externalMessage?: boolean;
  }
): { requiresApproval: boolean; evaluations: RuleEvaluationResult[] } {
  const rules = db
    .prepare('SELECT * FROM business_rules WHERE workspace_id = ? AND enabled = 1 ORDER BY priority ASC')
    .all(workspaceId) as Array<{
    id: string;
    name: string;
    category: string;
    condition_json: string;
    action_type: string;
  }>;

  const evaluations: RuleEvaluationResult[] = [];
  let requiresApproval = false;

  for (const r of rules) {
    const cond = JSON.parse(r.condition_json || '{}') as { field?: string; operator?: string; value?: unknown };
    let triggered = false;
    let reason = 'Condition not met';

    const val = (facts as Record<string, unknown>)[
      cond.field === 'order_total'
        ? 'orderTotal'
        : cond.field === 'credit_exceeded'
        ? 'creditExceeded'
        : cond.field === 'overdue_days'
        ? 'overdueDays'
        : cond.field === 'discount_pct'
        ? 'discountPct'
        : cond.field === 'below_reorder'
        ? 'belowReorder'
        : cond.field === 'po_total'
        ? 'poTotal'
        : cond.field === 'external_message'
        ? 'externalMessage'
        : ''
    ];

    if (val !== undefined) {
      if (cond.operator === 'gt' && typeof val === 'number' && typeof cond.value === 'number') {
        triggered = val > cond.value;
        reason = triggered ? `${cond.field} (${val}) > threshold (${cond.value})` : `${cond.field} (${val}) <= ${cond.value}`;
      } else if (cond.operator === 'eq') {
        triggered = val === cond.value;
        reason = triggered ? `${cond.field} matched (${String(cond.value)})` : `${cond.field} is ${String(val)}`;
      }
    }

    if (triggered && r.action_type === 'require_approval') {
      requiresApproval = true;
    }

    evaluations.push({
      ruleId: r.id,
      ruleName: r.name,
      category: r.category,
      triggered,
      actionType: r.action_type,
      reason,
    });
  }

  return { requiresApproval, evaluations };
}

export function computeDashboardMetrics(db: Database.Database, workspaceId: string) {
  const salesRow = db
    .prepare(
      `SELECT COALESCE(SUM(CAST(total_amount AS REAL)), 0) as total_sales,
              COUNT(*) as total_orders
       FROM orders WHERE workspace_id = ? AND status != 'cancelled'`
    )
    .get(workspaceId) as { total_sales: number; total_orders: number };

  const monthPrefix = new Date().toISOString().slice(0, 7);
  const monthRow = db
    .prepare(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(CAST(total_amount AS REAL)), 0) as val
       FROM orders WHERE workspace_id = ? AND order_date >= ? AND status != 'cancelled'`
    )
    .get(workspaceId, `${monthPrefix}-01`) as { cnt: number; val: number };

  const pendingOrdersRow = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM orders WHERE workspace_id = ? AND status IN ('draft', 'pending_approval', 'confirmed', 'processing')`
    )
    .get(workspaceId) as { cnt: number };

  const receivablesRow = db
    .prepare(
      `SELECT COALESCE(SUM(CAST(outstanding_amount AS REAL)), 0) as outstanding
       FROM invoices WHERE workspace_id = ? AND status IN ('issued', 'partially_paid', 'overdue')`
    )
    .get(workspaceId) as { outstanding: number };

  const overdueRow = db
    .prepare(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(CAST(outstanding_amount AS REAL)), 0) as overdue_amt
       FROM invoices WHERE workspace_id = ? AND status = 'overdue'`
    )
    .get(workspaceId) as { cnt: number; overdue_amt: number };

  const invValRow = db
    .prepare(
      `SELECT COALESCE(SUM(i.on_hand * CAST(p.cost_price AS REAL)), 0) as val
       FROM inventory i JOIN products p ON p.id = i.product_id
       WHERE i.workspace_id = ?`
    )
    .get(workspaceId) as { val: number };

  const lowStockRow = db
    .prepare(
      `SELECT COUNT(*) as cnt
       FROM inventory
       WHERE workspace_id = ? AND (on_hand - reserved) < reorder_threshold`
    )
    .get(workspaceId) as { cnt: number };

  const pendingAprRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM approvals WHERE workspace_id = ? AND status = 'pending'`)
    .get(workspaceId) as { cnt: number };

  // Sales trend grouped by week/month from actual DB orders
  const salesTrend = db
    .prepare(
      `SELECT substr(order_date, 1, 7) as month,
              ROUND(SUM(CAST(total_amount AS REAL)), 2) as revenue,
              COUNT(*) as orders
       FROM orders
       WHERE workspace_id = ? AND status != 'cancelled'
       GROUP BY substr(order_date, 1, 7)
       ORDER BY month ASC`
    )
    .all(workspaceId) as Array<{ month: string; revenue: number; orders: number }>;

  const orderStatusDist = db
    .prepare(
      `SELECT status, COUNT(*) as count
       FROM orders WHERE workspace_id = ?
       GROUP BY status`
    )
    .all(workspaceId) as Array<{ status: string; count: number }>;

  const topProducts = db
    .prepare(
      `SELECT p.name, p.sku, ROUND(SUM(CAST(oi.line_total AS REAL)), 2) as revenue, SUM(oi.quantity) as units
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
       JOIN orders o ON o.id = oi.order_id
       WHERE oi.workspace_id = ? AND o.status != 'cancelled'
       GROUP BY p.id
       ORDER BY revenue DESC
       LIMIT 6`
    )
    .all(workspaceId) as Array<{ name: string; sku: string; revenue: number; units: number }>;

  const topCustomers = db
    .prepare(
      `SELECT c.id, c.name, c.city, ROUND(SUM(CAST(o.total_amount AS REAL)), 2) as revenue, COUNT(o.id) as orders
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.workspace_id = ? AND o.status != 'cancelled'
       GROUP BY c.id
       ORDER BY revenue DESC
       LIMIT 6`
    )
    .all(workspaceId) as Array<{ id: string; name: string; city: string; revenue: number; orders: number }>;

  const inventoryHealth = db
    .prepare(
      `SELECT
         SUM(CASE WHEN (on_hand - reserved) <= 0 THEN 1 ELSE 0 END) as out_of_stock,
         SUM(CASE WHEN (on_hand - reserved) > 0 AND (on_hand - reserved) < reorder_threshold THEN 1 ELSE 0 END) as low_stock,
         SUM(CASE WHEN (on_hand - reserved) >= reorder_threshold THEN 1 ELSE 0 END) as healthy
       FROM inventory WHERE workspace_id = ?`
    )
    .get(workspaceId) as { out_of_stock: number; low_stock: number; healthy: number };

  const recentRuns = db
    .prepare(
      `SELECT id, request_text, workflow_type, status, duration_ms, tools_count, created_at
       FROM agent_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 6`
    )
    .all(workspaceId);

  return {
    kpis: {
      totalSales: Number(salesRow.total_sales.toFixed(2)),
      ordersThisMonth: monthRow.cnt,
      pendingOrders: pendingOrdersRow.cnt,
      outstandingReceivables: Number(receivablesRow.outstanding.toFixed(2)),
      overdueInvoicesCount: overdueRow.cnt,
      overdueInvoicesAmount: Number(overdueRow.overdue_amt.toFixed(2)),
      inventoryValue: Number(invValRow.val.toFixed(2)),
      lowStockItems: lowStockRow.cnt,
      pendingApprovals: pendingAprRow.cnt,
    },
    charts: {
      salesTrend,
      orderStatusDist,
      topProducts,
      topCustomers,
      inventoryHealth,
    },
    recentRuns,
  };
}

export function generateGroundedInsights(db: Database.Database, workspaceId: string) {
  const insights: Array<{
    id: string;
    severity: 'critical' | 'warning' | 'info' | 'positive';
    title: string;
    detail: string;
    actionLabel: string;
    targetView: string;
  }> = [];

  const overdueCusts = db
    .prepare(
      `SELECT c.name, COUNT(i.id) as inv_count, ROUND(SUM(CAST(i.outstanding_amount AS REAL)), 2) as total_overdue
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.workspace_id = ? AND i.status = 'overdue'
       GROUP BY c.id
       ORDER BY total_overdue DESC`
    )
    .all(workspaceId) as Array<{ name: string; inv_count: number; total_overdue: number }>;

  if (overdueCusts.length > 0) {
    const names = overdueCusts.slice(0, 3).map((c) => c.name).join(', ');
    const sum = overdueCusts.reduce((s, c) => s + c.total_overdue, 0);
    insights.push({
      id: 'ins_overdue',
      severity: 'critical',
      title: `${overdueCusts.length} customers have overdue invoices totaling ₹${sum.toLocaleString('en-IN')}`,
      detail: `Priority accounts: ${names}. Use Collections AI to prepare follow-up drafts.`,
      actionLabel: 'Open Collections',
      targetView: 'collections',
    });
  }

  const lowStockProds = db
    .prepare(
      `SELECT p.name, w.name as warehouse_name, (i.on_hand - i.reserved) as available, i.reorder_threshold
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       JOIN warehouses w ON w.id = i.warehouse_id
       WHERE i.workspace_id = ? AND (i.on_hand - i.reserved) < i.reorder_threshold
       ORDER BY (i.on_hand - i.reserved) ASC LIMIT 4`
    )
    .all(workspaceId) as Array<{ name: string; warehouse_name: string; available: number; reorder_threshold: number }>;

  if (lowStockProds.length > 0) {
    const first = lowStockProds[0];
    insights.push({
      id: 'ins_stock',
      severity: 'warning',
      title: `${lowStockProds.length} SKU-warehouse rows are below reorder threshold`,
      detail: `${first.name} at ${first.warehouse_name} has ${first.available} available (threshold ${first.reorder_threshold}).`,
      actionLabel: 'Review Inventory',
      targetView: 'inventory',
    });
  }

  const nearLimit = db
    .prepare(
      `SELECT c.name, CAST(c.credit_limit AS REAL) as lim,
              COALESCE((SELECT SUM(CAST(outstanding_amount AS REAL)) FROM invoices i WHERE i.customer_id = c.id AND i.status IN ('issued','partially_paid','overdue')), 0) as exposure
       FROM customers c
       WHERE c.workspace_id = ?`
    )
    .all(workspaceId) as Array<{ name: string; lim: number; exposure: number }>;

  const highUtil = nearLimit.filter((c) => c.lim > 0 && c.exposure / c.lim >= 0.8);
  if (highUtil.length > 0) {
    const top = highUtil[0];
    const pct = ((top.exposure / top.lim) * 100).toFixed(0);
    insights.push({
      id: 'ins_credit',
      severity: 'warning',
      title: `${top.name} is at ${pct}% credit limit utilization`,
      detail: `Current exposure ₹${top.exposure.toLocaleString('en-IN')} against ₹${top.lim.toLocaleString('en-IN')} limit.`,
      actionLabel: 'Inspect Customer',
      targetView: 'customers',
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  const delayedPos = db
    .prepare(
      `SELECT po.po_number, v.name as vendor_name, po.expected_date
       FROM purchase_orders po JOIN vendors v ON v.id = po.vendor_id
       WHERE po.workspace_id = ? AND po.status IN ('issued', 'partially_received') AND po.expected_date < ?`
    )
    .all(workspaceId, today) as Array<{ po_number: string; vendor_name: string; expected_date: string }>;

  if (delayedPos.length > 0) {
    insights.push({
      id: 'ins_po',
      severity: 'warning',
      title: `${delayedPos.length} vendor purchase order(s) delayed past expected arrival`,
      detail: `${delayedPos[0].po_number} (${delayedPos[0].vendor_name}) was expected on ${delayedPos[0].expected_date}.`,
      actionLabel: 'View Purchase Orders',
      targetView: 'purchase_orders',
    });
  }

  return insights;
}
