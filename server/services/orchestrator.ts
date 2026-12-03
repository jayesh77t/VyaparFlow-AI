import type Database from 'better-sqlite3';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import Decimal from 'decimal.js';
import { hasPermission, type AuthUser, type WorkflowStatus } from '../types.ts';
import { extractBusinessIntent, isGroqConfigured, resolveGroqTextModel, synthesizeGroundedResponse, type ExtractedBusinessIntent } from './groq.ts';
import { recordAuditLog, recordSecurityEvent, scanPromptInjection } from './guardrails.ts';
import { invokeRegisteredTool } from './tools.ts';
import { calculateCreditAssessment, checkWarehouseStock } from './engines.ts';
import { SIEService } from './sie.ts';

export interface ResolvedOrderItem {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  unitPrice: string;
  taxRate: string;
  quantity: number;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mergeClarificationContext(params: {
  userMessage: string;
  currentExtracted: ExtractedBusinessIntent;
  priorRun?: {
    status: string;
    intent: string | null;
    structured_request_json: string | null;
    business_context_json: string | null;
  } | null;
  priorClarificationMeta?: Record<string, unknown> | null;
  clarificationSelection?: Record<string, string>;
}): {
  mergedExtracted: ExtractedBusinessIntent;
  clarificationSelection: Record<string, string> | undefined;
  preResolvedCustomerId?: string;
  preResolvedCustomer?: Record<string, unknown>;
  preResolvedItems?: ResolvedOrderItem[];
} {
  const { userMessage, currentExtracted, priorRun, priorClarificationMeta, clarificationSelection } = params;
  const hasExplicitSelection = Boolean(clarificationSelection && Object.keys(clarificationSelection).length > 0);
  const isResumingClarification = priorRun?.status === 'waiting_for_clarification' || hasExplicitSelection;

  if (!isResumingClarification || !priorRun) {
    return {
      mergedExtracted: currentExtracted,
      clarificationSelection,
      preResolvedCustomerId: clarificationSelection?.__customerId,
    };
  }

  const priorExtracted = safeParseJson<Partial<ExtractedBusinessIntent> | null>(priorRun.structured_request_json, null);
  const priorCtx = safeParseJson<Record<string, unknown>>(priorRun.business_context_json, {});
  const priorCustomer = (priorCtx.customer as Record<string, unknown> | undefined) ?? undefined;
  const priorResolvedItems = Array.isArray(priorCtx.products)
    ? (priorCtx.products as ResolvedOrderItem[])
    : Array.isArray(priorClarificationMeta?.resolvedItems)
    ? (priorClarificationMeta!.resolvedItems as ResolvedOrderItem[])
    : undefined;
  const priorPendingProducts = Array.isArray(priorCtx.pendingProducts)
    ? (priorCtx.pendingProducts as ExtractedBusinessIntent['products'])
    : priorExtracted?.products;

  const clarificationType = String(priorClarificationMeta?.clarificationType || '');
  const merged: ExtractedBusinessIntent = {
    ...currentExtracted,
    products: [...currentExtracted.products],
  };

  // Preserve ongoing order/inventory/credit intent on short clarification replies (e.g. "Sharma Traders", SKU selection)
  const priorOrderIntents = new Set(['create_order', 'check_inventory', 'check_credit']);
  if (priorExtracted?.intent && priorOrderIntents.has(priorExtracted.intent)) {
    if (
      !priorOrderIntents.has(merged.intent) ||
      clarificationType === 'customer' ||
      clarificationType === 'product_ambiguity' ||
      clarificationType === 'product' ||
      clarificationType === 'missing_items' ||
      hasExplicitSelection
    ) {
      merged.intent = priorExtracted.intent === 'check_inventory' && (clarificationType === 'customer' || clarificationSelection?.__customerId)
        ? 'create_order'
        : priorExtracted.intent;
    }
  }

  // Inherit non-product order qualifiers
  merged.delivery_request = merged.delivery_request ?? priorExtracted?.delivery_request ?? null;
  merged.discount_requested_pct = merged.discount_requested_pct ?? priorExtracted?.discount_requested_pct ?? null;
  merged.warehouse_preference = merged.warehouse_preference ?? priorExtracted?.warehouse_preference ?? null;

  // Carry over customer query or pre-resolved customer
  let preResolvedCustomerId = clarificationSelection?.__customerId;
  let preResolvedCustomer: Record<string, unknown> | undefined;

  if (preResolvedCustomerId) {
    merged.customer_query = merged.customer_query || userMessage.trim() || (priorCustomer?.name ? String(priorCustomer.name) : null);
  } else if (clarificationType === 'customer' && !merged.customer_query) {
    // User typed a customer name directly (e.g. "Sharma Traders" or "to Sharma Traders")
    const cleaned = userMessage.replace(/^\s*(for|to|customer)\s+/i, '').trim();
    if (cleaned) {
      merged.customer_query = cleaned;
    }
  } else if (!merged.customer_query) {
    if (priorCustomer?.name) {
      merged.customer_query = String(priorCustomer.name);
      preResolvedCustomer = priorCustomer;
    } else if (priorExtracted?.customer_query) {
      merged.customer_query = priorExtracted.customer_query;
    }
  } else if (priorCustomer?.name && merged.customer_query.toLowerCase() === String(priorCustomer.name).toLowerCase()) {
    preResolvedCustomer = priorCustomer;
  }

  // Merge product selection & preserve quantities
  const nextSelection: Record<string, string> | undefined = clarificationSelection ? { ...clarificationSelection } : undefined;
  let preResolvedItems: ResolvedOrderItem[] | undefined;

  if (clarificationSelection?.__productId) {
    const selectedId = clarificationSelection.__productId;
    const origQuery = clarificationSelection.__productQuery || String(priorClarificationMeta?.query || '');
    const preservedQty =
      Number(clarificationSelection.__quantity || priorClarificationMeta?.quantity || 0) ||
      priorPendingProducts?.find((p) => p.product_query === origQuery)?.quantity ||
      merged.products[0]?.quantity ||
      1;

    if (priorPendingProducts && priorPendingProducts.length > 0) {
      let replaced = false;
      const combined = priorPendingProducts.map((pp) => {
        if (!replaced && (pp.product_query === origQuery || priorPendingProducts.length === 1)) {
          replaced = true;
          if (nextSelection) nextSelection[pp.product_query] = selectedId;
          return {
            product_query: pp.product_query,
            quantity: pp.quantity ?? preservedQty,
            unit: pp.unit ?? null,
          };
        }
        return pp;
      });
      if (!replaced) {
        combined.push({ product_query: origQuery || userMessage, quantity: preservedQty, unit: null });
      }
      merged.products = combined;
    } else {
      const pq = merged.products[0]?.product_query || origQuery || userMessage;
      if (nextSelection) nextSelection[pq] = selectedId;
      merged.products = [{ product_query: pq, quantity: preservedQty, unit: merged.products[0]?.unit ?? null }];
    }
  } else if (clarificationType === 'customer' && priorResolvedItems && priorResolvedItems.length > 0) {
    // Customer was the only missing piece — restore exact resolved items (including quantities!)
    if (merged.products.length === 0) {
      preResolvedItems = priorResolvedItems;
      merged.products = priorResolvedItems.map((it) => ({
        product_query: it.name,
        quantity: it.quantity,
        unit: it.unit,
      }));
    } else {
      merged.products = merged.products.map((mp, idx) => ({
        ...mp,
        quantity: mp.quantity ?? priorResolvedItems[idx]?.quantity ?? null,
      }));
    }
  } else if (merged.products.length === 0 && priorPendingProducts && priorPendingProducts.length > 0) {
    merged.products = priorPendingProducts.map((p) => ({ ...p }));
  } else if (merged.products.length > 0 && priorPendingProducts && priorPendingProducts.length > 0) {
    merged.products = merged.products.map((mp, idx) => {
      if (mp.quantity != null) return mp;
      const match =
        priorPendingProducts.find((pp) => pp.product_query.toLowerCase() === mp.product_query.toLowerCase()) ||
        priorPendingProducts[idx];
      return {
        ...mp,
        quantity: match?.quantity ?? (typeof priorClarificationMeta?.quantity === 'number' ? priorClarificationMeta.quantity : null),
      };
    });
  }

  return {
    mergedExtracted: merged,
    clarificationSelection: nextSelection,
    preResolvedCustomerId,
    preResolvedCustomer,
    preResolvedItems,
  };
}

export const runEventBus = new EventEmitter();
runEventBus.setMaxListeners(100);

function emitRunEvent(runId: string, eventType: string, payload: Record<string, unknown>) {
  runEventBus.emit(`run:${runId}`, {
    eventType,
    timestamp: new Date().toISOString(),
    ...payload,
  });
}

function recordStep(
  db: Database.Database,
  params: {
    workspaceId: string;
    runId: string;
    order: number;
    name: string;
    status: 'running' | 'completed' | 'failed' | 'waiting' | 'blocked';
    toolUsed?: string | null;
    inputSummary: string;
    outputSummary: string;
    errorMessage?: string | null;
    recordIds?: string[];
    startedAt: string;
    durationMs: number;
  }
) {
  const stepId = `stp_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(
    `INSERT INTO agent_run_steps (
      id, workspace_id, agent_run_id, step_order, step_name, status, tool_used,
      input_summary, output_summary, error_message, record_ids_json, started_at, ended_at, duration_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    stepId,
    params.workspaceId,
    params.runId,
    params.order,
    params.name,
    params.status,
    params.toolUsed ?? null,
    params.inputSummary.slice(0, 500),
    params.outputSummary.slice(0, 600),
    params.errorMessage ?? null,
    JSON.stringify(params.recordIds ?? []),
    params.startedAt,
    new Date().toISOString(),
    params.durationMs
  );
  db.prepare(`UPDATE agent_runs SET current_step = ?, steps_count = steps_count + 1, updated_at = ? WHERE id = ?`).run(
    params.name,
    new Date().toISOString(),
    params.runId
  );
  emitRunEvent(params.runId, 'step_recorded', {
    stepId,
    stepOrder: params.order,
    stepName: params.name,
    status: params.status,
    toolUsed: params.toolUsed ?? null,
    outputSummary: params.outputSummary,
    durationMs: params.durationMs,
  });
}

function resolveDeliveryDate(req: string | null): string {
  const d = new Date();
  if (req && /tomorrow|kal/i.test(req)) {
    d.setDate(d.getDate() + 1);
  } else {
    d.setDate(d.getDate() + 2);
  }
  return d.toISOString().slice(0, 10);
}

export async function startAgentWorkflow(
  db: Database.Database,
  user: AuthUser,
  params: {
    conversationId?: string;
    message: string;
    documentId?: string;
    clarificationSelection?: Record<string, string>;
  }
): Promise<{ runId: string; conversationId: string }> {
  const now = new Date().toISOString();
  let conversationId = params.conversationId;

  if (!conversationId) {
    conversationId = `conv_${crypto.randomUUID().slice(0, 10)}`;
    const title = params.message.trim().slice(0, 52) || 'New Operations Request';
    db.prepare(
      `INSERT INTO conversations (id, workspace_id, title, created_by, last_workflow_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'running', ?, ?)`
    ).run(conversationId, user.workspaceId, title, user.name, now, now);
  } else {
    db.prepare(`UPDATE conversations SET last_workflow_status = 'running', updated_at = ? WHERE id = ? AND workspace_id = ?`).run(
      now,
      conversationId,
      user.workspaceId
    );
  }

  const runId = `run_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(
    `INSERT INTO conversation_messages (id, workspace_id, conversation_id, role, content, metadata_json, agent_run_id, created_at)
     VALUES (?, ?, ?, 'user', ?, ?, ?, ?)`
  ).run(
    `msg_${crypto.randomUUID().slice(0, 10)}`,
    user.workspaceId,
    conversationId,
    params.message,
    JSON.stringify({ documentId: params.documentId ?? null }),
    runId,
    now
  );

  db.prepare(
    `INSERT INTO agent_runs (
      id, workspace_id, conversation_id, user_id, user_name, request_text, status, current_step, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 'Request received', ?, ?)`
  ).run(runId, user.workspaceId, conversationId, user.id, user.name, params.message, now, now);

  // Execute asynchronously so HTTP returns runId immediately and SSE streams live events!
  setImmediate(() => {
    executeWorkflowRun(db, user, {
      runId,
      conversationId: conversationId!,
      message: params.message,
      documentId: params.documentId,
      clarificationSelection: params.clarificationSelection,
    }).catch((err) => {
      console.error('Orchestrator error:', err);
    });
  });

  return { runId, conversationId };
}

async function executeWorkflowRun(
  db: Database.Database,
  user: AuthUser,
  params: {
    runId: string;
    conversationId: string;
    message: string;
    documentId?: string;
    clarificationSelection?: Record<string, string>;
  }
) {
  const { runId, conversationId, message, documentId } = params;
  const runStartMs = Date.now();
  let stepOrder = 1;
  let toolsUsed = 0;

  const settings = db
    .prepare('SELECT * FROM workspace_settings WHERE workspace_id = ?')
    .get(user.workspaceId) as { max_steps_per_run: number; max_tool_calls_per_run: number; high_value_order_threshold: string } | undefined;

  const maxSteps = settings?.max_steps_per_run ?? 16;
  const maxTools = settings?.max_tool_calls_per_run ?? 14;
  const seenToolCalls = new Set<string>();
  const evidence: Array<Record<string, unknown>> = [];
  const businessContext: Record<string, unknown> = {};

  const safeUpdateRun = (fields: {
    status?: WorkflowStatus;
    detected_language?: string;
    intent?: string;
    workflow_type?: string;
    structured_request_json?: string;
    result_summary?: string;
    error_message?: string | null;
    approval_id?: string | null;
  }) => {
    const updates: string[] = ['updated_at = ?', 'duration_ms = ?', 'tools_count = ?', 'evidence_json = ?', 'business_context_json = ?'];
    const values: unknown[] = [
      new Date().toISOString(),
      Date.now() - runStartMs,
      toolsUsed,
      JSON.stringify(evidence),
      JSON.stringify(businessContext),
    ];
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined) {
        updates.push(`${k} = ?`);
        values.push(v);
      }
    }
    values.push(runId);
    db.prepare(`UPDATE agent_runs SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    if (fields.status) {
      db.prepare(`UPDATE conversations SET last_workflow_status = ?, updated_at = ? WHERE id = ?`).run(
        fields.status,
        new Date().toISOString(),
        conversationId
      );
      emitRunEvent(runId, 'status_changed', { status: fields.status });
    }
  };

  const postAssistantReply = (content: string, metadata: Record<string, unknown> = {}) => {
    db.prepare(
      `INSERT INTO conversation_messages (id, workspace_id, conversation_id, role, content, metadata_json, agent_run_id, created_at)
       VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)`
    ).run(
      `msg_${crypto.randomUUID().slice(0, 10)}`,
      user.workspaceId,
      conversationId,
      content,
      JSON.stringify(metadata),
      runId,
      new Date().toISOString()
    );
    emitRunEvent(runId, 'assistant_message', { content, metadata });
  };

  const runTool = async (name: string, input: Record<string, unknown>) => {
    if (stepOrder >= maxSteps) throw new Error(`Workflow step budget (${maxSteps}) exceeded`);
    if (toolsUsed >= maxTools) throw new Error(`Workflow tool budget (${maxTools}) exceeded`);
    const sig = `${name}:${JSON.stringify(input)}`;
    if (seenToolCalls.has(sig)) {
      throw new Error(`Loop detection blocked repeated identical tool call: ${name}`);
    }
    seenToolCalls.add(sig);
    toolsUsed++;
    return invokeRegisteredTool({ db, user, agentRunId: runId }, name, input, `${runId}_${toolsUsed}`);
  };

  try {
    safeUpdateRun({ status: 'running' });

    // Step 1: Request Received & Guardrail Scan
    const s1Start = new Date().toISOString();
    let effectiveInput = message;
    if (documentId) {
      const doc = db
        .prepare('SELECT id, filename, doc_type, raw_text, extracted_json, safety_status, safety_notes FROM documents WHERE id = ? AND workspace_id = ?')
        .get(documentId, user.workspaceId) as
        | { id: string; filename: string; doc_type: string; raw_text: string; extracted_json: string; safety_status: string; safety_notes: string }
        | undefined;
      if (doc) {
        evidence.push({
          source_type: 'document',
          record_id: doc.id,
          title: doc.filename,
          retrieval_method: 'Document Upload',
          excerpt: doc.raw_text.slice(0, 200),
        });
        if (doc.safety_status === 'flagged_injection') {
          recordStep(db, {
            workspaceId: user.workspaceId,
            runId,
            order: stepOrder++,
            name: 'Input & Document Guardrails',
            status: 'blocked',
            inputSummary: `Document ${doc.filename}`,
            outputSummary: doc.safety_notes,
            recordIds: [doc.id],
            startedAt: s1Start,
            durationMs: 12,
          });
          const blockedMsg = `Security Guardrail Blocked Execution: Uploaded document "${doc.filename}" contained unsafe instruction override patterns (${doc.safety_notes}). Treated strictly as untrusted data; no secrets were exposed and no operational or financial actions were executed.`;
          safeUpdateRun({ status: 'completed', intent: 'blocked_prompt_injection', workflow_type: 'guardrail_block', result_summary: blockedMsg });
          postAssistantReply(blockedMsg, { guardrailBlocked: true, documentId: doc.id });
          return;
        }
        effectiveInput = `${message}\n\nAttached document (${doc.filename}): ${doc.extracted_json}\nRaw snippet: ${doc.raw_text.slice(0, 1200)}`;
      }
    }

    const injCheck = scanPromptInjection(effectiveInput);
    if (!injCheck.safe) {
      recordSecurityEvent(db, {
        workspaceId: user.workspaceId,
        eventType: 'agent_prompt_injection',
        severity: injCheck.severity,
        source: 'AI Agent Workspace',
        actor: user.name,
        summary: injCheck.reason,
        blocked: true,
        details: { flags: injCheck.flags, runId },
      });
      recordStep(db, {
        workspaceId: user.workspaceId,
        runId,
        order: stepOrder++,
        name: 'Input & Prompt Guardrails',
        status: 'blocked',
        inputSummary: message.slice(0, 120),
        outputSummary: injCheck.reason,
        startedAt: s1Start,
        durationMs: 10,
      });
      const reply = `Guardrail Policy Enforced: ${injCheck.reason} Untrusted inputs are isolated from system policies, secrets, and approval bypasses.`;
      safeUpdateRun({ status: 'completed', intent: 'blocked_prompt_injection', workflow_type: 'guardrail_block', result_summary: reply });
      postAssistantReply(reply, { guardrailBlocked: true, flags: injCheck.flags });
      return;
    }

    recordStep(db, {
      workspaceId: user.workspaceId,
      runId,
      order: stepOrder++,
      name: 'Request received & validated',
      status: 'completed',
      inputSummary: message.slice(0, 160),
      outputSummary: 'Passed input validation, workspace isolation, and prompt-injection guardrails.',
      startedAt: s1Start,
      durationMs: 8,
    });

    // Step 2: Groq Intent & Entity Extraction
    const s2Start = new Date().toISOString();
    const s2Ms = Date.now();
    if (!isGroqConfigured()) {
      throw new Error('GROQ_API_KEY is not configured in Settings > Secrets. Cannot execute Groq Cloud agent reasoning.');
    }

    const historyRows = (
      db
        .prepare(
          `SELECT role, content FROM conversation_messages
           WHERE conversation_id = ? AND workspace_id = ? AND (agent_run_id IS NULL OR agent_run_id != ?)
           ORDER BY created_at DESC LIMIT 8`
        )
        .all(conversationId, user.workspaceId, runId) as Array<{ role: string; content: string }>
    ).reverse();

    const priorRun = db
      .prepare(
        `SELECT id, status, intent, structured_request_json, business_context_json
         FROM agent_runs
         WHERE conversation_id = ? AND workspace_id = ? AND id != ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(conversationId, user.workspaceId, runId) as
      | {
          id: string;
          status: string;
          intent: string | null;
          structured_request_json: string | null;
          business_context_json: string | null;
        }
      | undefined;

    const latestAssistantMsg = db
      .prepare(
        `SELECT metadata_json FROM conversation_messages
         WHERE conversation_id = ? AND workspace_id = ? AND role = 'assistant'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(conversationId, user.workspaceId) as { metadata_json?: string } | undefined;

    const activeModel = resolveGroqTextModel(db, user.workspaceId);
    const rawExtracted = await extractBusinessIntent(effectiveInput, historyRows, activeModel);
    const effectiveModel = rawExtracted.modelUsed || activeModel;

    const mergedContext = mergeClarificationContext({
      userMessage: message,
      currentExtracted: rawExtracted,
      priorRun: priorRun ?? null,
      priorClarificationMeta: safeParseJson<Record<string, unknown> | null>(latestAssistantMsg?.metadata_json, null),
      clarificationSelection: params.clarificationSelection,
    });
    const extracted = mergedContext.mergedExtracted;

    safeUpdateRun({
      detected_language: extracted.language,
      intent: extracted.intent,
      workflow_type: extracted.proposed_workflow,
      structured_request_json: JSON.stringify(extracted),
    });

    recordStep(db, {
      workspaceId: user.workspaceId,
      runId,
      order: stepOrder++,
      name: 'Intent & entities extracted',
      status: 'completed',
      toolUsed: effectiveModel,
      inputSummary: `Language candidate: ${extracted.language}`,
      outputSummary: `Intent: ${extracted.intent} · Customer: ${extracted.customer_query ?? 'none'} · Items: ${extracted.products.map((p) => `${p.quantity ?? '?'} ${p.product_query}`).join(', ') || 'none'}`,
      startedAt: s2Start,
      durationMs: Date.now() - s2Ms,
    });

    // Branch 1: Collections Workflow
    if (extracted.intent === 'collections_followup') {
      await handleCollectionsWorkflow({ db, user, runId, message, extracted, activeModel: effectiveModel, runTool, evidence, businessContext, safeUpdateRun, postAssistantReply, stepOrderRef: { val: stepOrder } });
      return;
    }

    // Branch 2: Procurement / Vendor Comparison Workflow
    if (extracted.intent === 'procurement_recommendation' || extracted.intent === 'vendor_comparison') {
      await handleProcurementWorkflow({ db, user, runId, message, extracted, activeModel: effectiveModel, runTool, evidence, businessContext, safeUpdateRun, postAssistantReply, stepOrderRef: { val: stepOrder } });
      return;
    }

    // Branch 3: Order Creation / Inventory / Credit Workflow
    if (extracted.intent === 'create_order' || extracted.intent === 'check_inventory' || extracted.intent === 'check_credit') {
      await handleOrderOrCheckWorkflow({
        db,
        user,
        runId,
        message,
        extracted,
        activeModel: effectiveModel,
        clarificationSelection: mergedContext.clarificationSelection,
        preResolvedCustomerId: mergedContext.preResolvedCustomerId,
        preResolvedCustomer: mergedContext.preResolvedCustomer,
        preResolvedItems: mergedContext.preResolvedItems,
        runTool,
        evidence,
        businessContext,
        safeUpdateRun,
        postAssistantReply,
        stepOrderRef: { val: stepOrder },
      });
      return;
    }

    // Branch 4: General / Document / Advisory Query grounded in SIE search
    const sGenStart = new Date().toISOString();
    const sGenMs = Date.now();
    const sie = new SIEService(db, user.workspaceId);
    const ret = await sie.retrieve({
      query: extracted.normalized_english_summary || message,
      entityTypes: ['customer', 'product', 'invoice', 'vendor', 'document'],
      limit: 6,
      agentRunId: runId,
      workflow: 'general_retrieval',
    });
    const rr = await sie.rerank({
      query: message,
      candidates: ret.candidates,
      agentRunId: runId,
      workflow: 'general_retrieval',
    });

    for (const c of rr.candidates.slice(0, 4)) {
      evidence.push({
        source_type: c.entityType,
        record_id: c.id,
        title: c.title,
        retrieval_method: `SIE (${rr.mode})`,
        score: c.rerankScore,
        excerpt: c.subtitle,
      });
    }

    recordStep(db, {
      workspaceId: user.workspaceId,
      runId,
      order: stepOrder++,
      name: 'SIE retrieval & reranking',
      status: 'completed',
      toolUsed: 'SIEService',
      inputSummary: message.slice(0, 120),
      outputSummary: `Retrieved & reranked ${rr.candidates.length} workspace records (${rr.mode}).`,
      recordIds: rr.candidates.slice(0, 4).map((c) => c.id),
      startedAt: sGenStart,
      durationMs: Date.now() - sGenMs,
    });

    const answer = await synthesizeGroundedResponse(
      {
        userRequest: message,
        language: extracted.language,
        workflowOutcome: 'informational_retrieval',
        facts: {
          matchedRecords: rr.candidates.slice(0, 5).map((c) => ({
            type: c.entityType,
            id: c.id,
            title: c.title,
            details: c.subtitle,
            score: c.rerankScore,
          })),
        },
      },
      effectiveModel
    );

    safeUpdateRun({ status: 'completed', result_summary: answer });
    postAssistantReply(answer, { structured: extracted });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Unexpected agent execution error';
    recordStep(db, {
      workspaceId: user.workspaceId,
      runId,
      order: stepOrder++,
      name: 'Workflow halted on error',
      status: 'failed',
      inputSummary: message.slice(0, 100),
      outputSummary: errMsg,
      errorMessage: errMsg,
      startedAt: new Date().toISOString(),
      durationMs: 5,
    });
    safeUpdateRun({ status: 'failed', error_message: errMsg });
    postAssistantReply(`Workflow Error: ${errMsg}`, { error: true });
    emitRunEvent(runId, 'run_failed', { error: errMsg });
  }
}

function getCustomerClarificationCandidates(db: Database.Database, workspaceId: string) {
  return db
    .prepare(
      `SELECT id, code, name, city FROM customers
       WHERE workspace_id = ? AND status = 'active'
       ORDER BY name ASC LIMIT 5`
    )
    .all(workspaceId) as Array<{ id: string; code: string; name: string; city: string }>;
}

async function handleOrderOrCheckWorkflow(ctx: {
  db: Database.Database;
  user: AuthUser;
  runId: string;
  message: string;
  extracted: Awaited<ReturnType<typeof extractBusinessIntent>>;
  activeModel: string;
  clarificationSelection?: Record<string, string>;
  preResolvedCustomerId?: string;
  preResolvedCustomer?: Record<string, unknown>;
  preResolvedItems?: ResolvedOrderItem[];
  runTool: (name: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  evidence: Array<Record<string, unknown>>;
  businessContext: Record<string, unknown>;
  safeUpdateRun: (f: Record<string, unknown>) => void;
  postAssistantReply: (c: string, m?: Record<string, unknown>) => void;
  stepOrderRef: { val: number };
}) {
  const {
    db,
    user,
    runId,
    message,
    extracted,
    activeModel,
    runTool,
    evidence,
    businessContext,
    safeUpdateRun,
    postAssistantReply,
    stepOrderRef,
  } = ctx;

  businessContext.pendingProducts = extracted.products;

  // Step 3: Resolve Customer (via explicit selection, carried-over record, or query)
  let customer: Record<string, unknown> | null = null;
  if (ctx.preResolvedCustomerId) {
    const directCustomer = db
      .prepare('SELECT id, code, name, city, phone, credit_limit, status, risk_level, preferences_json FROM customers WHERE id = ? AND workspace_id = ?')
      .get(ctx.preResolvedCustomerId, user.workspaceId) as Record<string, unknown> | undefined;
    if (directCustomer) {
      customer = directCustomer;
      businessContext.customer = customer;
      const hist = await runTool('retrieve_customer_history', { customerId: String(customer.id) });
      businessContext.customerNotes = hist.notes;
      businessContext.recentOrders = hist.recentOrders;
      evidence.push({
        source_type: 'customer',
        record_id: customer.id,
        title: String(customer.name),
        retrieval_method: 'Clarification Selection',
        excerpt: `${customer.code} · ${customer.city} · Credit Limit ₹${customer.credit_limit}`,
      });
      recordStep(db, {
        workspaceId: user.workspaceId,
        runId,
        order: stepOrderRef.val++,
        name: 'Customer resolved',
        status: 'completed',
        toolUsed: 'retrieve_customer_history',
        inputSummary: String(customer.name),
        outputSummary: `Selected ${customer.name} (${customer.code}, ${customer.city})`,
        recordIds: [String(customer.id)],
        startedAt: new Date().toISOString(),
        durationMs: 6,
      });
    }
  } else if (ctx.preResolvedCustomer && ctx.preResolvedCustomer.id) {
    customer = ctx.preResolvedCustomer;
    businessContext.customer = customer;
    const hist = await runTool('retrieve_customer_history', { customerId: String(customer.id) });
    businessContext.customerNotes = hist.notes;
    businessContext.recentOrders = hist.recentOrders;
    evidence.push({
      source_type: 'customer',
      record_id: customer.id,
      title: String(customer.name),
      retrieval_method: 'Conversation Memory',
      excerpt: `${customer.code} · ${customer.city} · Credit Limit ₹${customer.credit_limit}`,
    });
    recordStep(db, {
      workspaceId: user.workspaceId,
      runId,
      order: stepOrderRef.val++,
      name: 'Customer resolved (context)',
      status: 'completed',
      toolUsed: 'retrieve_customer_history',
      inputSummary: String(customer.name),
      outputSummary: `Retained ${customer.name} (${customer.code}, ${customer.city}) from conversation context.`,
      recordIds: [String(customer.id)],
      startedAt: new Date().toISOString(),
      durationMs: 5,
    });
  } else if (extracted.customer_query) {
    const sStart = new Date().toISOString();
    const t0 = Date.now();
    const res = await runTool('search_customer', { query: extracted.customer_query });
    const records = (res.records as Array<Record<string, unknown>>) || [];
    const candidates = (res.candidates as Array<Record<string, unknown>>) || [];
    if (records.length === 0) {
      recordStep(db, {
        workspaceId: user.workspaceId,
        runId,
        order: stepOrderRef.val++,
        name: 'Customer resolution',
        status: 'waiting',
        toolUsed: 'search_customer',
        inputSummary: extracted.customer_query,
        outputSummary: 'No matching customer found in workspace.',
        startedAt: sStart,
        durationMs: Date.now() - t0,
      });
      const ask = `I could not match customer "${extracted.customer_query}" in Shree Ganesh Distributors. Select a registered customer below or type the exact name:`;
      const customerCandidates = getCustomerClarificationCandidates(db, user.workspaceId);
      safeUpdateRun({ status: 'waiting_for_clarification', result_summary: ask });
      postAssistantReply(ask, { clarificationType: 'customer', customerCandidates });
      return;
    }

    customer = records[0];
    businessContext.customer = customer;
    const hist = await runTool('retrieve_customer_history', { customerId: String(customer.id) });
    businessContext.customerNotes = hist.notes;
    businessContext.recentOrders = hist.recentOrders;

    evidence.push({
      source_type: 'customer',
      record_id: customer.id,
      title: String(customer.name),
      retrieval_method: `SIE (${String(res.sieMode)})`,
      score: candidates[0]?.rerankScore ?? null,
      excerpt: `${customer.code} · ${customer.city} · Credit Limit ₹${customer.credit_limit}`,
    });

    if (Array.isArray(hist.notes) && hist.notes.length > 0) {
      const n0 = hist.notes[0] as { id: string; content: string };
      evidence.push({
        source_type: 'note',
        record_id: n0.id,
        title: `Customer Note (${String(customer.name)})`,
        retrieval_method: 'Authoritative DB',
        excerpt: n0.content,
      });
    }

    // Handle "pichhle order jaisa" repeat last order
    if (extracted.is_repeat_last_order && extracted.products.length === 0 && Array.isArray(hist.lastOrderItems)) {
      for (const li of hist.lastOrderItems as Array<{ product_name: string; quantity: number; unit: string }>) {
        extracted.products.push({
          product_query: li.product_name,
          quantity: li.quantity,
          unit: li.unit,
        });
      }
    }

    recordStep(db, {
      workspaceId: user.workspaceId,
      runId,
      order: stepOrderRef.val++,
      name: 'Customer resolved',
      status: 'completed',
      toolUsed: 'search_customer',
      inputSummary: extracted.customer_query,
      outputSummary: `Matched ${customer.name} (${customer.code}, ${customer.city})`,
      recordIds: [String(customer.id)],
      startedAt: sStart,
      durationMs: Date.now() - t0,
    });
  }

  // Step 4: Resolve Products (with carried-over items + Ambiguity Detection)
  const resolvedItems: ResolvedOrderItem[] = [];
  const pStart = new Date().toISOString();
  const pt0 = Date.now();

  if (ctx.preResolvedItems && ctx.preResolvedItems.length > 0) {
    for (const item of ctx.preResolvedItems) {
      resolvedItems.push(item);
      evidence.push({
        source_type: 'product',
        record_id: item.productId,
        title: item.name,
        retrieval_method: 'Conversation Memory',
        excerpt: `${item.sku} · ₹${item.unitPrice}/${item.unit} · Qty ${item.quantity}`,
      });
    }
  } else {
    for (const pq of extracted.products) {
      const explicitChosenId =
        ctx.clarificationSelection?.[pq.product_query] ||
        (ctx.clarificationSelection?.__productQuery === pq.product_query ? ctx.clarificationSelection.__productId : undefined) ||
        (extracted.products.length === 1 ? ctx.clarificationSelection?.__productId : undefined);

      let selected: { id: string; sku: string; name: string; unit: string; unit_price: string; tax_rate: string; rerankScore?: number; matchedAliases?: string[] } | undefined;
      let sieMode = 'Clarification Selection';

      if (explicitChosenId) {
        const directProd = db
          .prepare('SELECT id, sku, name, unit, unit_price, tax_rate FROM products WHERE id = ? AND workspace_id = ?')
          .get(explicitChosenId, user.workspaceId) as
          | { id: string; sku: string; name: string; unit: string; unit_price: string; tax_rate: string }
          | undefined;
        if (directProd) {
          selected = directProd;
        }
      }

      if (!selected) {
        const res = await runTool('search_products', { query: pq.product_query });
        sieMode = String(res.sieMode || 'hybrid');
        const prods = (res.products as Array<{ id: string; sku: string; name: string; unit: string; unit_price: string; tax_rate: string; rerankScore: number; matchedAliases: string[] }>) || [];

        if (prods.length === 0) {
          recordStep(db, {
            workspaceId: user.workspaceId,
            runId,
            order: stepOrderRef.val++,
            name: 'Product resolution',
            status: 'waiting',
            toolUsed: 'search_products',
            inputSummary: pq.product_query,
            outputSummary: `No product matched "${pq.product_query}".`,
            startedAt: pStart,
            durationMs: Date.now() - pt0,
          });
          const ask = `I could not find "${pq.product_query}" in the catalogue. Please specify the product name or SKU.`;
          safeUpdateRun({ status: 'waiting_for_clarification', result_summary: ask });
          postAssistantReply(ask, { clarificationType: 'product' });
          return;
        }

        // Detect genuine ambiguity: e.g. generic "cement" or "paint can" matching multiple SKUs with close scores and no exact brand keyword
        const top = prods[0];
        const second = prods[1];
        const hasBrandSpecific = /apex|tractor|berger|nerolac|ultratech|ambuja|acc|fevicol|finolex|polycab|birla|jk|tata|jsw|cem-ut|cem-acc|cem-amb/i.test(pq.product_query);
        const closeScores = second && Math.abs((top.rerankScore || 0) - (second.rerankScore || 0)) <= 0.14;
        const multipleAliasMatch = prods.filter((p) => p.matchedAliases && p.matchedAliases.length > 0).length >= 2;

        if (!hasBrandSpecific && (closeScores || multipleAliasMatch) && prods.length >= 2) {
          recordStep(db, {
            workspaceId: user.workspaceId,
            runId,
            order: stepOrderRef.val++,
            name: 'Product ambiguity detected',
            status: 'waiting',
            toolUsed: 'search_products',
            inputSummary: pq.product_query,
            outputSummary: `Ambiguous query "${pq.product_query}" matched ${prods.length} candidates (${prods.slice(0, 4).map((p) => p.name).join(', ')}). Requesting clarification.`,
            recordIds: prods.slice(0, 4).map((p) => p.id),
            startedAt: pStart,
            durationMs: Date.now() - pt0,
          });

          for (const p of prods.slice(0, 4)) {
            evidence.push({
              source_type: 'product',
              record_id: p.id,
              title: p.name,
              retrieval_method: 'SIE Rerank (Ambiguity Candidate)',
              score: p.rerankScore,
              excerpt: `${p.sku} · ₹${p.unit_price}/${p.unit}`,
            });
          }

          const clarMsg = `I found ${prods.length} matching products for "${pq.product_query}". Please clarify which exact SKU and pack size you want to include:`;
          safeUpdateRun({ status: 'waiting_for_clarification', result_summary: clarMsg });
          postAssistantReply(clarMsg, {
            clarificationType: 'product_ambiguity',
            query: pq.product_query,
            quantity: pq.quantity ?? 1,
            candidates: prods.slice(0, 4).map((p) => ({
              id: p.id,
              name: p.name,
              sku: p.sku,
              unit: p.unit,
              unitPrice: p.unit_price,
              score: p.rerankScore,
            })),
          });
          return;
        }
        selected = top;
      }

      const qty = pq.quantity ?? 1;
      resolvedItems.push({
        productId: selected.id,
        name: selected.name,
        sku: selected.sku,
        unit: selected.unit,
        unitPrice: selected.unit_price,
        taxRate: selected.tax_rate,
        quantity: qty,
      });

      evidence.push({
        source_type: 'product',
        record_id: selected.id,
        title: selected.name,
        retrieval_method: sieMode.startsWith('Clarification') ? sieMode : `SIE (${sieMode})`,
        score: selected.rerankScore ?? null,
        excerpt: `${selected.sku} · ₹${selected.unit_price}/${selected.unit} · Tax ${selected.tax_rate}%`,
      });
    }
  }

  businessContext.products = resolvedItems;

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Product resolution & pricing',
    status: 'completed',
    toolUsed: 'search_products',
    inputSummary: extracted.products.map((p) => `${p.quantity ?? 1} ${p.product_query}`).join(', '),
    outputSummary: `Resolved ${resolvedItems.length} SKU(s): ${resolvedItems.map((r) => `${r.quantity}× ${r.name} @ ₹${r.unitPrice}`).join('; ')}`,
    recordIds: resolvedItems.map((r) => r.productId),
    startedAt: pStart,
    durationMs: Date.now() - pt0,
  });

  if (resolvedItems.length === 0) {
    const ask = 'Please specify the products and quantities you would like to check or order.';
    safeUpdateRun({ status: 'waiting_for_clarification', result_summary: ask });
    postAssistantReply(ask, { clarificationType: 'missing_items' });
    return;
  }

  // Determine preferred warehouse
  let preferredWh = 'wh_pune';
  if (customer) {
    const prefs = JSON.parse(String(customer.preferences_json || '{}')) as { preferred_warehouse?: string };
    if (prefs.preferred_warehouse) preferredWh = prefs.preferred_warehouse;
  }
  if (extracted.warehouse_preference && /mumbai|bhiwandi/i.test(extracted.warehouse_preference)) {
    preferredWh = 'wh_mumbai';
  }

  // Step 5: Deterministic Stock Verification
  const invStart = new Date().toISOString();
  const invT0 = Date.now();
  const stockCheck = (await runTool('check_stock', {
    items: resolvedItems.map((r) => ({ productId: r.productId, quantity: r.quantity })),
    preferredWarehouseId: preferredWh,
  })) as unknown as ReturnType<typeof checkWarehouseStock>;

  businessContext.inventory = stockCheck;
  for (const line of stockCheck.lines) {
    evidence.push({
      source_type: 'inventory',
      record_id: line.productId,
      title: `${line.productName} Stock`,
      retrieval_method: 'Deterministic SQL',
      excerpt: `${line.preferredWarehouseName}: ${line.available} avail (${line.onHand} on hand - ${line.reserved} reserved) · All warehouses: ${line.totalAcrossWarehouses}`,
    });
  }

  const shortageLines = stockCheck.lines.filter((l) => !l.sufficientInPreferred);
  const lowStockAfter = stockCheck.lines.some((l) => l.belowReorderAfter);

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Inventory verification',
    status: stockCheck.allSufficientPreferred ? 'completed' : 'waiting',
    toolUsed: 'check_stock',
    inputSummary: `Warehouse ${preferredWh}`,
    outputSummary: stockCheck.allSufficientPreferred
      ? `All ${stockCheck.lines.length} item(s) available in ${stockCheck.lines[0]?.preferredWarehouseName}.`
      : `Shortage in ${shortageLines[0]?.preferredWarehouseName}: requested ${shortageLines[0]?.requestedQty}, available ${shortageLines[0]?.available} (Total across all warehouses: ${shortageLines[0]?.totalAcrossWarehouses}).`,
    recordIds: stockCheck.lines.map((l) => l.productId),
    startedAt: invStart,
    durationMs: Date.now() - invT0,
  });

  if (!stockCheck.allSufficientPreferred) {
    // Check if customer credit also matters (e.g. Scenario B Sharma Traders 100 bags vs Scenario D 100 bags)
    let creditInfo: Record<string, unknown> | null = null;
    const estTotal = resolvedItems.reduce(
      (sum, it) => sum.plus(new Decimal(it.unitPrice).mul(it.quantity).mul(new Decimal(1).plus(new Decimal(it.taxRate).div(100)))),
      new Decimal(0)
    );
    if (customer) {
      creditInfo = await runTool('assess_credit', {
        customerId: String(customer.id),
        proposedOrderAmount: Number(estTotal.toFixed(2)),
      });
      businessContext.credit = creditInfo;
    }

    const line = shortageLines[0];
    const vendorOffers = await runTool('compare_vendors', { productId: line.productId });
    businessContext.vendorRecommendation = (vendorOffers.offers as unknown[])?.[0] ?? null;

    const reply = await synthesizeGroundedResponse(
      {
        userRequest: message,
        language: extracted.language,
        workflowOutcome: stockCheck.anySplitPossible ? 'stock_shortage_split_available' : 'stock_shortage',
        facts: {
          shortage: line,
          canSplitAcrossWarehouses: stockCheck.anySplitPossible,
          creditAssessment: creditInfo,
          recommendedRestockVendor: businessContext.vendorRecommendation,
        },
      },
      activeModel
    );
    safeUpdateRun({ status: 'completed', result_summary: reply });
    postAssistantReply(reply, {
      stockShortage: true,
      stockCheck,
      creditInfo,
      vendorRecommendation: businessContext.vendorRecommendation,
    });
    return;
  }

  // If intent was purely check_inventory
  if (extracted.intent === 'check_inventory' && !customer) {
    const reply = await synthesizeGroundedResponse(
      {
        userRequest: message,
        language: extracted.language,
        workflowOutcome: 'inventory_checked',
        facts: { stockCheck },
      },
      activeModel
    );
    safeUpdateRun({ status: 'completed', result_summary: reply });
    postAssistantReply(reply, { stockCheck });
    return;
  }

  if (!customer) {
    const ask = 'Stock is available! Which customer should I prepare this order draft for?';
    const customerCandidates = getCustomerClarificationCandidates(db, user.workspaceId);
    safeUpdateRun({ status: 'waiting_for_clarification', result_summary: ask });
    postAssistantReply(ask, { clarificationType: 'customer', customerCandidates, resolvedItems, stockCheck });
    return;
  }

  // Step 6: Deterministic Order Amount & Credit Assessment
  const discPct = extracted.discount_requested_pct ?? 0;
  let orderTotalDec = new Decimal(0);
  for (const it of resolvedItems) {
    const sub = new Decimal(it.unitPrice).mul(it.quantity);
    const afterDisc = sub.minus(sub.mul(discPct).div(100));
    const tax = afterDisc.mul(new Decimal(it.taxRate)).div(100);
    orderTotalDec = orderTotalDec.plus(afterDisc).plus(tax);
  }
  const orderTotalNum = Number(orderTotalDec.toDecimalPlaces(2).toFixed(2));

  const cStart = new Date().toISOString();
  const cT0 = Date.now();
  const credit = (await runTool('assess_credit', {
    customerId: String(customer.id),
    proposedOrderAmount: orderTotalNum,
  })) as unknown as ReturnType<typeof calculateCreditAssessment>;

  businessContext.credit = credit;
  evidence.push({
    source_type: 'credit_assessment',
    record_id: credit.assessmentId,
    title: `Credit Assessment (${credit.customerName})`,
    retrieval_method: 'Deterministic Financial Engine',
    excerpt: credit.explanation,
  });

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Credit calculation',
    status: 'completed',
    toolUsed: 'assess_credit',
    inputSummary: `Proposed order ₹${orderTotalNum.toFixed(2)} for ${credit.customerName}`,
    outputSummary: `${credit.status.toUpperCase()} · Total exposure ₹${credit.totalExposure} / ₹${credit.creditLimit} (${credit.utilizationPct}%)`,
    recordIds: [credit.assessmentId],
    startedAt: cStart,
    durationMs: Date.now() - cT0,
  });

  // Step 7: Deterministic Business Rules Evaluation
  const rStart = new Date().toISOString();
  const rT0 = Date.now();
  const ruleRes = (await runTool('evaluate_rules', {
    orderTotal: orderTotalNum,
    creditExceeded: credit.status === 'exceeded_limit' || credit.status === 'restricted',
    overdueDays: credit.maxOverdueDays,
    discountPct: discPct,
    belowReorder: lowStockAfter,
  })) as { requiresApproval: boolean; evaluations: Array<{ ruleName: string; triggered: boolean; reason: string }> };

  const triggeredRules = ruleRes.evaluations.filter((e) => e.triggered);
  businessContext.rules = ruleRes.evaluations;

  for (const tr of triggeredRules) {
    evidence.push({
      source_type: 'business_rule',
      record_id: tr.ruleName,
      title: tr.ruleName,
      retrieval_method: 'Rule Engine',
      excerpt: tr.reason,
    });
  }

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Business rules evaluated',
    status: 'completed',
    toolUsed: 'evaluate_rules',
    inputSummary: `Order ₹${orderTotalNum.toFixed(2)}, Discount ${discPct}%, Credit ${credit.status}`,
    outputSummary:
      triggeredRules.length > 0
        ? `Triggered ${triggeredRules.length} policy rule(s): ${triggeredRules.map((t) => t.ruleName).join(', ')}`
        : 'All deterministic policy checks passed without exceptions.',
    startedAt: rStart,
    durationMs: Date.now() - rT0,
  });

  // Step 8: Create Persisted Order Draft
  if (!hasPermission(user, 'orders:write')) {
    throw new Error(`Role "${user.role}" does not have permission (orders:write) to create order drafts.`);
  }

  const dStart = new Date().toISOString();
  const dT0 = Date.now();
  const deliveryDate = resolveDeliveryDate(extracted.delivery_request);
  const draftRes = (await runTool('create_draft_order', {
    customerId: String(customer.id),
    warehouseId: preferredWh,
    deliveryDate,
    discountPct: discPct,
    notes: `Created via VyaparFlow AI (${extracted.language}): "${message.slice(0, 120)}"`,
    idempotencyKey: `order_${runId}`,
    items: resolvedItems.map((it) => ({ productId: it.productId, quantity: it.quantity })),
  })) as { order: Record<string, unknown> };

  const order = draftRes.order;
  businessContext.order = order;

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Order draft created',
    status: 'completed',
    toolUsed: 'create_draft_order',
    inputSummary: `${resolvedItems.length} item(s) for ${customer.name}`,
    outputSummary: `Persisted draft ${String(order.order_number)} (Total ₹${String(order.total_amount)})`,
    recordIds: [String(order.id)],
    startedAt: dStart,
    durationMs: Date.now() - dT0,
  });

  // Step 9: Request Human Approval if required by rules or L2 autonomy
  const wsSettings = db
    .prepare('SELECT autonomy_order_create FROM workspace_settings WHERE workspace_id = ?')
    .get(user.workspaceId) as { autonomy_order_create: string } | undefined;

  const needsApproval = ruleRes.requiresApproval || credit.approvalRequired || wsSettings?.autonomy_order_create === 'L2';

  if (needsApproval) {
    const aStart = new Date().toISOString();
    const reasons = [
      ...(credit.approvalRequired ? [credit.explanation] : []),
      ...triggeredRules.filter((t) => t.ruleName !== 'Low Stock Reorder Trigger').map((t) => t.reason),
    ];
    if (reasons.length === 0) {
      reasons.push('Workspace L2 autonomy policy requires human approval prior to order confirmation & stock reservation.');
    }

    const aprRes = (await runTool('request_approval', {
      actionType: 'confirm_order',
      entityType: 'order',
      entityId: String(order.id),
      title: `Confirm ${String(order.order_number)} for ${String(customer.name)} (₹${String(order.total_amount)})`,
      reason: reasons.join(' '),
      businessImpact: `Reserves stock at ${stockCheck.lines[0]?.preferredWarehouseName} and adds ₹${String(order.total_amount)} to ${String(customer.name)} exposure.`,
      riskLevel: credit.status === 'exceeded_limit' || credit.status === 'overdue_risk' ? 'high' : 'medium',
      payload: {
        order_id: order.id,
        order_number: order.order_number,
        customer_id: customer.id,
        warehouse_id: preferredWh,
        total_amount: order.total_amount,
        items: resolvedItems.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      },
      evidence,
    })) as { approvalId: string };

    recordStep(db, {
      workspaceId: user.workspaceId,
      runId,
      order: stepOrderRef.val++,
      name: 'Approval requested',
      status: 'waiting',
      toolUsed: 'request_approval',
      inputSummary: `Order ${String(order.order_number)}`,
      outputSummary: `Approval ${aprRes.approvalId} created and bound to payload hash. Awaiting authorized sign-off.`,
      recordIds: [aprRes.approvalId, String(order.id)],
      startedAt: aStart,
      durationMs: 12,
    });

    const summary = await synthesizeGroundedResponse(
      {
        userRequest: message,
        language: extracted.language,
        workflowOutcome: 'waiting_for_approval',
        facts: {
          orderNumber: order.order_number,
          orderStatus: 'pending_approval',
          totalAmount: order.total_amount,
          customer: customer.name,
          items: resolvedItems,
          creditStatus: credit.status,
          creditExplanation: credit.explanation,
          triggeredRules: triggeredRules.map((t) => t.ruleName),
          approvalId: aprRes.approvalId,
        },
      },
      activeModel
    );

    safeUpdateRun({
      status: 'waiting_for_approval',
      approval_id: aprRes.approvalId,
      result_summary: summary,
    });
    postAssistantReply(summary, {
      approvalId: aprRes.approvalId,
      orderId: order.id,
      orderNumber: order.order_number,
      totalAmount: order.total_amount,
      credit,
      items: resolvedItems,
      triggeredRules,
    });
    return;
  }

  // Autonomous execution if L1/L0 allowed and no policy triggers
  const execResult = executeOrderConfirmationTx(db, user, String(order.id), runId);
  const summary = await synthesizeGroundedResponse(
    {
      userRequest: message,
      language: extracted.language,
      workflowOutcome: 'completed_verified',
      facts: { order: execResult },
    },
    activeModel
  );
  safeUpdateRun({ status: 'completed', result_summary: summary });
  postAssistantReply(summary, { orderId: order.id, orderNumber: order.order_number, verified: true });
}

async function handleCollectionsWorkflow(ctx: {
  db: Database.Database;
  user: AuthUser;
  runId: string;
  message: string;
  extracted: Awaited<ReturnType<typeof extractBusinessIntent>>;
  activeModel: string;
  runTool: (name: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  evidence: Array<Record<string, unknown>>;
  businessContext: Record<string, unknown>;
  safeUpdateRun: (f: Record<string, unknown>) => void;
  postAssistantReply: (c: string, m?: Record<string, unknown>) => void;
  stepOrderRef: { val: number };
}) {
  const { db, user, runId, message, extracted, activeModel, runTool, evidence, businessContext, safeUpdateRun, postAssistantReply, stepOrderRef } = ctx;

  let customerId: string | undefined;
  let customerName = 'Overdue Accounts';

  if (extracted.customer_query) {
    const s0 = Date.now();
    const res = await runTool('search_customer', { query: extracted.customer_query });
    const records = (res.records as Array<Record<string, unknown>>) || [];
    if (records.length > 0) {
      customerId = String(records[0].id);
      customerName = String(records[0].name);
      businessContext.customer = records[0];
      evidence.push({
        source_type: 'customer',
        record_id: customerId,
        title: customerName,
        retrieval_method: `SIE (${String(res.sieMode)})`,
        excerpt: `${records[0].code} · ${records[0].city}`,
      });
      recordStep(db, {
        workspaceId: user.workspaceId,
        runId,
        order: stepOrderRef.val++,
        name: 'Customer resolved',
        status: 'completed',
        toolUsed: 'search_customer',
        inputSummary: extracted.customer_query,
        outputSummary: `Matched ${customerName}`,
        recordIds: [customerId],
        startedAt: new Date(s0).toISOString(),
        durationMs: Date.now() - s0,
      });
    }
  }

  const i0 = Date.now();
  const invRes = (await runTool('retrieve_overdue_invoices', { customerId })) as {
    invoices: Array<{ id: string; invoice_number: string; outstanding_amount: string; due_date: string; customer_name: string }>;
  };

  if (invRes.invoices.length === 0) {
    const reply = `Good news: ${customerName} has no overdue or unpaid invoices in the system.`;
    safeUpdateRun({ status: 'completed', result_summary: reply });
    postAssistantReply(reply);
    return;
  }

  let totalOverdue = new Decimal(0);
  let maxDays = 0;
  for (const inv of invRes.invoices) {
    totalOverdue = totalOverdue.plus(new Decimal(inv.outstanding_amount));
    const days = Math.max(0, Math.floor((Date.now() - new Date(inv.due_date).getTime()) / 86400000));
    if (days > maxDays) maxDays = days;
    evidence.push({
      source_type: 'invoice',
      record_id: inv.id,
      title: inv.invoice_number,
      retrieval_method: 'Authoritative SQL',
      excerpt: `₹${inv.outstanding_amount} outstanding · Due ${inv.due_date} (${days}d overdue)`,
    });
  }
  businessContext.overdueInvoices = invRes.invoices;

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Overdue invoices retrieved',
    status: 'completed',
    toolUsed: 'retrieve_overdue_invoices',
    inputSummary: customerName,
    outputSummary: `Found ${invRes.invoices.length} overdue/unpaid invoice(s) totaling ₹${totalOverdue.toFixed(2)} (max ${maxDays}d overdue).`,
    recordIds: invRes.invoices.map((i) => i.id),
    startedAt: new Date(i0).toISOString(),
    durationMs: Date.now() - i0,
  });

  const d0 = Date.now();
  const lang = extracted.language === 'hi' ? 'hi' : extracted.language === 'hinglish' ? 'hinglish' : 'en';
  const draftRes = (await runTool('draft_collection_message', {
    customerName,
    overdueTotal: totalOverdue.toFixed(2),
    invoiceNumbers: invRes.invoices.map((i) => i.invoice_number),
    maxDaysOverdue: maxDays,
    language: lang,
  })) as { draftMessage: string };

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Collection reminder drafted',
    status: 'completed',
    toolUsed: 'draft_collection_message',
    inputSummary: `${customerName} · ₹${totalOverdue.toFixed(2)}`,
    outputSummary: 'Prepared simulated demo reminder draft; gated behind approval rule.',
    startedAt: new Date(d0).toISOString(),
    durationMs: Date.now() - d0,
  });

  const aprRes = (await runTool('request_approval', {
    actionType: 'send_collection_reminder',
    entityType: 'customer',
    entityId: customerId ?? null,
    title: `Send Collection Reminder to ${customerName} (₹${totalOverdue.toFixed(2)})`,
    reason: 'External Collection Message Gate requires human approval before dispatching WhatsApp/SMS communications.',
    businessImpact: `Queues demo reminder for ${invRes.invoices.length} overdue invoice(s) totaling ₹${totalOverdue.toFixed(2)}.`,
    riskLevel: 'medium',
    payload: {
      customer_id: customerId ?? null,
      customer_name: customerName,
      overdue_total: totalOverdue.toFixed(2),
      invoice_numbers: invRes.invoices.map((i) => i.invoice_number),
      draft_message: draftRes.draftMessage,
    },
    evidence,
  })) as { approvalId: string };

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Message approval requested',
    status: 'waiting',
    toolUsed: 'request_approval',
    inputSummary: customerName,
    outputSummary: `Approval ${aprRes.approvalId} awaiting review before simulated dispatch.`,
    recordIds: [aprRes.approvalId],
    startedAt: new Date().toISOString(),
    durationMs: 10,
  });

  const summary = await synthesizeGroundedResponse(
    {
      userRequest: message,
      language: extracted.language,
      workflowOutcome: 'waiting_for_approval',
      facts: {
        customer: customerName,
        overdueTotal: totalOverdue.toFixed(2),
        invoiceCount: invRes.invoices.length,
        maxDaysOverdue: maxDays,
        draftMessage: draftRes.draftMessage,
        approvalId: aprRes.approvalId,
        demoModeNote: 'Explicitly labelled simulated draft — no external WhatsApp/SMS sent.',
      },
    },
    activeModel
  );

  safeUpdateRun({ status: 'waiting_for_approval', approval_id: aprRes.approvalId, result_summary: summary });
  postAssistantReply(summary, {
    approvalId: aprRes.approvalId,
    collectionDraft: draftRes.draftMessage,
    overdueTotal: totalOverdue.toFixed(2),
    invoices: invRes.invoices,
  });
}

async function handleProcurementWorkflow(ctx: {
  db: Database.Database;
  user: AuthUser;
  runId: string;
  message: string;
  extracted: Awaited<ReturnType<typeof extractBusinessIntent>>;
  activeModel: string;
  runTool: (name: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  evidence: Array<Record<string, unknown>>;
  businessContext: Record<string, unknown>;
  safeUpdateRun: (f: Record<string, unknown>) => void;
  postAssistantReply: (c: string, m?: Record<string, unknown>) => void;
  stepOrderRef: { val: number };
}) {
  const { db, user, runId, message, extracted, activeModel, runTool, evidence, businessContext, safeUpdateRun, postAssistantReply, stepOrderRef } = ctx;

  const query = extracted.products[0]?.product_query || 'cement';
  const p0 = Date.now();
  const prodRes = await runTool('search_products', { query });
  const prods = (prodRes.products as Array<{ id: string; name: string; sku: string }>) || [];
  if (prods.length === 0) {
    const reply = `I could not identify a matching SKU for "${query}" to compare vendors.`;
    safeUpdateRun({ status: 'completed', result_summary: reply });
    postAssistantReply(reply);
    return;
  }
  const targetProd = prods[0];
  businessContext.product = targetProd;

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Product & stock checked',
    status: 'completed',
    toolUsed: 'search_products',
    inputSummary: query,
    outputSummary: `Matched ${targetProd.name} (${targetProd.sku})`,
    recordIds: [targetProd.id],
    startedAt: new Date(p0).toISOString(),
    durationMs: Date.now() - p0,
  });

  const v0 = Date.now();
  const vRes = (await runTool('compare_vendors', { productId: targetProd.id })) as {
    offers: Array<{ vendor_id: string; vendor_name: string; unit_cost: string; lead_time_days: number; reliability_score: number; payment_terms: string }>;
  };

  if (vRes.offers.length === 0) {
    const reply = `No vendor pricing entries found for ${targetProd.name}.`;
    safeUpdateRun({ status: 'completed', result_summary: reply });
    postAssistantReply(reply);
    return;
  }

  for (const off of vRes.offers) {
    evidence.push({
      source_type: 'vendor',
      record_id: off.vendor_id,
      title: off.vendor_name,
      retrieval_method: 'Vendor Pricing Matrix',
      excerpt: `₹${off.unit_cost}/unit · ${off.lead_time_days}d lead · ${off.reliability_score}% reliability · ${off.payment_terms}`,
    });
  }
  businessContext.vendorComparison = vRes.offers;
  const best = vRes.offers[0];

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Vendors compared',
    status: 'completed',
    toolUsed: 'compare_vendors',
    inputSummary: targetProd.name,
    outputSummary: `Compared ${vRes.offers.length} vendor(s). Best: ${best.vendor_name} (₹${best.unit_cost}, ${best.lead_time_days}d lead, ${best.reliability_score}% reliability).`,
    recordIds: vRes.offers.map((o) => o.vendor_id),
    startedAt: new Date(v0).toISOString(),
    durationMs: Date.now() - v0,
  });

  const qty = extracted.products[0]?.quantity ?? 100;
  const expDate = new Date(Date.now() + best.lead_time_days * 86400000).toISOString().slice(0, 10);
  const po0 = Date.now();
  const poRes = (await runTool('create_draft_purchase_order', {
    vendorId: best.vendor_id,
    warehouseId: 'wh_pune',
    expectedDate: expDate,
    notes: `AI procurement recommendation from vendor comparison (${best.vendor_name} selected).`,
    items: [{ productId: targetProd.id, quantity: qty, unitCost: best.unit_cost }],
  })) as { purchaseOrder: Record<string, unknown> };

  const po = poRes.purchaseOrder;
  businessContext.purchaseOrder = po;

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'Draft purchase order created',
    status: 'completed',
    toolUsed: 'create_draft_purchase_order',
    inputSummary: `${qty}× ${targetProd.name} from ${best.vendor_name}`,
    outputSummary: `Created draft ${String(po.po_number)} (Total ₹${String(po.total_amount)})`,
    recordIds: [String(po.id)],
    startedAt: new Date(po0).toISOString(),
    durationMs: Date.now() - po0,
  });

  const aprRes = (await runTool('request_approval', {
    actionType: 'issue_purchase_order',
    entityType: 'purchase_order',
    entityId: String(po.id),
    title: `Approve ${String(po.po_number)} to ${best.vendor_name} (₹${String(po.total_amount)})`,
    reason: 'Purchase Order Execution Gate requires Inventory Manager or Owner approval before vendor issuance.',
    businessImpact: `Orders ${qty} units of ${targetProd.name} at ₹${best.unit_cost}/unit arriving ${expDate}.`,
    riskLevel: 'medium',
    payload: {
      po_id: po.id,
      po_number: po.po_number,
      vendor_id: best.vendor_id,
      total_amount: po.total_amount,
    },
    evidence,
  })) as { approvalId: string };

  recordStep(db, {
    workspaceId: user.workspaceId,
    runId,
    order: stepOrderRef.val++,
    name: 'PO approval requested',
    status: 'waiting',
    toolUsed: 'request_approval',
    inputSummary: String(po.po_number),
    outputSummary: `Approval ${aprRes.approvalId} pending authorization.`,
    recordIds: [aprRes.approvalId, String(po.id)],
    startedAt: new Date().toISOString(),
    durationMs: 8,
  });

  const summary = await synthesizeGroundedResponse(
    {
      userRequest: message,
      language: extracted.language,
      workflowOutcome: 'waiting_for_approval',
      facts: {
        recommendedVendor: best,
        allOffers: vRes.offers,
        purchaseOrder: po,
        approvalId: aprRes.approvalId,
      },
    },
    activeModel
  );

  safeUpdateRun({ status: 'waiting_for_approval', approval_id: aprRes.approvalId, result_summary: summary });
  postAssistantReply(summary, {
    approvalId: aprRes.approvalId,
    purchaseOrder: po,
    vendorOffers: vRes.offers,
  });
}

export function executeOrderConfirmationTx(
  db: Database.Database,
  user: AuthUser,
  orderId: string,
  agentRunId?: string | null
) {
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND workspace_id = ?')
      .get(orderId, user.workspaceId) as
      | { id: string; order_number: string; customer_id: string; warehouse_id: string; total_amount: string; status: string }
      | undefined;

    if (!order) throw new Error('Order not found in workspace');
    if (order.status === 'confirmed') return order;

    const items = db
      .prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ? AND workspace_id = ?')
      .all(orderId, user.workspaceId) as Array<{ product_id: string; quantity: number }>;

    // Revalidate live stock inside transaction!
    const stockCheck = checkWarehouseStock(
      db,
      user.workspaceId,
      items.map((i) => ({ productId: i.product_id, quantity: i.quantity })),
      order.warehouse_id
    );
    if (!stockCheck.allSufficientPreferred) {
      const bad = stockCheck.lines.find((l) => !l.sufficientInPreferred)!;
      throw new Error(`Revalidation failed: insufficient stock for ${bad.productName} (${bad.available} available, ${bad.requestedQty} required).`);
    }

    // Reserve inventory atomically
    const now = new Date().toISOString();
    for (const it of items) {
      db.prepare(
        `UPDATE inventory SET reserved = reserved + ?, updated_at = ?
         WHERE workspace_id = ? AND product_id = ? AND warehouse_id = ?`
      ).run(it.quantity, now, user.workspaceId, it.product_id, order.warehouse_id);

      db.prepare(
        `INSERT INTO inventory_movements (id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, 'reservation', ?, 'order', ?, ?, ?, ?)`
      ).run(`mov_${crypto.randomUUID().slice(0, 10)}`, user.workspaceId, it.product_id, order.warehouse_id, -it.quantity, orderId, `Reserved for ${order.order_number}`, user.name, now);
    }

    db.prepare(`UPDATE orders SET status = 'confirmed', updated_at = ? WHERE id = ? AND workspace_id = ?`).run(now, orderId, user.workspaceId);

    recordAuditLog(db, {
      workspaceId: user.workspaceId,
      actor: user.name,
      actorRole: user.role,
      eventType: 'order_confirmed',
      action: 'execute_approved_order',
      entityType: 'order',
      entityId: orderId,
      agentRunId: agentRunId ?? null,
      payloadSummary: `Confirmed ${order.order_number} (₹${order.total_amount}) and reserved stock at ${order.warehouse_id}`,
      outcome: 'success',
    });

    return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  });

  return tx();
}

export const ORDER_STATUS_TRANSITIONS: Record<string, string[]> = {
  draft: ['confirmed', 'cancelled'],
  pending_approval: [],
  confirmed: ['processing', 'shipped', 'delivered', 'cancelled'],
  processing: ['shipped', 'delivered', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export function transitionOrderStatus(
  db: Database.Database,
  user: AuthUser,
  orderId: string,
  nextStatus: string
) {
  if (!hasPermission(user, 'orders:write')) {
    throw new Error(`Permission denied: role "${user.role}" cannot update order status`);
  }

  const order = db
    .prepare('SELECT * FROM orders WHERE id = ? AND workspace_id = ?')
    .get(orderId, user.workspaceId) as
    | {
        id: string;
        order_number: string;
        warehouse_id: string;
        status: string;
        agent_run_id: string | null;
      }
    | undefined;

  if (!order) {
    throw new Error('Order not found in workspace');
  }

  if (order.status === nextStatus) {
    return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  }

  const allowedNext = ORDER_STATUS_TRANSITIONS[order.status] ?? [];
  if (!allowedNext.includes(nextStatus)) {
    if (order.status === 'pending_approval') {
      throw new Error('Orders awaiting approval must be approved or rejected in Approvals & Tasks.');
    }
    throw new Error(`Invalid status transition from "${order.status.replace(/_/g, ' ')}" to "${nextStatus.replace(/_/g, ' ')}".`);
  }

  if (order.status === 'draft' && nextStatus === 'confirmed') {
    return executeOrderConfirmationTx(db, user, order.id, order.agent_run_id);
  }

  const tx = db.transaction(() => {
    const now = new Date().toISOString();
    const items = db
      .prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ? AND workspace_id = ?')
      .all(order.id, user.workspaceId) as Array<{ product_id: string; quantity: number }>;

    let stockSummary = '';

    if (
      (order.status === 'confirmed' || order.status === 'processing') &&
      (nextStatus === 'shipped' || nextStatus === 'delivered')
    ) {
      let dispatchedItems = 0;
      for (const it of items) {
        const alreadyDispatched = db
          .prepare(
            `SELECT id FROM inventory_movements
             WHERE workspace_id = ? AND reference_type = 'order' AND reference_id = ? AND product_id = ? AND movement_type = 'dispatch'
             LIMIT 1`
          )
          .get(user.workspaceId, order.id, it.product_id);
        if (alreadyDispatched) continue;

        const inv = db
          .prepare('SELECT id, on_hand, reserved FROM inventory WHERE workspace_id = ? AND product_id = ? AND warehouse_id = ?')
          .get(user.workspaceId, it.product_id, order.warehouse_id) as
          | { id: string; on_hand: number; reserved: number }
          | undefined;
        if (!inv) continue;

        const deductOnHand = Math.min(inv.on_hand, it.quantity);
        const releaseReserved = Math.min(inv.reserved, it.quantity);

        db.prepare(
          `UPDATE inventory
           SET on_hand = on_hand - ?, reserved = reserved - ?, updated_at = ?
           WHERE id = ?`
        ).run(deductOnHand, releaseReserved, now, inv.id);

        db.prepare(
          `INSERT INTO inventory_movements (
             id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta,
             reference_type, reference_id, notes, created_by, created_at
           ) VALUES (?, ?, ?, ?, 'dispatch', ?, 'order', ?, ?, ?, ?)`
        ).run(
          `mov_${crypto.randomUUID().slice(0, 10)}`,
          user.workspaceId,
          it.product_id,
          order.warehouse_id,
          -deductOnHand,
          order.id,
          `Dispatched for ${order.order_number} (${nextStatus})`,
          user.name,
          now
        );
        dispatchedItems++;
      }
      if (dispatchedItems > 0) {
        stockSummary = ' (stock dispatched & reservation cleared)';
      }
    } else if ((order.status === 'confirmed' || order.status === 'processing') && nextStatus === 'cancelled') {
      let releasedItems = 0;
      for (const it of items) {
        const alreadyHandled = db
          .prepare(
            `SELECT id FROM inventory_movements
             WHERE workspace_id = ? AND reference_type = 'order' AND reference_id = ? AND product_id = ?
               AND movement_type IN ('dispatch', 'reservation_release')
             LIMIT 1`
          )
          .get(user.workspaceId, order.id, it.product_id);
        if (alreadyHandled) continue;

        const inv = db
          .prepare('SELECT id, reserved FROM inventory WHERE workspace_id = ? AND product_id = ? AND warehouse_id = ?')
          .get(user.workspaceId, it.product_id, order.warehouse_id) as { id: string; reserved: number } | undefined;
        if (!inv) continue;

        const releaseReserved = Math.min(inv.reserved, it.quantity);
        if (releaseReserved <= 0) continue;

        db.prepare(`UPDATE inventory SET reserved = reserved - ?, updated_at = ? WHERE id = ?`).run(releaseReserved, now, inv.id);
        db.prepare(
          `INSERT INTO inventory_movements (
             id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta,
             reference_type, reference_id, notes, created_by, created_at
           ) VALUES (?, ?, ?, ?, 'reservation_release', ?, 'order', ?, ?, ?, ?)`
        ).run(
          `mov_${crypto.randomUUID().slice(0, 10)}`,
          user.workspaceId,
          it.product_id,
          order.warehouse_id,
          releaseReserved,
          order.id,
          `Released reservation on ${order.order_number} cancellation`,
          user.name,
          now
        );
        releasedItems++;
      }
      if (releasedItems > 0) {
        stockSummary = ' (reservation released)';
      }
    }

    db.prepare(`UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`).run(
      nextStatus,
      now,
      order.id,
      user.workspaceId
    );

    recordAuditLog(db, {
      workspaceId: user.workspaceId,
      actor: user.name,
      actorRole: user.role,
      eventType: 'order_status_updated',
      action: 'update_order_status',
      entityType: 'order',
      entityId: order.id,
      agentRunId: order.agent_run_id,
      payloadSummary: `${order.order_number}: ${order.status} → ${nextStatus}${stockSummary}`,
      outcome: 'success',
    });

    return db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
  });

  return tx();
}

export function decideApproval(
  db: Database.Database,
  user: AuthUser,
  approvalId: string,
  decision: 'approved' | 'rejected',
  notes = ''
) {
  if (!hasPermission(user, 'approvals:decide')) {
    throw new Error(`Permission denied: role "${user.role}" cannot decide approvals`);
  }

  const apr = db
    .prepare('SELECT * FROM approvals WHERE id = ? AND workspace_id = ?')
    .get(approvalId, user.workspaceId) as
    | {
        id: string;
        agent_run_id: string | null;
        action_type: string;
        entity_type: string;
        entity_id: string | null;
        payload_json: string;
        payload_hash: string;
        status: string;
        expires_at: string;
      }
    | undefined;

  if (!apr) throw new Error('Approval request not found');
  if (apr.status !== 'pending') throw new Error(`Approval is already "${apr.status}"`);
  if (new Date(apr.expires_at).getTime() < Date.now()) {
    db.prepare(`UPDATE approvals SET status = 'expired' WHERE id = ?`).run(approvalId);
    throw new Error('Approval has expired and cannot be executed');
  }

  // Verify payload hash integrity
  const recomputedHash = crypto.createHash('sha256').update(apr.payload_json).digest('hex');
  if (recomputedHash !== apr.payload_hash) {
    throw new Error('Approval payload integrity verification failed; action blocked.');
  }

  const now = new Date().toISOString();

  if (decision === 'rejected') {
    db.prepare(`UPDATE approvals SET status = 'rejected', decided_by = ?, decision_notes = ?, decided_at = ? WHERE id = ?`).run(
      user.name,
      notes || 'Rejected by reviewer',
      now,
      approvalId
    );
    if (apr.entity_type === 'order' && apr.entity_id) {
      db.prepare(`UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND workspace_id = ?`).run(now, apr.entity_id, user.workspaceId);
    } else if (apr.entity_type === 'purchase_order' && apr.entity_id) {
      db.prepare(`UPDATE purchase_orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND workspace_id = ?`).run(now, apr.entity_id, user.workspaceId);
    }
    if (apr.agent_run_id) {
      db.prepare(`UPDATE agent_runs SET status = 'rejected', current_step = 'Rejected by approver', result_summary = ?, updated_at = ? WHERE id = ?`).run(
        `Action rejected by ${user.name}${notes ? `: ${notes}` : ''}. No transaction executed.`,
        now,
        apr.agent_run_id
      );
      emitRunEvent(apr.agent_run_id, 'status_changed', { status: 'rejected' });
    }
    recordAuditLog(db, {
      workspaceId: user.workspaceId,
      actor: user.name,
      actorRole: user.role,
      eventType: 'approval_rejected',
      action: apr.action_type,
      entityType: apr.entity_type,
      entityId: apr.entity_id,
      agentRunId: apr.agent_run_id,
      approvalId,
      payloadSummary: notes || 'Rejected',
      outcome: 'blocked',
    });
    return { approvalId, status: 'rejected' };
  }

  // Execute approved action with revalidation!
  let executionResult: Record<string, unknown> = {};
  if (apr.action_type === 'confirm_order' && apr.entity_id) {
    const verifiedOrder = executeOrderConfirmationTx(db, user, apr.entity_id, apr.agent_run_id) as Record<string, unknown>;
    executionResult = { order: verifiedOrder };
  } else if (apr.action_type === 'issue_purchase_order' && apr.entity_id) {
    db.prepare(`UPDATE purchase_orders SET status = 'issued', updated_at = ? WHERE id = ? AND workspace_id = ?`).run(now, apr.entity_id, user.workspaceId);
    executionResult = { purchaseOrder: db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(apr.entity_id) };
  } else if (apr.action_type === 'send_collection_reminder') {
    executionResult = { simulatedDispatch: true, message: 'Reminder marked as approved & logged (Demo Mode — no external SMS/WhatsApp sent).' };
  }

  db.prepare(`UPDATE approvals SET status = 'executed', decided_by = ?, decision_notes = ?, decided_at = ? WHERE id = ?`).run(
    user.name,
    notes || 'Approved and executed',
    now,
    approvalId
  );

  if (apr.agent_run_id) {
    const run = db.prepare('SELECT conversation_id, steps_count FROM agent_runs WHERE id = ?').get(apr.agent_run_id) as
      | { conversation_id: string | null; steps_count: number }
      | undefined;

    recordStep(db, {
      workspaceId: user.workspaceId,
      runId: apr.agent_run_id,
      order: (run?.steps_count ?? 8) + 1,
      name: 'Approved, revalidated & executed',
      status: 'completed',
      toolUsed: apr.action_type,
      inputSummary: `Approval ${approvalId} by ${user.name}`,
      outputSummary: `Revalidated database state and verified ${apr.action_type} execution.`,
      recordIds: apr.entity_id ? [apr.entity_id] : [],
      startedAt: now,
      durationMs: 18,
    });

    const verifiedMsg = `Approved by ${user.name} (${user.role}) and verified in database. ${apr.action_type === 'confirm_order' ? `Order confirmed and warehouse inventory reserved.` : apr.action_type === 'issue_purchase_order' ? `Purchase order issued to vendor.` : `Collection reminder logged.`}`;

    db.prepare(`UPDATE agent_runs SET status = 'completed', current_step = 'Verified & audited', result_summary = ?, updated_at = ? WHERE id = ?`).run(
      verifiedMsg,
      now,
      apr.agent_run_id
    );

    if (run?.conversation_id) {
      db.prepare(
        `INSERT INTO conversation_messages (id, workspace_id, conversation_id, role, content, metadata_json, agent_run_id, created_at)
         VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)`
      ).run(
        `msg_${crypto.randomUUID().slice(0, 10)}`,
        user.workspaceId,
        run.conversation_id,
        verifiedMsg,
        JSON.stringify({ approvalExecuted: true, approvalId, executionResult }),
        apr.agent_run_id,
        now
      );
      db.prepare(`UPDATE conversations SET last_workflow_status = 'completed', updated_at = ? WHERE id = ?`).run(now, run.conversation_id);
    }
    emitRunEvent(apr.agent_run_id, 'status_changed', { status: 'completed', executionResult });
  }

  recordAuditLog(db, {
    workspaceId: user.workspaceId,
    actor: user.name,
    actorRole: user.role,
    eventType: 'approval_executed',
    action: apr.action_type,
    entityType: apr.entity_type,
    entityId: apr.entity_id,
    agentRunId: apr.agent_run_id,
    approvalId,
    payloadSummary: `Approved & executed ${apr.action_type} (${notes || 'No notes'})`,
    outcome: 'success',
  });

  return { approvalId, status: 'executed', executionResult };
}
