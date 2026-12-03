import type Database from 'better-sqlite3';
import { z } from 'zod';
import crypto from 'node:crypto';
import Decimal from 'decimal.js';
import { hasPermission, type AuthUser, type AutonomyLevel } from '../types.ts';
import { calculateCreditAssessment, checkWarehouseStock, evaluateBusinessRules } from './engines.ts';
import { recordAuditLog, redactSensitiveText } from './guardrails.ts';
import { SIEService } from './sie.ts';
import { draftCollectionMessage, isGroqConfigured, resolveGroqTextModel } from './groq.ts';

export interface ToolContext {
  db: Database.Database;
  user: AuthUser;
  agentRunId: string;
}

export interface RegisteredTool<TInput = Record<string, unknown>> {
  name: string;
  category: string;
  description: string;
  requiredPermission: string;
  riskLevel: AutonomyLevel;
  requiresApproval: boolean;
  timeoutMs: number;
  retryLimit: number;
  inputSchema: z.ZodType<TInput>;
  execute: (ctx: ToolContext, input: TInput) => Promise<Record<string, unknown>>;
}

export const TOOL_REGISTRY: Record<string, RegisteredTool<any>> = {
  search_customer: {
    name: 'search_customer',
    category: 'Customer',
    description: 'Search customers via Superlinked SIE hybrid retrieval + reranking and verify against SQLite.',
    requiredPermission: 'customers:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 8000,
    retryLimit: 1,
    inputSchema: z.object({ query: z.string().min(1) }),
    execute: async (ctx, input) => {
      const sie = new SIEService(ctx.db, ctx.user.workspaceId);
      const retrieved = await sie.retrieve({
        query: input.query,
        entityTypes: ['customer'],
        limit: 5,
        agentRunId: ctx.agentRunId,
        workflow: 'customer_resolution',
      });
      const reranked = await sie.rerank({
        query: input.query,
        candidates: retrieved.candidates,
        agentRunId: ctx.agentRunId,
        workflow: 'customer_resolution',
      });
      const ids = reranked.candidates.map((c) => c.id);
      const records = ids.map((id) =>
        ctx.db.prepare('SELECT id, code, name, city, phone, credit_limit, status, risk_level FROM customers WHERE id = ? AND workspace_id = ?').get(id, ctx.user.workspaceId)
      ).filter(Boolean);
      return {
        candidates: reranked.candidates,
        records,
        sieMode: reranked.mode,
      };
    },
  },

  retrieve_customer_history: {
    name: 'retrieve_customer_history',
    category: 'Customer',
    description: 'Retrieve customer notes, preferences, and recent orders from authoritative database.',
    requiredPermission: 'customers:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 5000,
    retryLimit: 1,
    inputSchema: z.object({ customerId: z.string().min(1) }),
    execute: async (ctx, input) => {
      const customer = ctx.db
        .prepare('SELECT * FROM customers WHERE id = ? AND workspace_id = ?')
        .get(input.customerId, ctx.user.workspaceId);
      const notes = ctx.db
        .prepare('SELECT * FROM customer_notes WHERE customer_id = ? AND workspace_id = ? ORDER BY created_at DESC')
        .all(input.customerId, ctx.user.workspaceId);
      const recentOrders = ctx.db
        .prepare('SELECT id, order_number, order_date, total_amount, status, warehouse_id FROM orders WHERE customer_id = ? AND workspace_id = ? ORDER BY order_date DESC LIMIT 5')
        .all(input.customerId, ctx.user.workspaceId);
      let lastOrderItems: unknown[] = [];
      if (recentOrders.length > 0) {
        const lastId = (recentOrders[0] as { id: string }).id;
        lastOrderItems = ctx.db
          .prepare(
            `SELECT oi.product_id, p.name as product_name, p.sku, p.unit, oi.quantity, oi.unit_price
             FROM order_items oi JOIN products p ON p.id = oi.product_id
             WHERE oi.order_id = ? AND oi.workspace_id = ?`
          )
          .all(lastId, ctx.user.workspaceId);
      }
      return { customer, notes, recentOrders, lastOrderItems };
    },
  },

  search_products: {
    name: 'search_products',
    category: 'Product',
    description: 'Match product queries and multilingual aliases via SIE retrieval + reranking and verify against catalogue.',
    requiredPermission: 'products:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 8000,
    retryLimit: 1,
    inputSchema: z.object({ query: z.string().min(1) }),
    execute: async (ctx, input) => {
      const sie = new SIEService(ctx.db, ctx.user.workspaceId);
      const retrieved = await sie.retrieve({
        query: input.query,
        entityTypes: ['product'],
        limit: 6,
        agentRunId: ctx.agentRunId,
        workflow: 'product_resolution',
      });
      const reranked = await sie.rerank({
        query: input.query,
        candidates: retrieved.candidates,
        agentRunId: ctx.agentRunId,
        workflow: 'product_resolution',
      });
      const products = reranked.candidates
        .map((c) => {
          const row = ctx.db
            .prepare('SELECT id, sku, name, category, unit, unit_price, tax_rate, status FROM products WHERE id = ? AND workspace_id = ?')
            .get(c.id, ctx.user.workspaceId) as Record<string, unknown> | undefined;
          return row ? { ...row, rerankScore: c.rerankScore, matchedAliases: c.matchedAliases } : null;
        })
        .filter(Boolean);
      return { candidates: reranked.candidates, products, sieMode: reranked.mode };
    },
  },

  check_stock: {
    name: 'check_stock',
    category: 'Inventory',
    description: 'Deterministically verify On Hand - Reserved = Available stock across workspace warehouses.',
    requiredPermission: 'inventory:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 5000,
    retryLimit: 1,
    inputSchema: z.object({
      items: z.array(z.object({ productId: z.string(), quantity: z.number().int().positive() })),
      preferredWarehouseId: z.string().optional(),
    }),
    execute: async (ctx, input) => {
      return checkWarehouseStock(ctx.db, ctx.user.workspaceId, input.items, input.preferredWarehouseId || 'wh_pune');
    },
  },

  assess_credit: {
    name: 'assess_credit',
    category: 'Credit',
    description: 'Deterministically compute customer credit exposure, overdue balance, and policy status.',
    requiredPermission: 'customers:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 5000,
    retryLimit: 1,
    inputSchema: z.object({
      customerId: z.string().min(1),
      proposedOrderAmount: z.number().nonnegative(),
    }),
    execute: async (ctx, input) => {
      return calculateCreditAssessment(
        ctx.db,
        ctx.user.workspaceId,
        input.customerId,
        input.proposedOrderAmount,
        ctx.agentRunId,
        true
      ) as unknown as Record<string, unknown>;
    },
  },

  evaluate_rules: {
    name: 'evaluate_rules',
    category: 'Business Rules',
    description: 'Evaluate workspace deterministic business rules against transaction parameters.',
    requiredPermission: 'rules:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 4000,
    retryLimit: 1,
    inputSchema: z.object({
      orderTotal: z.number().optional(),
      creditExceeded: z.boolean().optional(),
      overdueDays: z.number().optional(),
      discountPct: z.number().optional(),
      belowReorder: z.boolean().optional(),
      poTotal: z.number().optional(),
      externalMessage: z.boolean().optional(),
    }),
    execute: async (ctx, input) => {
      return evaluateBusinessRules(ctx.db, ctx.user.workspaceId, input);
    },
  },

  create_draft_order: {
    name: 'create_draft_order',
    category: 'Order',
    description: 'Persist an order draft in SQLite with authoritative pricing and tax calculations.',
    requiredPermission: 'orders:write',
    riskLevel: 'L1',
    requiresApproval: false,
    timeoutMs: 6000,
    retryLimit: 0,
    inputSchema: z.object({
      customerId: z.string().min(1),
      warehouseId: z.string().min(1),
      deliveryDate: z.string().min(1),
      discountPct: z.number().min(0).max(50).default(0),
      notes: z.string().default(''),
      idempotencyKey: z.string().min(1),
      items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().positive() })).min(1),
    }),
    execute: async (ctx, input) => {
      const existing = ctx.db
        .prepare('SELECT * FROM orders WHERE workspace_id = ? AND idempotency_key = ?')
        .get(ctx.user.workspaceId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        return { order: existing, deduplicated: true };
      }

      const now = new Date().toISOString();
      const orderId = `ord_${crypto.randomUUID().slice(0, 10)}`;
      const countRow = ctx.db.prepare('SELECT COUNT(*) as c FROM orders WHERE workspace_id = ?').get(ctx.user.workspaceId) as { c: number };
      const orderNumber = `ORD-${2001 + countRow.c}`;

      let subtotal = new Decimal(0);
      let discountTotal = new Decimal(0);
      let taxTotal = new Decimal(0);
      const preparedItems: Array<{
        id: string;
        productId: string;
        quantity: number;
        unitPrice: string;
        discountPct: string;
        taxRate: string;
        lineTotal: string;
      }> = [];

      for (const item of input.items) {
        const prod = ctx.db
          .prepare('SELECT id, unit_price, tax_rate FROM products WHERE id = ? AND workspace_id = ?')
          .get(item.productId, ctx.user.workspaceId) as { id: string; unit_price: string; tax_rate: string } | undefined;
        if (!prod) throw new Error(`Product ${item.productId} not found`);

        const up = new Decimal(prod.unit_price);
        const qty = new Decimal(item.quantity);
        const rawSub = up.mul(qty);
        const disc = rawSub.mul(input.discountPct).div(100);
        const taxable = rawSub.minus(disc);
        const tax = taxable.mul(new Decimal(prod.tax_rate)).div(100);
        const lineTotal = taxable.plus(tax).toDecimalPlaces(2);

        subtotal = subtotal.plus(rawSub);
        discountTotal = discountTotal.plus(disc);
        taxTotal = taxTotal.plus(tax);

        preparedItems.push({
          id: `oi_${crypto.randomUUID().slice(0, 10)}`,
          productId: prod.id,
          quantity: item.quantity,
          unitPrice: prod.unit_price,
          discountPct: input.discountPct.toFixed(2),
          taxRate: prod.tax_rate,
          lineTotal: lineTotal.toFixed(2),
        });
      }

      const totalAmount = subtotal.minus(discountTotal).plus(taxTotal).toDecimalPlaces(2);

      const tx = ctx.db.transaction(() => {
        ctx.db
          .prepare(
            `INSERT INTO orders (
              id, workspace_id, order_number, customer_id, warehouse_id, order_date, delivery_date,
              subtotal, discount_amount, tax_amount, total_amount, status, notes, created_by, agent_run_id, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            orderId,
            ctx.user.workspaceId,
            orderNumber,
            input.customerId,
            input.warehouseId,
            now.slice(0, 10),
            input.deliveryDate,
            subtotal.toDecimalPlaces(2).toFixed(2),
            discountTotal.toDecimalPlaces(2).toFixed(2),
            taxTotal.toDecimalPlaces(2).toFixed(2),
            totalAmount.toFixed(2),
            input.notes,
            ctx.user.name,
            ctx.agentRunId,
            input.idempotencyKey,
            now,
            now
          );

        for (const pi of preparedItems) {
          ctx.db
            .prepare(
              `INSERT INTO order_items (id, workspace_id, order_id, product_id, quantity, unit_price, discount_pct, tax_rate, line_total)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(pi.id, ctx.user.workspaceId, orderId, pi.productId, pi.quantity, pi.unitPrice, pi.discountPct, pi.taxRate, pi.lineTotal);
        }
      });
      tx();

      const order = ctx.db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown>;
      return { order, items: preparedItems };
    },
  },

  compare_vendors: {
    name: 'compare_vendors',
    category: 'Vendor',
    description: 'Compare vendors for a product across unit cost, lead time, reliability score, and payment terms.',
    requiredPermission: 'vendors:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 5000,
    retryLimit: 1,
    inputSchema: z.object({ productId: z.string().min(1) }),
    execute: async (ctx, input) => {
      const offers = ctx.db
        .prepare(
          `SELECT vp.*, v.name as vendor_name, v.city, v.payment_terms, v.reliability_score, p.name as product_name, p.sku
           FROM vendor_products vp
           JOIN vendors v ON v.id = vp.vendor_id
           JOIN products p ON p.id = vp.product_id
           WHERE vp.workspace_id = ? AND vp.product_id = ?
           ORDER BY CAST(vp.unit_cost AS REAL) ASC, vp.lead_time_days ASC`
        )
        .all(ctx.user.workspaceId, input.productId);
      return { offers };
    },
  },

  create_draft_purchase_order: {
    name: 'create_draft_purchase_order',
    category: 'Purchase Order',
    description: 'Create a persisted draft purchase order for vendor replenishment.',
    requiredPermission: 'purchase_orders:write',
    riskLevel: 'L1',
    requiresApproval: false,
    timeoutMs: 6000,
    retryLimit: 0,
    inputSchema: z.object({
      vendorId: z.string().min(1),
      warehouseId: z.string().min(1),
      expectedDate: z.string().min(1),
      notes: z.string().default(''),
      items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().positive(), unitCost: z.string() })).min(1),
    }),
    execute: async (ctx, input) => {
      const now = new Date().toISOString();
      const poId = `po_${crypto.randomUUID().slice(0, 10)}`;
      const countRow = ctx.db.prepare('SELECT COUNT(*) as c FROM purchase_orders WHERE workspace_id = ?').get(ctx.user.workspaceId) as { c: number };
      const poNumber = `PO-${3001 + countRow.c}`;
      let total = new Decimal(0);
      for (const it of input.items) {
        total = total.plus(new Decimal(it.unitCost).mul(it.quantity));
      }
      const totalStr = total.toDecimalPlaces(2).toFixed(2);
      const tx = ctx.db.transaction(() => {
        ctx.db
          .prepare(
            `INSERT INTO purchase_orders (id, workspace_id, po_number, vendor_id, warehouse_id, order_date, expected_date, total_amount, status, notes, created_by, agent_run_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`
          )
          .run(poId, ctx.user.workspaceId, poNumber, input.vendorId, input.warehouseId, now.slice(0, 10), input.expectedDate, totalStr, input.notes, ctx.user.name, ctx.agentRunId, now, now);

        for (const it of input.items) {
          const lineTot = new Decimal(it.unitCost).mul(it.quantity).toDecimalPlaces(2).toFixed(2);
          ctx.db
            .prepare(
              `INSERT INTO purchase_order_items (id, workspace_id, purchase_order_id, product_id, quantity, received_quantity, unit_cost, line_total)
               VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
            )
            .run(`poi_${crypto.randomUUID().slice(0, 10)}`, ctx.user.workspaceId, poId, it.productId, it.quantity, it.unitCost, lineTot);
        }
      });
      tx();
      return { purchaseOrder: ctx.db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId) };
    },
  },

  retrieve_overdue_invoices: {
    name: 'retrieve_overdue_invoices',
    category: 'Collections',
    description: 'Retrieve overdue invoices and aging details for a customer or workspace.',
    requiredPermission: 'collections:read',
    riskLevel: 'L0',
    requiresApproval: false,
    timeoutMs: 5000,
    retryLimit: 1,
    inputSchema: z.object({ customerId: z.string().optional() }),
    execute: async (ctx, input) => {
      const rows = input.customerId
        ? ctx.db
            .prepare(
              `SELECT i.*, c.name as customer_name, c.phone
               FROM invoices i JOIN customers c ON c.id = i.customer_id
               WHERE i.workspace_id = ? AND i.customer_id = ? AND i.status IN ('overdue', 'issued', 'partially_paid') AND CAST(i.outstanding_amount AS REAL) > 0
               ORDER BY i.due_date ASC`
            )
            .all(ctx.user.workspaceId, input.customerId)
        : ctx.db
            .prepare(
              `SELECT i.*, c.name as customer_name, c.phone
               FROM invoices i JOIN customers c ON c.id = i.customer_id
               WHERE i.workspace_id = ? AND i.status = 'overdue'
               ORDER BY i.due_date ASC`
            )
            .all(ctx.user.workspaceId);
      return { invoices: rows };
    },
  },

  draft_collection_message: {
    name: 'draft_collection_message',
    category: 'Collections',
    description: 'Generate a polite payment reminder draft for overdue invoices (never sends automatically).',
    requiredPermission: 'collections:write',
    riskLevel: 'L1',
    requiresApproval: false,
    timeoutMs: 8000,
    retryLimit: 1,
    inputSchema: z.object({
      customerName: z.string(),
      overdueTotal: z.string(),
      invoiceNumbers: z.array(z.string()),
      maxDaysOverdue: z.number(),
      language: z.enum(['en', 'hi', 'hinglish']).default('hinglish'),
    }),
    execute: async (ctx, input) => {
      let draft = '';
      if (isGroqConfigured()) {
        const model = resolveGroqTextModel(ctx.db, ctx.user.workspaceId);
        draft = await draftCollectionMessage(input, model);
      } else {
        draft = `[Demo Draft — Simulated Communication] Namaste ${input.customerName}, gentle reminder from Shree Ganesh Distributors regarding overdue invoices (${input.invoiceNumbers.join(', ')}) totaling ₹${input.overdueTotal} (${input.maxDaysOverdue} days past due). Please share payment schedule at your earliest convenience.`;
      }
      return {
        draftMessage: draft,
        isSimulatedDemoDraft: true,
        requiresApprovalBeforeSend: true,
      };
    },
  },

  request_approval: {
    name: 'request_approval',
    category: 'Workflow',
    description: 'Create a payload-bound human approval request in the Approvals queue.',
    requiredPermission: 'approvals:read',
    riskLevel: 'L1',
    requiresApproval: false,
    timeoutMs: 4000,
    retryLimit: 0,
    inputSchema: z.object({
      actionType: z.string(),
      entityType: z.string(),
      entityId: z.string().nullable(),
      title: z.string(),
      reason: z.string(),
      businessImpact: z.string(),
      riskLevel: z.enum(['low', 'medium', 'high', 'critical']),
      payload: z.record(z.string(), z.unknown()),
      evidence: z.array(z.record(z.string(), z.unknown())).default([]),
    }),
    execute: async (ctx, input) => {
      const id = `apr_${crypto.randomUUID().slice(0, 10)}`;
      const payloadStr = JSON.stringify(input.payload);
      const payloadHash = crypto.createHash('sha256').update(payloadStr).digest('hex');
      const now = new Date();
      const expires = new Date(now.getTime() + 72 * 3600 * 1000).toISOString();

      ctx.db
        .prepare(
          `INSERT INTO approvals (
            id, workspace_id, agent_run_id, action_type, entity_type, entity_id, title, reason,
            business_impact, risk_level, payload_json, payload_hash, evidence_json, status, requested_by, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        )
        .run(
          id,
          ctx.user.workspaceId,
          ctx.agentRunId,
          input.actionType,
          input.entityType,
          input.entityId,
          input.title,
          input.reason,
          input.businessImpact,
          input.riskLevel,
          payloadStr,
          payloadHash,
          JSON.stringify(input.evidence),
          ctx.user.name,
          expires,
          now.toISOString()
        );

      // Update entity status if order or PO
      if (input.entityType === 'order' && input.entityId) {
        ctx.db.prepare(`UPDATE orders SET status = 'pending_approval', updated_at = ? WHERE id = ? AND workspace_id = ?`).run(now.toISOString(), input.entityId, ctx.user.workspaceId);
      } else if (input.entityType === 'purchase_order' && input.entityId) {
        ctx.db.prepare(`UPDATE purchase_orders SET status = 'pending_approval', updated_at = ? WHERE id = ? AND workspace_id = ?`).run(now.toISOString(), input.entityId, ctx.user.workspaceId);
      }

      ctx.db
        .prepare(
          `INSERT INTO notifications (id, workspace_id, title, message, priority, category, related_entity_type, related_entity_id, action_view, is_read, created_at)
           VALUES (?, ?, ?, ?, ?, 'approval', ?, ?, 'approvals', 0, ?)`
        )
        .run(`not_${crypto.randomUUID().slice(0, 10)}`, ctx.user.workspaceId, input.title, input.reason, input.riskLevel === 'high' || input.riskLevel === 'critical' ? 'high' : 'medium', input.entityType, input.entityId, now.toISOString());

      return { approvalId: id, payloadHash, status: 'pending' };
    },
  },
};

export async function invokeRegisteredTool<TInput>(
  ctx: ToolContext,
  toolName: string,
  rawInput: TInput,
  idempotencyKey?: string
): Promise<Record<string, unknown>> {
  const tool = TOOL_REGISTRY[toolName];
  if (!tool) {
    throw new Error(`Tool "${toolName}" is not registered in VyaparFlow ToolRegistry`);
  }

  if (!hasPermission(ctx.user, tool.requiredPermission)) {
    throw new Error(`Permission denied for tool "${toolName}": requires "${tool.requiredPermission}"`);
  }

  const parsed = tool.inputSchema.parse(rawInput);
  const start = Date.now();
  let status: 'success' | 'failed' = 'success';
  let output: Record<string, unknown> = {};

  try {
    output = await tool.execute(ctx, parsed);
  } catch (err) {
    status = 'failed';
    const msg = err instanceof Error ? err.message : 'Tool execution error';
    ctx.db
      .prepare(
        `INSERT INTO agent_tool_executions (id, workspace_id, agent_run_id, tool_name, risk_level, status, input_redacted_json, output_redacted_json, duration_ms, idempotency_key, created_at)
         VALUES (?, ?, ?, ?, ?, 'failed', ?, ?, ?, ?, ?)`
      )
      .run(
        `tex_${crypto.randomUUID().slice(0, 10)}`,
        ctx.user.workspaceId,
        ctx.agentRunId,
        toolName,
        tool.riskLevel,
        redactSensitiveText(JSON.stringify(parsed)).slice(0, 1000),
        JSON.stringify({ error: msg }),
        Date.now() - start,
        idempotencyKey ?? null,
        new Date().toISOString()
      );
    throw err;
  }

  const durationMs = Math.max(1, Date.now() - start);
  ctx.db
    .prepare(
      `INSERT INTO agent_tool_executions (id, workspace_id, agent_run_id, tool_name, risk_level, status, input_redacted_json, output_redacted_json, duration_ms, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      `tex_${crypto.randomUUID().slice(0, 10)}`,
      ctx.user.workspaceId,
      ctx.agentRunId,
      toolName,
      tool.riskLevel,
      status,
      redactSensitiveText(JSON.stringify(parsed)).slice(0, 1000),
      redactSensitiveText(JSON.stringify(output)).slice(0, 1200),
      durationMs,
      idempotencyKey ?? null,
      new Date().toISOString()
    );

  recordAuditLog(ctx.db, {
    workspaceId: ctx.user.workspaceId,
    actor: ctx.user.name,
    actorRole: ctx.user.role,
    eventType: 'tool_executed',
    action: toolName,
    entityType: tool.category.toLowerCase(),
    agentRunId: ctx.agentRunId,
    toolName,
    payloadSummary: redactSensitiveText(JSON.stringify(parsed)).slice(0, 300),
    outcome: 'success',
  });

  return output;
}
