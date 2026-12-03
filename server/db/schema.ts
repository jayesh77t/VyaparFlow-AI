import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  const configured = process.env.DATABASE_PATH?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(process.cwd(), 'data', 'vyaparflow.db');
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  initSchema(db);
  dbInstance = db;
  return db;
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      currency TEXT NOT NULL DEFAULT 'INR',
      locale TEXT NOT NULL DEFAULT 'en-IN',
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      demo_mode INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_memberships (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(workspace_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      phone TEXT NOT NULL,
      email TEXT,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      category TEXT NOT NULL,
      gstin TEXT,
      credit_limit TEXT NOT NULL DEFAULT '0.00',
      payment_terms_days INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'active',
      risk_level TEXT NOT NULL DEFAULT 'low',
      preferences_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_notes (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      sku TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL,
      unit_price TEXT NOT NULL,
      cost_price TEXT NOT NULL,
      tax_rate TEXT NOT NULL DEFAULT '18.00',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(workspace_id, sku)
    );

    CREATE TABLE IF NOT EXISTS product_aliases (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      alias TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'en'
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      on_hand INTEGER NOT NULL DEFAULT 0,
      reserved INTEGER NOT NULL DEFAULT 0,
      reorder_threshold INTEGER NOT NULL DEFAULT 20,
      updated_at TEXT NOT NULL,
      UNIQUE(workspace_id, product_id, warehouse_id)
    );

    CREATE TABLE IF NOT EXISTS inventory_movements (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      movement_type TEXT NOT NULL,
      quantity_delta INTEGER NOT NULL,
      reference_type TEXT,
      reference_id TEXT,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      contact_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      city TEXT NOT NULL,
      category TEXT NOT NULL,
      payment_terms TEXT NOT NULL,
      avg_lead_time_days INTEGER NOT NULL DEFAULT 3,
      reliability_score INTEGER NOT NULL DEFAULT 90,
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS vendor_products (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      unit_cost TEXT NOT NULL,
      lead_time_days INTEGER NOT NULL DEFAULT 3,
      min_order_qty INTEGER NOT NULL DEFAULT 10,
      available_qty INTEGER NOT NULL DEFAULT 500,
      quality_rating TEXT NOT NULL DEFAULT '4.5',
      UNIQUE(workspace_id, vendor_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      order_date TEXT NOT NULL,
      delivery_date TEXT NOT NULL,
      subtotal TEXT NOT NULL,
      discount_amount TEXT NOT NULL DEFAULT '0.00',
      tax_amount TEXT NOT NULL DEFAULT '0.00',
      total_amount TEXT NOT NULL,
      status TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_by TEXT NOT NULL,
      agent_run_id TEXT,
      idempotency_key TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL,
      unit_price TEXT NOT NULL,
      discount_pct TEXT NOT NULL DEFAULT '0.00',
      tax_rate TEXT NOT NULL DEFAULT '18.00',
      line_total TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      po_number TEXT NOT NULL,
      vendor_id TEXT NOT NULL REFERENCES vendors(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      order_date TEXT NOT NULL,
      expected_date TEXT NOT NULL,
      total_amount TEXT NOT NULL,
      status TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_by TEXT NOT NULL,
      agent_run_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL,
      received_quantity INTEGER NOT NULL DEFAULT 0,
      unit_cost TEXT NOT NULL,
      line_total TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      invoice_number TEXT NOT NULL,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      order_id TEXT REFERENCES orders(id),
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      subtotal TEXT NOT NULL,
      tax_amount TEXT NOT NULL,
      total_amount TEXT NOT NULL,
      paid_amount TEXT NOT NULL DEFAULT '0.00',
      outstanding_amount TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price TEXT NOT NULL,
      tax_rate TEXT NOT NULL,
      line_total TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      payment_number TEXT NOT NULL,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      amount TEXT NOT NULL,
      unallocated_amount TEXT NOT NULL DEFAULT '0.00',
      payment_date TEXT NOT NULL,
      mode TEXT NOT NULL,
      reference TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'posted',
      notes TEXT DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_allocations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      amount TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credit_assessments (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      credit_limit TEXT NOT NULL,
      existing_exposure TEXT NOT NULL,
      proposed_amount TEXT NOT NULL,
      total_exposure TEXT NOT NULL,
      available_credit TEXT NOT NULL,
      overdue_amount TEXT NOT NULL,
      utilization_pct TEXT NOT NULL,
      status TEXT NOT NULL,
      approval_required INTEGER NOT NULL DEFAULT 0,
      explanation TEXT NOT NULL,
      agent_run_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      doc_type TEXT NOT NULL,
      raw_text TEXT NOT NULL DEFAULT '',
      extracted_json TEXT NOT NULL DEFAULT '{}',
      safety_status TEXT NOT NULL DEFAULT 'clean',
      safety_notes TEXT DEFAULT '',
      associated_entity_type TEXT,
      associated_entity_id TEXT,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS business_rules (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      condition_json TEXT NOT NULL,
      action_type TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 10,
      version INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL,
      effective_date TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_by TEXT NOT NULL,
      last_workflow_status TEXT NOT NULL DEFAULT 'idle',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_messages (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      agent_run_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      request_text TEXT NOT NULL,
      detected_language TEXT NOT NULL DEFAULT 'en',
      intent TEXT NOT NULL DEFAULT 'unknown',
      workflow_type TEXT NOT NULL DEFAULT 'general',
      status TEXT NOT NULL,
      current_step TEXT NOT NULL DEFAULT 'Request received',
      structured_request_json TEXT NOT NULL DEFAULT '{}',
      evidence_json TEXT NOT NULL DEFAULT '[]',
      business_context_json TEXT NOT NULL DEFAULT '{}',
      result_summary TEXT DEFAULT '',
      error_message TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      steps_count INTEGER NOT NULL DEFAULT 0,
      tools_count INTEGER NOT NULL DEFAULT 0,
      approval_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_run_steps (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      agent_run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      step_order INTEGER NOT NULL,
      step_name TEXT NOT NULL,
      status TEXT NOT NULL,
      tool_used TEXT,
      input_summary TEXT NOT NULL DEFAULT '',
      output_summary TEXT NOT NULL DEFAULT '',
      error_message TEXT,
      record_ids_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS agent_tool_executions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      agent_run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      tool_name TEXT NOT NULL,
      risk_level TEXT NOT NULL,
      status TEXT NOT NULL,
      input_redacted_json TEXT NOT NULL,
      output_redacted_json TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      agent_run_id TEXT REFERENCES agent_runs(id) ON DELETE SET NULL,
      action_type TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      title TEXT NOT NULL,
      reason TEXT NOT NULL,
      business_impact TEXT NOT NULL,
      risk_level TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending',
      requested_by TEXT NOT NULL,
      decided_by TEXT,
      decision_notes TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      decided_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      task_type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      assignee TEXT NOT NULL,
      related_entity_type TEXT,
      related_entity_id TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      due_date TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_comments (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      comment TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sie_operations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      agent_run_id TEXT,
      operation_type TEXT NOT NULL,
      workflow TEXT NOT NULL,
      provider_mode TEXT NOT NULL,
      model_name TEXT NOT NULL,
      status TEXT NOT NULL,
      latency_ms INTEGER NOT NULL,
      input_summary TEXT NOT NULL,
      output_summary TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS benchmark_cases (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      query TEXT NOT NULL,
      category TEXT NOT NULL,
      expected_entity_type TEXT NOT NULL,
      expected_entity_ids_json TEXT NOT NULL,
      is_ambiguous INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS benchmark_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      dataset_name TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 1,
      modes_compared_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS benchmark_results (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      benchmark_run_id TEXT NOT NULL REFERENCES benchmark_runs(id) ON DELETE CASCADE,
      case_id TEXT NOT NULL REFERENCES benchmark_cases(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      matched_ids_json TEXT NOT NULL,
      top1_hit INTEGER NOT NULL,
      top3_hit INTEGER NOT NULL,
      reciprocal_rank REAL NOT NULL,
      precision_at_3 REAL NOT NULL,
      ambiguity_detected INTEGER NOT NULL DEFAULT 0,
      abstained INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL,
      failed INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      actor TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      event_type TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      agent_run_id TEXT,
      tool_name TEXT,
      approval_id TEXT,
      payload_summary TEXT NOT NULL,
      outcome TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      source TEXT NOT NULL,
      actor TEXT NOT NULL,
      summary TEXT NOT NULL,
      blocked INTEGER NOT NULL DEFAULT 1,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      category TEXT NOT NULL,
      related_entity_type TEXT,
      related_entity_id TEXT,
      action_view TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integration_settings (
      workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      sie_base_url TEXT NOT NULL DEFAULT 'https://api.superlinked.com',
      sie_api_key TEXT NOT NULL DEFAULT '',
      sie_encode_model TEXT NOT NULL DEFAULT 'sentence-transformers/all-MiniLM-L6-v2',
      sie_rerank_model TEXT NOT NULL DEFAULT 'cross-encoder/ms-marco-MiniLM-L-6-v2',
      sie_extract_model TEXT NOT NULL DEFAULT 'superlinked/extract-v1',
      gemini_model TEXT NOT NULL DEFAULT 'openai/gpt-oss-120b',
      groq_text_model TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_settings (
      workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      max_steps_per_run INTEGER NOT NULL DEFAULT 16,
      max_tool_calls_per_run INTEGER NOT NULL DEFAULT 14,
      max_retries INTEGER NOT NULL DEFAULT 2,
      tool_timeout_ms INTEGER NOT NULL DEFAULT 12000,
      autonomy_order_create TEXT NOT NULL DEFAULT 'L2',
      autonomy_po_create TEXT NOT NULL DEFAULT 'L2',
      autonomy_collection_msg TEXT NOT NULL DEFAULT 'L2',
      autonomy_stock_adjust TEXT NOT NULL DEFAULT 'L2',
      high_value_order_threshold TEXT NOT NULL DEFAULT '25000.00',
      max_auto_discount_pct TEXT NOT NULL DEFAULT '5.00',
      aging_bucket_config_json TEXT NOT NULL DEFAULT '[30,60,90]',
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_customers_ws ON customers(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_products_ws ON products(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_inventory_ws ON inventory(workspace_id, product_id);
    CREATE INDEX IF NOT EXISTS idx_orders_ws ON orders(workspace_id, order_date);
    CREATE INDEX IF NOT EXISTS idx_invoices_ws ON invoices(workspace_id, status);
    CREATE INDEX IF NOT EXISTS idx_agent_runs_ws ON agent_runs(workspace_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_approvals_ws ON approvals(workspace_id, status);
    CREATE INDEX IF NOT EXISTS idx_audit_ws ON audit_logs(workspace_id, created_at);
  `);

  const cols = db.prepare('PRAGMA table_info(integration_settings)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'groq_text_model')) {
    db.exec(`ALTER TABLE integration_settings ADD COLUMN groq_text_model TEXT NOT NULL DEFAULT '';`);
  }
}
