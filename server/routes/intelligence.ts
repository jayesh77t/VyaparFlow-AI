import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { getDb } from '../db/schema.ts';
import { requireAuth, requirePermission } from '../services/auth.ts';
import { decideApproval, runEventBus, startAgentWorkflow } from '../services/orchestrator.ts';
import { SIEService } from '../services/sie.ts';
import { runEvaluationBenchmark } from '../services/benchmark.ts';
import { TOOL_REGISTRY } from '../services/tools.ts';
import { getGroqModels, isGroqConfigured, listGroqModels, resolveGroqTextModel, transcribeVoiceRecording } from '../services/groq.ts';
import { recordAuditLog } from '../services/guardrails.ts';

const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

export const intelligenceRouter = Router();

// --- AI AGENT WORKSPACE & SSE STREAM ---
intelligenceRouter.get('/agent/conversations', requireAuth, (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const conversations = db
    .prepare('SELECT * FROM conversations WHERE workspace_id = ? ORDER BY updated_at DESC')
    .all(wsId);
  res.json({ conversations });
});

intelligenceRouter.get('/agent/conversations/:id', requireAuth, (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND workspace_id = ?')
    .get(req.params.id, wsId);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  const messages = db
    .prepare('SELECT * FROM conversation_messages WHERE conversation_id = ? AND workspace_id = ? ORDER BY created_at ASC')
    .all(req.params.id, wsId);
  const runs = db
    .prepare('SELECT * FROM agent_runs WHERE conversation_id = ? AND workspace_id = ? ORDER BY created_at DESC')
    .all(req.params.id, wsId);
  res.json({ conversation: conv, messages, runs });
});

intelligenceRouter.post('/agent/runs', requireAuth, requirePermission('agent:run'), async (req, res) => {
  try {
    const { conversationId, message, documentId, clarificationSelection } = req.body || {};
    if (!message || !String(message).trim()) {
      res.status(400).json({ error: 'Message text is required' });
      return;
    }
    const db = getDb();
    const started = await startAgentWorkflow(db, req.authUser!, {
      conversationId,
      message: String(message),
      documentId,
      clarificationSelection,
    });
    res.status(202).json(started);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start agent workflow' });
  }
});

intelligenceRouter.get('/agent/runs/:id', requireAuth, (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const run = db
    .prepare('SELECT * FROM agent_runs WHERE id = ? AND workspace_id = ?')
    .get(req.params.id, wsId);
  if (!run) {
    res.status(404).json({ error: 'Agent run not found' });
    return;
  }
  const steps = db
    .prepare('SELECT * FROM agent_run_steps WHERE agent_run_id = ? AND workspace_id = ? ORDER BY step_order ASC')
    .all(req.params.id, wsId);
  const toolExecutions = db
    .prepare('SELECT * FROM agent_tool_executions WHERE agent_run_id = ? AND workspace_id = ? ORDER BY created_at ASC')
    .all(req.params.id, wsId);
  const sieOperations = new SIEService(db, wsId).getExecutionMetadata(String(req.params.id));
  const approval = (run as { approval_id?: string }).approval_id
    ? db.prepare('SELECT * FROM approvals WHERE id = ? AND workspace_id = ?').get((run as { approval_id: string }).approval_id, wsId)
    : null;
  res.json({ run, steps, toolExecutions, sieOperations, approval });
});

intelligenceRouter.get('/agent/runs/:id/stream', requireAuth, (req, res) => {
  const runId = String(req.params.id);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ eventType: 'connected', runId })}\n\n`);

  const onEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  runEventBus.on(`run:${runId}`, onEvent);

  const heartbeat = setInterval(() => {
    res.write(`: heartbeat\n\n`);
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    runEventBus.off(`run:${runId}`, onEvent);
  });
});

intelligenceRouter.post('/agent/runs/:id/cancel', requireAuth, requirePermission('agent:run'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const now = new Date().toISOString();
  db.prepare(`UPDATE agent_runs SET status = 'cancelled', current_step = 'Cancelled by user', updated_at = ? WHERE id = ? AND workspace_id = ? AND status IN ('queued', 'running', 'waiting_for_clarification', 'waiting_for_approval')`).run(
    now,
    req.params.id,
    wsId
  );
  res.json({ ok: true });
});

intelligenceRouter.post('/agent/transcribe', requireAuth, requirePermission('agent:run'), audioUpload.single('audio'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Audio recording file is required' });
      return;
    }
    if (!isGroqConfigured()) {
      res.status(503).json({ error: 'GROQ_API_KEY not configured in Settings > Secrets for audio transcription' });
      return;
    }
    const transcript = await transcribeVoiceRecording(req.file.mimetype, req.file.buffer.toString('base64'));
    res.json({ transcript });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Transcription failed' });
  }
});

// --- APPROVALS & TASKS ---
intelligenceRouter.get('/approvals', requireAuth, requirePermission('approvals:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM approvals WHERE workspace_id = ? ORDER BY CASE status WHEN \'pending\' THEN 0 ELSE 1 END, created_at DESC')
    .all(req.authUser!.workspaceId);
  res.json({ approvals: rows });
});

intelligenceRouter.post('/approvals/:id/decision', requireAuth, requirePermission('approvals:decide'), (req, res) => {
  try {
    const { decision, notes } = req.body || {};
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be "approved" or "rejected"' });
      return;
    }
    const result = decideApproval(getDb(), req.authUser!, String(req.params.id), decision, notes ? String(notes) : '');
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Approval decision failed' });
  }
});

intelligenceRouter.get('/tasks', requireAuth, requirePermission('tasks:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const tasks = db.prepare('SELECT * FROM tasks WHERE workspace_id = ? ORDER BY created_at DESC').all(wsId);
  const comments = db.prepare('SELECT * FROM task_comments WHERE workspace_id = ? ORDER BY created_at ASC').all(wsId);
  res.json({ tasks, comments });
});

intelligenceRouter.post('/tasks', requireAuth, requirePermission('tasks:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { task_type, title, description, priority, assignee, due_date, related_entity_type, related_entity_id } = req.body || {};
  if (!title) {
    res.status(400).json({ error: 'Task title is required' });
    return;
  }
  const id = `tsk_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(
    `INSERT INTO tasks (id, workspace_id, task_type, title, description, priority, assignee, related_entity_type, related_entity_id, status, due_date, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`
  ).run(
    id,
    wsId,
    task_type || 'Operations Task',
    title,
    description || '',
    priority || 'medium',
    assignee || req.authUser!.name,
    related_entity_type || null,
    related_entity_id || null,
    due_date || new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    req.authUser!.name,
    new Date().toISOString()
  );
  res.status(201).json({ task: db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) });
});

intelligenceRouter.patch('/tasks/:id', requireAuth, requirePermission('tasks:write'), (req, res) => {
  const db = getDb();
  const { status } = req.body || {};
  if (!['open', 'in_progress', 'completed', 'cancelled'].includes(status)) {
    res.status(400).json({ error: 'Invalid task status' });
    return;
  }
  db.prepare('UPDATE tasks SET status = ? WHERE id = ? AND workspace_id = ?').run(status, req.params.id, req.authUser!.workspaceId);
  res.json({ task: db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) });
});

intelligenceRouter.post('/tasks/:id/comments', requireAuth, requirePermission('tasks:write'), (req, res) => {
  const db = getDb();
  const { comment } = req.body || {};
  if (!comment) {
    res.status(400).json({ error: 'Comment text required' });
    return;
  }
  const id = `tc_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare('INSERT INTO task_comments (id, workspace_id, task_id, author, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    req.authUser!.workspaceId,
    req.params.id,
    req.authUser!.name,
    String(comment),
    new Date().toISOString()
  );
  res.status(201).json({ comment: db.prepare('SELECT * FROM task_comments WHERE id = ?').get(id) });
});

// --- BUSINESS RULES & GUARDRAILS ---
intelligenceRouter.get('/rules', requireAuth, requirePermission('rules:read'), (req, res) => {
  const db = getDb();
  const rules = db.prepare('SELECT * FROM business_rules WHERE workspace_id = ? ORDER BY priority ASC').all(req.authUser!.workspaceId);
  res.json({ rules });
});

intelligenceRouter.post('/rules', requireAuth, requirePermission('rules:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { name, description, category, field, operator, value, action_type, priority } = req.body || {};
  if (!name || !category || !field) {
    res.status(400).json({ error: 'Rule name, category, and condition field are required' });
    return;
  }
  const id = `rule_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO business_rules (id, workspace_id, name, description, category, enabled, condition_json, action_type, priority, version, updated_by, effective_date, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 1, ?, ?, ?)`
  ).run(id, wsId, name, description || '', category, JSON.stringify({ field, operator: operator || 'gt', value }), action_type || 'require_approval', Number(priority || 20), req.authUser!.name, now.slice(0, 10), now);
  res.status(201).json({ rule: db.prepare('SELECT * FROM business_rules WHERE id = ?').get(id) });
});

intelligenceRouter.patch('/rules/:id', requireAuth, requirePermission('rules:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const existing = db.prepare('SELECT * FROM business_rules WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId) as { version: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Rule not found' });
    return;
  }
  const { enabled } = req.body || {};
  db.prepare('UPDATE business_rules SET enabled = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?').run(
    enabled ? 1 : 0,
    existing.version + 1,
    req.authUser!.name,
    new Date().toISOString(),
    req.params.id,
    wsId
  );
  res.json({ rule: db.prepare('SELECT * FROM business_rules WHERE id = ?').get(req.params.id) });
});

intelligenceRouter.get('/guardrails', requireAuth, requirePermission('guardrails:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const securityEvents = db.prepare('SELECT * FROM security_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50').all(wsId);
  const settings = db.prepare('SELECT * FROM workspace_settings WHERE workspace_id = ?').get(wsId);
  const tools = Object.values(TOOL_REGISTRY).map((t) => ({
    name: t.name,
    category: t.category,
    description: t.description,
    requiredPermission: t.requiredPermission,
    riskLevel: t.riskLevel,
    requiresApproval: t.requiresApproval,
    timeoutMs: t.timeoutMs,
  }));
  res.json({ securityEvents, settings, tools });
});

// --- SIE INTELLIGENCE & BENCHMARKS ---
intelligenceRouter.get('/sie/status', requireAuth, requirePermission('sie:read'), async (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const sie = new SIEService(db, wsId);
  const health = await sie.health_check();
  const ops = db.prepare('SELECT * FROM sie_operations WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 60').all(wsId) as Array<{
    status: string;
    latency_ms: number;
    operation_type: string;
  }>;
  const okOps = ops.filter((o) => o.status === 'success');
  const failedOps = ops.filter((o) => o.status === 'failed');
  const avgLatency = ops.length > 0 ? Math.round(ops.reduce((s, o) => s + o.latency_ms, 0) / ops.length) : 0;

  res.json({
    health,
    groqConfigured: isGroqConfigured(),
    groqModels: getGroqModels(db, wsId),
    stats: {
      totalOperations: ops.length,
      successfulOperations: okOps.length,
      failedOperations: failedOps.length,
      avgLatencyMs: avgLatency,
    },
    operations: ops,
  });
});

intelligenceRouter.post('/sie/config', requireAuth, requirePermission('sie:manage'), async (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const { sie_base_url, sie_api_key, sie_encode_model, sie_rerank_model, sie_extract_model } = req.body || {};
  const current = db.prepare('SELECT * FROM integration_settings WHERE workspace_id = ?').get(wsId) as { sie_api_key: string } | undefined;
  const nextKey = sie_api_key === 'KEEP_EXISTING' ? current?.sie_api_key || '' : String(sie_api_key || '');

  db.prepare(
    `UPDATE integration_settings
     SET sie_base_url = ?, sie_api_key = ?, sie_encode_model = ?, sie_rerank_model = ?, sie_extract_model = ?, updated_at = ?
     WHERE workspace_id = ?`
  ).run(
    String(sie_base_url || 'https://api.superlinked.com').trim(),
    nextKey,
    String(sie_encode_model || 'sentence-transformers/all-MiniLM-L6-v2').trim(),
    String(sie_rerank_model || 'cross-encoder/ms-marco-MiniLM-L-6-v2').trim(),
    String(sie_extract_model || 'superlinked/extract-v1').trim(),
    new Date().toISOString(),
    wsId
  );

  recordAuditLog(db, {
    workspaceId: wsId,
    actor: req.authUser!.name,
    actorRole: req.authUser!.role,
    eventType: 'sie_config_updated',
    action: 'update_sie_config',
    entityType: 'integration_settings',
    entityId: wsId,
    payloadSummary: `Updated SIE Base URL (${sie_base_url}) & models (API key redacted)`,
    outcome: 'success',
  });

  const health = await new SIEService(db, wsId).health_check();
  res.json({ health });
});

intelligenceRouter.get('/benchmarks', requireAuth, requirePermission('sie:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const cases = db.prepare('SELECT * FROM benchmark_cases WHERE workspace_id = ?').all(wsId);
  const runs = db.prepare('SELECT * FROM benchmark_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 10').all(wsId);
  let latestResults: unknown[] = [];
  if (runs.length > 0) {
    const latestRunId = (runs[0] as { id: string }).id;
    latestResults = db
      .prepare(
        `SELECT br.*, bc.query, bc.category, bc.is_ambiguous
         FROM benchmark_results br JOIN benchmark_cases bc ON bc.id = br.case_id
         WHERE br.benchmark_run_id = ? AND br.workspace_id = ?`
      )
      .all(latestRunId, wsId);
  }
  res.json({ cases, runs, latestResults });
});

intelligenceRouter.post('/benchmarks/run', requireAuth, requirePermission('benchmarks:run'), async (req, res) => {
  try {
    const result = await runEvaluationBenchmark(getDb(), req.authUser!.workspaceId, req.authUser!.name);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Benchmark failed' });
  }
});

// --- ANALYTICS, ACTIVITY, AUDIT, NOTIFICATIONS, SETTINGS ---
intelligenceRouter.get('/analytics', requireAuth, requirePermission('analytics:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;

  const salesByCategory = db
    .prepare(
      `SELECT p.category, ROUND(SUM(CAST(oi.line_total AS REAL)), 2) as revenue, SUM(oi.quantity) as units
       FROM order_items oi JOIN products p ON p.id = oi.product_id JOIN orders o ON o.id = oi.order_id
       WHERE oi.workspace_id = ? AND o.status != 'cancelled'
       GROUP BY p.category ORDER BY revenue DESC`
    )
    .all(wsId);

  const warehouseBreakdown = db
    .prepare(
      `SELECT w.name as warehouse, SUM(i.on_hand) as on_hand, SUM(i.reserved) as reserved,
              ROUND(SUM(i.on_hand * CAST(p.cost_price AS REAL)), 2) as stock_value
       FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id JOIN products p ON p.id = i.product_id
       WHERE i.workspace_id = ? GROUP BY w.id`
    )
    .all(wsId);

  const vendorPerf = db
    .prepare(
      `SELECT v.name, v.avg_lead_time_days, v.reliability_score,
              COALESCE((SELECT SUM(CAST(po.total_amount AS REAL)) FROM purchase_orders po WHERE po.vendor_id = v.id), 0) as purchase_volume
       FROM vendors v WHERE v.workspace_id = ? ORDER BY purchase_volume DESC`
    )
    .all(wsId);

  const agentStats = db
    .prepare(
      `SELECT status, COUNT(*) as count, ROUND(AVG(duration_ms), 0) as avg_duration_ms
       FROM agent_runs WHERE workspace_id = ? GROUP BY status`
    )
    .all(wsId);

  const toolUsage = db
    .prepare(
      `SELECT tool_name, COUNT(*) as calls, ROUND(AVG(duration_ms), 0) as avg_ms
       FROM agent_tool_executions WHERE workspace_id = ? GROUP BY tool_name ORDER BY calls DESC`
    )
    .all(wsId);

  res.json({ salesByCategory, warehouseBreakdown, vendorPerf, agentStats, toolUsage });
});

intelligenceRouter.get('/activity', requireAuth, (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const runs = db.prepare('SELECT * FROM agent_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50').all(wsId);
  res.json({ runs });
});

intelligenceRouter.get('/audit', requireAuth, requirePermission('audit:read'), (req, res) => {
  const db = getDb();
  const logs = db.prepare('SELECT * FROM audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100').all(req.authUser!.workspaceId);
  res.json({ logs });
});

intelligenceRouter.get('/notifications', requireAuth, (req, res) => {
  const db = getDb();
  const notifications = db.prepare('SELECT * FROM notifications WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30').all(req.authUser!.workspaceId);
  res.json({ notifications });
});

intelligenceRouter.post('/notifications/read-all', requireAuth, (req, res) => {
  getDb().prepare('UPDATE notifications SET is_read = 1 WHERE workspace_id = ?').run(req.authUser!.workspaceId);
  res.json({ ok: true });
});

intelligenceRouter.get('/settings', requireAuth, requirePermission('settings:read'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const workspace = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId);
  const workspaceSettings = db.prepare('SELECT * FROM workspace_settings WHERE workspace_id = ?').get(wsId);
  const members = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.is_active, wm.role
       FROM workspace_memberships wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = ? ORDER BY u.name ASC`
    )
    .all(wsId);
  const integration = db
    .prepare('SELECT groq_text_model FROM integration_settings WHERE workspace_id = ?')
    .get(wsId) as { groq_text_model?: string } | undefined;
  res.json({
    workspace,
    workspaceSettings,
    members,
    groqConfigured: isGroqConfigured(),
    groqModels: getGroqModels(db, wsId),
    groqWorkspaceOverride: integration?.groq_text_model || '',
  });
});

intelligenceRouter.get('/groq/models', requireAuth, async (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const integration = db
    .prepare('SELECT groq_text_model FROM integration_settings WHERE workspace_id = ?')
    .get(wsId) as { groq_text_model?: string } | undefined;

  const activeModel = resolveGroqTextModel(db, wsId);
  const workspaceOverride = integration?.groq_text_model || '';

  if (!isGroqConfigured()) {
    res.json({
      groqConfigured: false,
      activeModel,
      workspaceOverride,
      models: [],
      error: null,
    });
    return;
  }

  try {
    const models = await listGroqModels(forceRefresh);
    res.json({
      groqConfigured: true,
      activeModel,
      workspaceOverride,
      models,
      error: null,
    });
  } catch (err) {
    res.json({
      groqConfigured: true,
      activeModel,
      workspaceOverride,
      models: [],
      error: err instanceof Error ? err.message : 'Unable to fetch Groq account models',
    });
  }
});

intelligenceRouter.patch('/groq/model', requireAuth, requirePermission('settings:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const rawModel = req.body?.model;
  if (typeof rawModel !== 'string') {
    res.status(400).json({ error: 'Model value must be a string (use empty string to reset to .env/default)' });
    return;
  }
  const cleanModel = rawModel.trim();
  if (cleanModel.length > 140) {
    res.status(400).json({ error: 'Model ID is too long' });
    return;
  }

  db.prepare('UPDATE integration_settings SET groq_text_model = ?, updated_at = ? WHERE workspace_id = ?').run(
    cleanModel,
    new Date().toISOString(),
    wsId
  );

  recordAuditLog(db, {
    workspaceId: wsId,
    actor: req.authUser!.name,
    actorRole: req.authUser!.role,
    eventType: 'groq_model_updated',
    action: 'update_groq_model',
    entityType: 'integration_settings',
    entityId: wsId,
    payloadSummary: cleanModel ? `Set workspace Groq text model to ${cleanModel}` : 'Reset workspace Groq text model to .env/default',
    outcome: 'success',
  });

  res.json({
    activeModel: resolveGroqTextModel(db, wsId),
    workspaceOverride: cleanModel,
    groqModels: getGroqModels(db, wsId),
  });
});

intelligenceRouter.patch('/settings', requireAuth, requirePermission('settings:write'), (req, res) => {
  const db = getDb();
  const wsId = req.authUser!.workspaceId;
  const {
    max_steps_per_run,
    max_tool_calls_per_run,
    autonomy_order_create,
    autonomy_po_create,
    autonomy_collection_msg,
    high_value_order_threshold,
    max_auto_discount_pct,
  } = req.body || {};

  db.prepare(
    `UPDATE workspace_settings
     SET max_steps_per_run = COALESCE(?, max_steps_per_run),
         max_tool_calls_per_run = COALESCE(?, max_tool_calls_per_run),
         autonomy_order_create = COALESCE(?, autonomy_order_create),
         autonomy_po_create = COALESCE(?, autonomy_po_create),
         autonomy_collection_msg = COALESCE(?, autonomy_collection_msg),
         high_value_order_threshold = COALESCE(?, high_value_order_threshold),
         max_auto_discount_pct = COALESCE(?, max_auto_discount_pct),
         updated_at = ?
     WHERE workspace_id = ?`
  ).run(
    max_steps_per_run ?? null,
    max_tool_calls_per_run ?? null,
    autonomy_order_create ?? null,
    autonomy_po_create ?? null,
    autonomy_collection_msg ?? null,
    high_value_order_threshold ?? null,
    max_auto_discount_pct ?? null,
    new Date().toISOString(),
    wsId
  );

  recordAuditLog(db, {
    workspaceId: wsId,
    actor: req.authUser!.name,
    actorRole: req.authUser!.role,
    eventType: 'settings_updated',
    action: 'update_workspace_settings',
    entityType: 'workspace_settings',
    entityId: wsId,
    payloadSummary: 'Updated agent autonomy & business threshold policies',
    outcome: 'success',
  });

  res.json({ workspaceSettings: db.prepare('SELECT * FROM workspace_settings WHERE workspace_id = ?').get(wsId) });
});
