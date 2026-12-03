import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import Decimal from 'decimal.js';

export const DEMO_WORKSPACE_ID = 'ws_shree_ganesh';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, original] = stored.split(':');
  if (!salt || !original) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(original, 'hex');
  if (candidate.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(candidate, originalBuf);
}

function isoDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86400 * 1000);
  return d.toISOString();
}

function dateDaysAgo(days: number): string {
  return isoDaysAgo(days).slice(0, 10);
}

function dateDaysAhead(days: number): string {
  const d = new Date(Date.now() + days * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

export function seedIfEmpty(db: Database.Database): void {
  const row = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(DEMO_WORKSPACE_ID);
  if (row) return;
  resetDemoWorkspace(db);
}

export function resetDemoWorkspace(db: Database.Database): void {
  const now = new Date().toISOString();
  const demoPassHash = hashPassword('demo1234');

  const tx = db.transaction(() => {
    // Clear existing demo workspace data cleanly
    db.prepare('DELETE FROM sessions WHERE workspace_id = ?').run(DEMO_WORKSPACE_ID);
    db.prepare('DELETE FROM workspaces WHERE id = ?').run(DEMO_WORKSPACE_ID);

    // 1. Workspace
    db.prepare(
      `INSERT INTO workspaces (id, name, slug, currency, locale, timezone, demo_mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      DEMO_WORKSPACE_ID,
      'Shree Ganesh Distributors',
      'shree-ganesh-distributors',
      'INR',
      'en-IN',
      'Asia/Kolkata',
      1,
      now,
      now
    );

    // 2. Settings
    db.prepare(
      `INSERT INTO workspace_settings (
        workspace_id, max_steps_per_run, max_tool_calls_per_run, max_retries, tool_timeout_ms,
        autonomy_order_create, autonomy_po_create, autonomy_collection_msg, autonomy_stock_adjust,
        high_value_order_threshold, max_auto_discount_pct, aging_bucket_config_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      DEMO_WORKSPACE_ID,
      16,
      14,
      2,
      12000,
      'L2',
      'L2',
      'L2',
      'L2',
      '25000.00',
      '5.00',
      '[30,60,90]',
      now
    );

    db.prepare(
      `INSERT INTO integration_settings (
        workspace_id, sie_base_url, sie_api_key, sie_encode_model, sie_rerank_model, sie_extract_model, gemini_model, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      DEMO_WORKSPACE_ID,
      process.env.SIE_BASE_URL || 'https://api.superlinked.com',
      process.env.SIE_API_KEY || '',
      process.env.SIE_ENCODE_MODEL || 'sentence-transformers/all-MiniLM-L6-v2',
      process.env.SIE_RERANK_MODEL || 'cross-encoder/ms-marco-MiniLM-L-6-v2',
      process.env.SIE_EXTRACT_MODEL || 'superlinked/extract-v1',
      'openai/gpt-oss-120b',
      now
    );

    // 3. Users & RBAC Memberships (all 7 roles)
    const demoUsers = [
      { id: 'usr_owner', email: 'rajesh@shreeganesh.in', name: 'Rajesh Kulkarni', role: 'Owner' },
      { id: 'usr_admin', email: 'anita@shreeganesh.in', name: 'Anita Deshmukh', role: 'Admin' },
      { id: 'usr_sales_mgr', email: 'vikram@shreeganesh.in', name: 'Vikram Joshi', role: 'Sales Manager' },
      { id: 'usr_sales_exec', email: 'rohit@shreeganesh.in', name: 'Rohit Patil', role: 'Sales Executive' },
      { id: 'usr_accountant', email: 'meera@shreeganesh.in', name: 'Meera Iyer', role: 'Accountant' },
      { id: 'usr_inv_mgr', email: 'suresh@shreeganesh.in', name: 'Suresh Nair', role: 'Inventory Manager' },
      { id: 'usr_viewer', email: 'audit@shreeganesh.in', name: 'Karan Shah', role: 'Viewer' },
    ];

    const insertUser = db.prepare(
      `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_active, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`
    );
    const insertMembership = db.prepare(
      `INSERT INTO workspace_memberships (id, workspace_id, user_id, role, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );

    for (const u of demoUsers) {
      insertUser.run(u.id, u.email, u.name, demoPassHash, now);
      insertMembership.run(`mem_${u.id}`, DEMO_WORKSPACE_ID, u.id, u.role, now);
    }

    // 4. Warehouses
    const warehouses = [
      {
        id: 'wh_pune',
        code: 'WH-PUN-01',
        name: 'Pune Central Godown',
        city: 'Pune',
        address: 'Plot 42, Chakan MIDC Phase II, Pune 410501',
        is_primary: 1,
      },
      {
        id: 'wh_mumbai',
        code: 'WH-MUM-02',
        name: 'Mumbai Bhiwandi Hub',
        city: 'Mumbai',
        address: 'Gala 14, Arihant Logistics Park, Bhiwandi 421302',
        is_primary: 0,
      },
    ];
    for (const wh of warehouses) {
      db.prepare(
        `INSERT INTO warehouses (id, workspace_id, code, name, city, address, is_primary, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`
      ).run(wh.id, DEMO_WORKSPACE_ID, wh.code, wh.name, wh.city, wh.address, wh.is_primary);
    }

    // 5. Customers (24 realistic Indian wholesalers/retailers)
    const customerSeeds = [
      { id: 'cust_rahul', code: 'CUS-1001', name: 'Rahul Traders', aliases: ['Rahul bhai', 'Rahul Hardware', 'Rahul Pune'], phone: '+91 98230 11201', email: 'rahul@rahultraders.in', city: 'Pune', address: 'Shop 8, Timber Market, Bhawani Peth, Pune', category: 'Retail Hardware', gstin: '27AABCR1234F1Z5', limit: '250000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'hinglish', morning_delivery: true } },
      { id: 'cust_sharma', code: 'CUS-1002', name: 'Sharma Traders', aliases: ['Sharma Ji', 'Sharma Building Supply'], phone: '+91 98230 22402', email: 'orders@sharmatraders.in', city: 'Pune', address: '19 Hadapsar Industrial Estate, Pune', category: 'Contractor Supply', gstin: '27AABCS5678G1Z1', limit: '200000.00', terms: 30, risk: 'high', pref: { preferred_warehouse: 'wh_pune', language: 'hinglish' } },
      { id: 'cust_gupta', code: 'CUS-1003', name: 'Gupta Traders', aliases: ['Gupta Buildmart', 'Gupta Ji Mumbai'], phone: '+91 98201 33503', email: 'accounts@guptatraders.in', city: 'Mumbai', address: '44 L.B.S. Marg, Ghatkopar West, Mumbai', category: 'Wholesale Dealer', gstin: '27AABCG9012H1Z8', limit: '300000.00', terms: 30, risk: 'high', pref: { preferred_warehouse: 'wh_mumbai', language: 'hi' } },
      { id: 'cust_raj', code: 'CUS-1004', name: 'Raj Stores', aliases: ['Raj Paints & Hardware', 'Raj Thane'], phone: '+91 98204 44604', email: 'raj@rajstores.in', city: 'Thane', address: '12 Ghodbunder Road, Thane West', category: 'Paint & Hardware', gstin: '27AABCR3456J1Z3', limit: '150000.00', terms: 21, risk: 'low', pref: { preferred_warehouse: 'wh_mumbai', language: 'en' } },
      { id: 'cust_patel', code: 'CUS-1005', name: 'Patel Hardware & Sanitary', aliases: ['Patel Bhai', 'Patel Sanitary'], phone: '+91 98220 55705', email: 'patel@patelhardware.in', city: 'Nashik', address: '72 College Road, Nashik', category: 'Plumbing & Hardware', gstin: '27AABCP7890K1Z9', limit: '350000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'hinglish' } },
      { id: 'cust_deshmukh', code: 'CUS-1006', name: 'Deshmukh Builders & Infra', aliases: ['Deshmukh Construction'], phone: '+91 98231 66806', email: 'procure@deshmukhinfra.in', city: 'Pune', address: 'Baner High Street, Pune', category: 'Infrastructure', gstin: '27AABCD1122L1Z4', limit: '600000.00', terms: 45, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_kulkarni', code: 'CUS-1007', name: 'Kulkarni Paint House', aliases: ['Kulkarni Rangwala'], phone: '+91 98222 77907', email: 'kulkarni@painthouse.in', city: 'Pune', address: 'Tilak Road, Sadashiv Peth, Pune', category: 'Paint & Coatings', gstin: '27AABCK3344M1Z2', limit: '180000.00', terms: 30, risk: 'medium', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_joshi', code: 'CUS-1008', name: 'Joshi Electricals & Cables', aliases: ['Joshi Bijli'], phone: '+91 98211 88108', email: 'joshi@joshielectricals.in', city: 'Mumbai', address: 'Lohar Chawl, Kalbadevi, Mumbai', category: 'Electricals', gstin: '27AABCJ5566N1Z7', limit: '280000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_mumbai', language: 'en' } },
      { id: 'cust_mehta', code: 'CUS-1009', name: 'Mehta Ply & Laminates', aliases: ['Mehta Wood'], phone: '+91 98205 99209', email: 'mehta@mehtaply.in', city: 'Mumbai', address: 'Andheri Link Road, Mumbai', category: 'Adhesives & Timber', gstin: '27AABCM7788P1Z6', limit: '220000.00', terms: 30, risk: 'medium', pref: { preferred_warehouse: 'wh_mumbai', language: 'hinglish' } },
      { id: 'cust_shinde', code: 'CUS-1010', name: 'Shinde Cement Depot', aliases: ['Shinde Bhai'], phone: '+91 98233 10310', email: 'shinde@shindecement.in', city: 'Pimpri-Chinchwad', address: 'Bhosari MIDC Sector 7, Pune', category: 'Cement & Building', gstin: '27AABCS9900Q1Z1', limit: '400000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_agarwal', code: 'CUS-1011', name: 'Agarwal Steel & Cement', aliases: ['Agarwal Ji'], phone: '+91 98234 11411', email: 'agarwal@agarwalsteel.in', city: 'Nagpur', address: 'Itwari Bazar, Nagpur', category: 'Wholesale Dealer', gstin: '27AABCA1212R1Z8', limit: '450000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'hi' } },
      { id: 'cust_bhosale', code: 'CUS-1012', name: 'Bhosale Agro & Hardware', aliases: ['Bhosale Stores'], phone: '+91 98225 12512', email: 'bhosale@bhosaleagro.in', city: 'Kolhapur', address: 'Shahupuri 2nd Lane, Kolhapur', category: 'Retail Hardware', gstin: '27AABCB2323S1Z5', limit: '160000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_jain', code: 'CUS-1013', name: 'Jain Sanitary & Tiles', aliases: ['Jain Tiles'], phone: '+91 98207 13613', email: 'jain@jainsanitary.in', city: 'Thane', address: 'Vartak Nagar, Thane', category: 'Plumbing & Hardware', gstin: '27AABCJ3434T1Z2', limit: '240000.00', terms: 30, risk: 'medium', pref: { preferred_warehouse: 'wh_mumbai', language: 'hinglish' } },
      { id: 'cust_sawant', code: 'CUS-1014', name: 'Sawant Marine & Industrial', aliases: ['Sawant Supply'], phone: '+91 98208 14714', email: 'sawant@sawantind.in', city: 'Navi Mumbai', address: 'Turbhe MIDC, Navi Mumbai', category: 'Industrial Supply', gstin: '27AABCS4545U1Z9', limit: '500000.00', terms: 45, risk: 'low', pref: { preferred_warehouse: 'wh_mumbai', language: 'en' } },
      { id: 'cust_verma', code: 'CUS-1015', name: 'Verma Decor & Paints', aliases: ['Verma Ji'], phone: '+91 98235 15815', email: 'verma@vermadecor.in', city: 'Pune', address: 'Kothrud Paud Road, Pune', category: 'Paint & Coatings', gstin: '27AABCV5656V1Z4', limit: '140000.00', terms: 30, risk: 'medium', pref: { preferred_warehouse: 'wh_pune', language: 'hinglish' } },
      { id: 'cust_more', code: 'CUS-1016', name: 'More Construction Materials', aliases: ['More Traders'], phone: '+91 98226 16916', email: 'more@moreconst.in', city: 'Solapur', address: 'Hotgi Road, Solapur', category: 'Contractor Supply', gstin: '27AABCM6767W1Z1', limit: '200000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_bansal', code: 'CUS-1017', name: 'Bansal Electric Mart', aliases: ['Bansal Wires'], phone: '+91 98209 17017', email: 'bansal@bansalelectric.in', city: 'Mumbai', address: 'Goregaon East, Mumbai', category: 'Electricals', gstin: '27AABCB7878X1Z6', limit: '300000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_mumbai', language: 'en' } },
      { id: 'cust_chavan', code: 'CUS-1018', name: 'Chavan Home Solutions', aliases: ['Chavan Hardware'], phone: '+91 98236 18118', email: 'chavan@chavanhomes.in', city: 'Pune', address: 'Wakad Datta Mandir Road, Pune', category: 'Retail Hardware', gstin: '27AABCC8989Y1Z3', limit: '175000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_singhania', code: 'CUS-1019', name: 'Singhania Infra Projects', aliases: ['Singhania Group'], phone: '+91 98212 19219', email: 'ap@singhaniainfra.in', city: 'Mumbai', address: 'BKC Bandra East, Mumbai', category: 'Infrastructure', gstin: '27AABCS9090Z1Z0', limit: '800000.00', terms: 45, risk: 'low', pref: { preferred_warehouse: 'wh_mumbai', language: 'en' } },
      { id: 'cust_gokhale', code: 'CUS-1020', name: 'Gokhale Pipes & Fittings', aliases: ['Gokhale Plumbing'], phone: '+91 98227 20320', email: 'gokhale@gokhalepipes.in', city: 'Pune', address: 'Swargate Market Yard, Pune', category: 'Plumbing & Hardware', gstin: '27AABCG1357A1Z5', limit: '190000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_nair', code: 'CUS-1021', name: 'Nair Timber & Adhesives', aliases: ['Nair Depot'], phone: '+91 98213 21421', email: 'nair@nairtimber.in', city: 'Navi Mumbai', address: 'Vashi Sector 17, Navi Mumbai', category: 'Adhesives & Timber', gstin: '27AABCN2468B1Z2', limit: '260000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_mumbai', language: 'en' } },
      { id: 'cust_tiwari', code: 'CUS-1022', name: 'Tiwari Hardware Syndicate', aliases: ['Tiwari Bhai'], phone: '+91 98237 22522', email: 'tiwari@tiwarihardware.in', city: 'Pune', address: 'Katraj Kondhwa Road, Pune', category: 'Retail Hardware', gstin: '27AABCT3579C1Z9', limit: '125000.00', terms: 30, risk: 'high', pref: { preferred_warehouse: 'wh_pune', language: 'hi' } },
      { id: 'cust_kadam', code: 'CUS-1023', name: 'Kadam Buildwell', aliases: ['Kadam Builders'], phone: '+91 98228 23623', email: 'kadam@kadambuildwell.in', city: 'Nashik', address: 'Satpur MIDC, Nashik', category: 'Contractor Supply', gstin: '27AABCK4680D1Z6', limit: '320000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_pune', language: 'mr' } },
      { id: 'cust_parekh', code: 'CUS-1024', name: 'Parekh Paints & Putty', aliases: ['Parekh Colors'], phone: '+91 98214 24724', email: 'parekh@parekhpaints.in', city: 'Mumbai', address: 'Borivali West, Mumbai', category: 'Paint & Coatings', gstin: '27AABCP5791E1Z3', limit: '210000.00', terms: 30, risk: 'low', pref: { preferred_warehouse: 'wh_mumbai', language: 'hinglish' } },
    ];

    const insertCust = db.prepare(
      `INSERT INTO customers (
        id, workspace_id, code, name, aliases_json, phone, email, city, address, category, gstin,
        credit_limit, payment_terms_days, status, risk_level, preferences_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
    );
    for (const c of customerSeeds) {
      insertCust.run(
        c.id,
        DEMO_WORKSPACE_ID,
        c.code,
        c.name,
        JSON.stringify(c.aliases),
        c.phone,
        c.email,
        c.city,
        c.address,
        c.category,
        c.gstin,
        c.limit,
        c.terms,
        c.risk,
        JSON.stringify(c.pref),
        isoDaysAgo(120),
        now
      );
    }

    // Customer Notes (for evidence retrieval)
    const notes = [
      { id: 'note_1', cid: 'cust_rahul', author: 'Vikram Joshi', content: 'Rahul bhai prefers morning tempo dispatch before 10:30 AM from Pune Central Godown. Reliable NEFT payer within 15 days.' },
      { id: 'note_2', cid: 'cust_sharma', author: 'Meera Iyer', content: 'Credit utilization above 90%. Hold additional credit orders unless approved by Sales Manager or Owner.' },
      { id: 'note_3', cid: 'cust_gupta', author: 'Meera Iyer', content: 'Promised partial payment of Rs 50,000 last month, follow-up required on three overdue bills.' },
      { id: 'note_4', cid: 'cust_raj', author: 'Rohit Patil', content: 'Always confirm exact paint brand & pack size (20L Apex vs 10L Tractor vs Berger) before billing.' },
    ];
    for (const n of notes) {
      db.prepare(
        `INSERT INTO customer_notes (id, workspace_id, customer_id, author, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(n.id, DEMO_WORKSPACE_ID, n.cid, n.author, n.content, isoDaysAgo(12));
    }

    // 6. Products (36 SKUs across 5 categories with multilingual aliases)
    const productSeeds = [
      { id: 'prod_cem_ut', sku: 'CEM-UT-50', name: 'UltraTech Cement 50kg Bag', cat: 'Cement & Building', unit: 'bag', price: '380.00', cost: '332.00', tax: '18.00', desc: 'OPC 53 Grade UltraTech Cement 50kg HDPE moisture-resistant bag.', pune: 85, puneRes: 5, mumbai: 40, mumRes: 0, thresh: 90, aliases: [['cement', 'en'], ['cement bag', 'en'], ['cement ka bag', 'hinglish'], ['cement ke bag', 'hinglish'], ['सीमेंट', 'hi'], ['सिमेंट', 'mr'], ['ultratech cement', 'en']] },
      { id: 'prod_cem_amb', sku: 'CEM-AMB-50', name: 'Ambuja Plus Cement 50kg Bag', cat: 'Cement & Building', unit: 'bag', price: '375.00', cost: '330.00', tax: '18.00', desc: 'Ambuja Roof Special PPC 50kg bag for slab and plaster.', pune: 140, puneRes: 10, mumbai: 95, mumRes: 0, thresh: 60, aliases: [['ambuja', 'en'], ['ambuja cement', 'en'], ['अंबुजा सीमेंट', 'hi']] },
      { id: 'prod_cem_acc', sku: 'CEM-ACC-50', name: 'ACC Suraksha Cement 50kg Bag', cat: 'Cement & Building', unit: 'bag', price: '370.00', cost: '328.00', tax: '18.00', desc: 'ACC Suraksha Power PPC 50kg bag.', pune: 0, puneRes: 0, mumbai: 18, mumRes: 0, thresh: 50, aliases: [['acc cement', 'en'], ['suraksha cement', 'en']] },
      { id: 'prod_fev_sh', sku: 'ADH-FEV-5', name: 'Fevicol SH 5kg Bucket', cat: 'Adhesives & Sealants', unit: 'bucket', price: '1150.00', cost: '960.00', tax: '18.00', desc: 'Pidilite Fevicol SH synthetic resin wood adhesive 5kg bucket.', pune: 45, puneRes: 2, mumbai: 25, mumRes: 0, thresh: 20, aliases: [['fevicol', 'en'], ['fevicol bucket', 'en'], ['fevicol sh', 'en'], ['फेविकोल', 'hi'], ['wood glue', 'en'], ['adhesive', 'en']] },
      { id: 'prod_fev_mar', sku: 'ADH-FMR-5', name: 'Fevicol Marine 5kg Waterproof', cat: 'Adhesives & Sealants', unit: 'bucket', price: '1420.00', cost: '1190.00', tax: '18.00', desc: 'Waterproof marine grade wood adhesive 5kg.', pune: 24, puneRes: 0, mumbai: 16, mumRes: 0, thresh: 15, aliases: [['fevicol marine', 'en'], ['waterproof glue', 'en']] },
      { id: 'prod_drfix_lw', sku: 'ADH-DRF-5', name: 'Dr. Fixit Pidiproof LW+ 5L', cat: 'Adhesives & Sealants', unit: 'can', price: '840.00', cost: '695.00', tax: '18.00', desc: 'Integral liquid waterproofing compound for concrete and mortar.', pune: 38, puneRes: 0, mumbai: 30, mumRes: 0, thresh: 20, aliases: [['dr fixit', 'en'], ['pidiproof', 'en'], ['waterproofing chemical', 'en'], ['डॉक्टर फिक्सिट', 'hi']] },
      { id: 'prod_paint_apex', sku: 'PNT-APX-20', name: 'Asian Paints Apex Weatherproof 20L', cat: 'Paints & Coatings', unit: 'bucket', price: '4850.00', cost: '4120.00', tax: '18.00', desc: 'Exterior weatherproof emulsion paint 20L drum.', pune: 28, puneRes: 0, mumbai: 22, mumRes: 0, thresh: 15, aliases: [['paint', 'en'], ['paint can', 'en'], ['paint bucket', 'en'], ['apex paint', 'en'], ['asian paints', 'en'], ['रंग', 'hi']] },
      { id: 'prod_paint_tractor', sku: 'PNT-TRC-10', name: 'Asian Paints Tractor Emulsion 10L', cat: 'Paints & Coatings', unit: 'bucket', price: '1950.00', cost: '1640.00', tax: '18.00', desc: 'Interior matte wall emulsion 10L bucket.', pune: 34, puneRes: 0, mumbai: 18, mumRes: 0, thresh: 15, aliases: [['paint', 'en'], ['paint can', 'en'], ['tractor paint', 'en'], ['emulsion', 'en'], ['पेंट', 'hi']] },
      { id: 'prod_paint_berger', sku: 'PNT-BRG-20', name: 'Berger WeatherCoat Long Life 20L', cat: 'Paints & Coatings', unit: 'bucket', price: '4620.00', cost: '3910.00', tax: '18.00', desc: 'Berger silicone-rich exterior emulsion 20L.', pune: 18, puneRes: 0, mumbai: 14, mumRes: 0, thresh: 12, aliases: [['paint', 'en'], ['paint can', 'en'], ['berger paint', 'en'], ['weathercoat', 'en']] },
      { id: 'prod_paint_nerolac', sku: 'PNT-NRL-4', name: 'Nerolac Synthetic Gloss Enamel 4L', cat: 'Paints & Coatings', unit: 'can', price: '1120.00', cost: '940.00', tax: '18.00', desc: 'High-gloss metal and wood enamel paint 4L tin.', pune: 40, puneRes: 0, mumbai: 28, mumRes: 0, thresh: 15, aliases: [['paint', 'en'], ['paint can', 'en'], ['enamel paint', 'en'], ['nerolac', 'en']] },
      { id: 'prod_putty_birla', sku: 'CEM-BWP-40', name: 'Birla White Wall Putty 40kg Bag', cat: 'Cement & Building', unit: 'bag', price: '760.00', cost: '645.00', tax: '18.00', desc: 'White cement based polymer wall putty 40kg bag.', pune: 55, puneRes: 0, mumbai: 32, mumRes: 0, thresh: 30, aliases: [['wall putty', 'en'], ['birla putty', 'en'], ['पुट्टी', 'hi']] },
      { id: 'prod_jk_putty', sku: 'CEM-JKP-40', name: 'JK WallMaxX Putty 40kg Bag', cat: 'Cement & Building', unit: 'bag', price: '740.00', cost: '625.00', tax: '18.00', desc: 'JK White Cement Xtra Long Life wall putty 40kg.', pune: 12, puneRes: 0, mumbai: 24, mumRes: 0, thresh: 25, aliases: [['jk putty', 'en'], ['putty bag', 'en']] },
      { id: 'prod_tmt_12', sku: 'STL-TMT-12', name: 'Tata Tiscon TMT Bar 12mm (Bundle)', cat: 'Cement & Building', unit: 'bundle', price: '5450.00', cost: '4950.00', tax: '18.00', desc: 'Fe 550D ribbed TMT reinforcement bar 12mm standard bundle.', pune: 30, puneRes: 4, mumbai: 18, mumRes: 0, thresh: 15, aliases: [['tmt bar', 'en'], ['sariya', 'hinglish'], ['सरिया', 'hi'], ['steel rod', 'en']] },
      { id: 'prod_tmt_10', sku: 'STL-TMT-10', name: 'JSW Neosteel TMT Bar 10mm (Bundle)', cat: 'Cement & Building', unit: 'bundle', price: '4350.00', cost: '3920.00', tax: '18.00', desc: 'JSW 10mm Fe 550D TMT steel bar bundle.', pune: 22, puneRes: 0, mumbai: 20, mumRes: 0, thresh: 15, aliases: [['jsw steel', 'en'], ['10mm sariya', 'hinglish']] },
      { id: 'prod_wire_fin15', sku: 'ELC-FIN-15', name: 'Finolex FR PVC Wire 1.5 sqmm (90m)', cat: 'Electricals & Wiring', unit: 'coil', price: '1480.00', cost: '1260.00', tax: '18.00', desc: 'Flame retardant copper house wire 1.5 sqmm 90m coil.', pune: 65, puneRes: 0, mumbai: 50, mumRes: 0, thresh: 25, aliases: [['finolex wire', 'en'], ['copper wire', 'en'], ['तार', 'hi'], ['bijli wire', 'hinglish']] },
      { id: 'prod_wire_fin25', sku: 'ELC-FIN-25', name: 'Finolex FR PVC Wire 2.5 sqmm (90m)', cat: 'Electricals & Wiring', unit: 'coil', price: '2290.00', cost: '1960.00', tax: '18.00', desc: 'Flame retardant copper house wire 2.5 sqmm 90m coil.', pune: 48, puneRes: 0, mumbai: 40, mumRes: 0, thresh: 20, aliases: [['2.5mm wire', 'en'], ['heavy wire', 'en']] },
      { id: 'prod_wire_pol15', sku: 'ELC-POL-15', name: 'Polycab Green Wire 1.5 sqmm (90m)', cat: 'Electricals & Wiring', unit: 'coil', price: '1460.00', cost: '1240.00', tax: '18.00', desc: 'Polycab lead-free flame retardant 1.5 sqmm wire.', pune: 32, puneRes: 0, mumbai: 36, mumRes: 0, thresh: 20, aliases: [['polycab wire', 'en']] },
      { id: 'prod_mcb_sch', sku: 'ELC-SCH-32', name: 'Schneider Easy9 MCB 32A DP', cat: 'Electricals & Wiring', unit: 'piece', price: '590.00', cost: '485.00', tax: '18.00', desc: 'Double pole 32A miniature circuit breaker.', pune: 90, puneRes: 0, mumbai: 75, mumRes: 0, thresh: 30, aliases: [['mcb', 'en'], ['breaker', 'en'], ['schneider mcb', 'en']] },
      { id: 'prod_led_phi', sku: 'ELC-PHI-18', name: 'Philips 18W LED Batten Pack (10u)', cat: 'Electricals & Wiring', unit: 'box', price: '2450.00', cost: '2050.00', tax: '18.00', desc: 'Case of 10 Philips 4ft 18W cool daylight LED battens.', pune: 26, puneRes: 0, mumbai: 20, mumRes: 0, thresh: 12, aliases: [['tubelight', 'hinglish'], ['led batten', 'en'], ['philips light', 'en']] },
      { id: 'prod_sw_anc', sku: 'ELC-ANC-6A', name: 'Anchor Roma 6A Modular Switch Box (20u)', cat: 'Electricals & Wiring', unit: 'box', price: '980.00', cost: '810.00', tax: '18.00', desc: 'Box of 20 Anchor Roma 6A 1-way modular switches.', pune: 42, puneRes: 0, mumbai: 30, mumRes: 0, thresh: 15, aliases: [['switch', 'en'], ['anchor switch', 'en'], ['स्विच', 'hi']] },
      { id: 'prod_pipe_ast1', sku: 'PLM-AST-1', name: 'Astral CPVC Pipe 1 inch (3m)', cat: 'Plumbing & Hardware', unit: 'length', price: '410.00', cost: '340.00', tax: '18.00', desc: 'Astral FlowGuard Plus CPVC hot & cold water pipe 1 inch.', pune: 110, puneRes: 0, mumbai: 85, mumRes: 0, thresh: 40, aliases: [['cpvc pipe', 'en'], ['astral pipe', 'en'], ['पाइप', 'hi']] },
      { id: 'prod_pipe_sup4', sku: 'PLM-SUP-4', name: 'Supreme SWR PVC Pipe 110mm (3m)', cat: 'Plumbing & Hardware', unit: 'length', price: '790.00', cost: '660.00', tax: '18.00', desc: 'Supreme 4-inch drainage SWR Type-B PVC pipe.', pune: 64, puneRes: 0, mumbai: 55, mumRes: 0, thresh: 30, aliases: [['pvc pipe', 'en'], ['4 inch pipe', 'en'], ['supreme pipe', 'en']] },
      { id: 'prod_tank_sin', sku: 'PLM-SIN-1K', name: 'Sintex Reno 1000L Water Tank', cat: 'Plumbing & Hardware', unit: 'unit', price: '6800.00', cost: '5750.00', tax: '18.00', desc: 'Triple-layer UV stabilized 1000L overhead water tank.', pune: 11, puneRes: 0, mumbai: 9, mumRes: 0, thresh: 8, aliases: [['water tank', 'en'], ['sintex tank', 'en'], ['पानी की टंकी', 'hi']] },
      { id: 'prod_tap_jaq', sku: 'PLM-JAQ-BF', name: 'Jaquar Continental Bib Cock Brass', cat: 'Plumbing & Hardware', unit: 'piece', price: '1050.00', cost: '870.00', tax: '18.00', desc: 'Chrome-plated heavy brass bib cock tap.', pune: 44, puneRes: 0, mumbai: 38, mumRes: 0, thresh: 20, aliases: [['tap', 'en'], ['nal', 'hinglish'], ['नल', 'hi'], ['jaquar tap', 'en']] },
      { id: 'prod_tile_adh', sku: 'ADH-ROF-20', name: 'Roff New Construction Tile Adhesive 20kg', cat: 'Adhesives & Sealants', unit: 'bag', price: '490.00', cost: '405.00', tax: '18.00', desc: 'Polymer-modified grey tile adhesive 20kg bag.', pune: 75, puneRes: 0, mumbai: 60, mumRes: 0, thresh: 30, aliases: [['tile adhesive', 'en'], ['roff', 'en'], ['टाइल्स केमिकल', 'hinglish']] },
      { id: 'prod_sil_wac', sku: 'ADH-WAC-300', name: 'Wacker GP Silicone Sealant 280ml (Box 24)', cat: 'Adhesives & Sealants', unit: 'box', price: '3120.00', cost: '2640.00', tax: '18.00', desc: 'Clear acetic cure silicone sealant carton of 24 cartridges.', pune: 16, puneRes: 0, mumbai: 14, mumRes: 0, thresh: 10, aliases: [['silicone', 'en'], ['sealant', 'en']] },
      { id: 'prod_primer_ap', sku: 'PNT-PRM-20', name: 'Asian Paints TruCare Exterior Primer 20L', cat: 'Paints & Coatings', unit: 'bucket', price: '2650.00', cost: '2220.00', tax: '18.00', desc: 'Alkali-resistant exterior wall primer 20L.', pune: 19, puneRes: 0, mumbai: 25, mumRes: 0, thresh: 12, aliases: [['primer', 'en'], ['wall primer', 'en'], ['प्राइमर', 'hi']] },
      { id: 'prod_roller_9', sku: 'PNT-ROL-9', name: '9-Inch Microfiber Paint Roller (Pack 12)', cat: 'Paints & Coatings', unit: 'box', price: '1380.00', cost: '1120.00', tax: '18.00', desc: 'Heavy duty lint-free paint roller pack of 12.', pune: 22, puneRes: 0, mumbai: 18, mumRes: 0, thresh: 10, aliases: [['paint roller', 'en'], ['brush roller', 'en']] },
      { id: 'prod_nail_2in', sku: 'HRD-NIL-25', name: 'MS Wire Nails 2-inch (25kg Carton)', cat: 'Plumbing & Hardware', unit: 'carton', price: '2150.00', cost: '1820.00', tax: '18.00', desc: 'Mild steel construction wire nails 2-inch 25kg box.', pune: 28, puneRes: 0, mumbai: 20, mumRes: 0, thresh: 15, aliases: [['nails', 'en'], ['keel', 'hinglish'], ['कील', 'hi']] },
      { id: 'prod_hinge_ss', sku: 'HRD-HNG-4', name: 'SS 304 Butt Hinges 4-inch (Box 20)', cat: 'Plumbing & Hardware', unit: 'box', price: '1640.00', cost: '1340.00', tax: '18.00', desc: 'Stainless steel 304 heavy door hinges 4-inch box.', pune: 35, puneRes: 0, mumbai: 25, mumRes: 0, thresh: 15, aliases: [['hinges', 'en'], ['kabja', 'hinglish'], ['कब्जा', 'hi']] },
      { id: 'prod_lock_god', sku: 'HRD-LCK-GD', name: 'Godrej Nav-Tal 7 Lever Padlock (Pack 6)', cat: 'Plumbing & Hardware', unit: 'box', price: '2340.00', cost: '1960.00', tax: '18.00', desc: 'Heavy brass body 7-lever padlock pack of 6.', pune: 20, puneRes: 0, mumbai: 18, mumRes: 0, thresh: 10, aliases: [['lock', 'en'], ['taala', 'hinglish'], ['ताला', 'hi'], ['godrej lock', 'en']] },
      { id: 'prod_fan_cr', sku: 'ELC-CRM-48', name: 'Crompton HighSpeed Ceiling Fan 1200mm', cat: 'Electricals & Wiring', unit: 'unit', price: '1790.00', cost: '1510.00', tax: '18.00', desc: 'Crompton 48-inch high-air delivery ceiling fan brown.', pune: 8, puneRes: 0, mumbai: 14, mumRes: 0, thresh: 12, aliases: [['fan', 'en'], ['pankha', 'hinglish'], ['पंखा', 'hi'], ['ceiling fan', 'en']] },
      { id: 'prod_sand_bag', sku: 'CEM-RSN-50', name: 'River Screened Plaster Sand 50kg Bag', cat: 'Cement & Building', unit: 'bag', price: '115.00', cost: '85.00', tax: '5.00', desc: 'Washed & graded fine plaster sand in 50kg bags.', pune: 240, puneRes: 0, mumbai: 160, mumRes: 0, thresh: 100, aliases: [['sand', 'en'], ['ret', 'hinglish'], ['रेत', 'hi'], ['waalu', 'mr']] },
      { id: 'prod_brick_aac', sku: 'CEM-AAC-600', name: 'Siporex AAC Block 600x200x150mm (Pallet 40)', cat: 'Cement & Building', unit: 'pallet', price: '3100.00', cost: '2680.00', tax: '12.00', desc: 'Lightweight autoclaved aerated concrete block pallet.', pune: 18, puneRes: 0, mumbai: 12, mumRes: 0, thresh: 10, aliases: [['aac block', 'en'], ['siporex', 'en'], ['block', 'en']] },
      { id: 'prod_tape_mas', sku: 'PNT-MSK-24', name: 'Abro Masking Tape 2-inch (Pack 24)', cat: 'Paints & Coatings', unit: 'box', price: '1260.00', cost: '1020.00', tax: '18.00', desc: 'Painter grade crepe paper masking tape 2-inch roll pack.', pune: 30, puneRes: 0, mumbai: 25, mumRes: 0, thresh: 15, aliases: [['masking tape', 'en'], ['paper tape', 'en']] },
      { id: 'prod_araldite', sku: 'ADH-ARL-18', name: 'Araldite Standard Epoxy 180g (Pack 10)', cat: 'Adhesives & Sealants', unit: 'box', price: '1850.00', cost: '1540.00', tax: '18.00', desc: 'Two-component epoxy structural adhesive pack of 10.', pune: 24, puneRes: 0, mumbai: 16, mumRes: 0, thresh: 12, aliases: [['araldite', 'en'], ['epoxy', 'en']] },
    ];

    const insertProd = db.prepare(
      `INSERT INTO products (
        id, workspace_id, sku, name, category, unit, unit_price, cost_price, tax_rate, description, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    );
    const insertAlias = db.prepare(
      `INSERT INTO product_aliases (id, workspace_id, product_id, alias, language) VALUES (?, ?, ?, ?, ?)`
    );
    const insertInv = db.prepare(
      `INSERT INTO inventory (id, workspace_id, product_id, warehouse_id, on_hand, reserved, reorder_threshold, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertMove = db.prepare(
      `INSERT INTO inventory_movements (id, workspace_id, product_id, warehouse_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let aliasCounter = 1;
    for (const p of productSeeds) {
      insertProd.run(p.id, DEMO_WORKSPACE_ID, p.sku, p.name, p.cat, p.unit, p.price, p.cost, p.tax, p.desc, isoDaysAgo(150), now);
      for (const [alias, lang] of p.aliases) {
        insertAlias.run(`pal_${aliasCounter++}`, DEMO_WORKSPACE_ID, p.id, alias, lang);
      }
      insertInv.run(`inv_${p.id}_pune`, DEMO_WORKSPACE_ID, p.id, 'wh_pune', p.pune, p.puneRes, p.thresh, now);
      insertInv.run(`inv_${p.id}_mum`, DEMO_WORKSPACE_ID, p.id, 'wh_mumbai', p.mumbai, p.mumRes, Math.max(5, Math.floor(p.thresh * 0.7)), now);
      if (p.pune > 0) {
        insertMove.run(`mov_${p.id}_p`, DEMO_WORKSPACE_ID, p.id, 'wh_pune', 'opening_stock', p.pune, 'warehouse', 'wh_pune', 'Initial seeded stock', 'System Seed', isoDaysAgo(60));
      }
      if (p.mumbai > 0) {
        insertMove.run(`mov_${p.id}_m`, DEMO_WORKSPACE_ID, p.id, 'wh_mumbai', 'opening_stock', p.mumbai, 'warehouse', 'wh_mumbai', 'Initial seeded stock', 'System Seed', isoDaysAgo(60));
      }
    }

    // 7. Vendors (6 suppliers with varied price, lead time, reliability)
    const vendorSeeds = [
      { id: 'ven_birla', code: 'VEN-01', name: 'Birla Infra Supply', contact: 'Manoj Kulkarni', phone: '+91 98190 11101', email: 'sales@birlainfra.in', city: 'Pune', cat: 'Cement & Building', terms: 'Net 30', lead: 2, rel: 96, notes: 'Preferred tier-1 cement & putty distributor. Fast 48h delivery to Chakan.' },
      { id: 'ven_sahyadri', code: 'VEN-02', name: 'Sahyadri Logistics & Cement', contact: 'Prakash Jadhav', phone: '+91 98190 22202', email: 'orders@sahyadricement.in', city: 'Navi Mumbai', cat: 'Cement & Building', terms: 'Net 15', lead: 3, rel: 91, notes: 'Backup cement & AAC block supplier for Mumbai & Pune.' },
      { id: 'ven_maha', code: 'VEN-03', name: 'Maharashtra Building Mart', contact: 'Dilip Shah', phone: '+91 98190 33303', email: 'dilip@mahabuildmart.in', city: 'Thane', cat: 'Cement & Building', terms: 'Net 45', lead: 5, rel: 84, notes: 'Longer credit terms (45 days) but higher unit cost and slower dispatch.' },
      { id: 'ven_pidilite', code: 'VEN-04', name: 'Pidilite Direct Wholesale', contact: 'Ramesh Rao', phone: '+91 98190 44404', email: 'b2b@pidilitewholesale.in', city: 'Mumbai', cat: 'Adhesives & Sealants', terms: 'Net 30', lead: 2, rel: 98, notes: 'Authorized Fevicol, Dr. Fixit & Roff factory depot.' },
      { id: 'ven_asian', code: 'VEN-05', name: 'Asian Paints Regional Depot', contact: 'Neha Kapoor', phone: '+91 98190 55505', email: 'depot@asianpaintswest.in', city: 'Pune', cat: 'Paints & Coatings', terms: 'Net 21', lead: 2, rel: 95, notes: 'Direct factory depot for Apex, Tractor, and Primers.' },
      { id: 'ven_finolex', code: 'VEN-06', name: 'Finolex & Electro Hub', contact: 'Sanjay Deshpande', phone: '+91 98190 66606', email: 'dispatch@finolexhub.in', city: 'Pune', cat: 'Electricals & Wiring', terms: 'Net 30', lead: 3, rel: 93, notes: 'Primary electrical cables, MCBs, and fans vendor.' },
    ];
    for (const v of vendorSeeds) {
      db.prepare(
        `INSERT INTO vendors (id, workspace_id, code, name, contact_name, phone, email, city, category, payment_terms, avg_lead_time_days, reliability_score, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      ).run(v.id, DEMO_WORKSPACE_ID, v.code, v.name, v.contact, v.phone, v.email, v.city, v.cat, v.terms, v.lead, v.rel, v.notes);
    }

    const vendorProdSeeds = [
      { id: 'vp_1', vid: 'ven_birla', pid: 'prod_cem_ut', cost: '332.00', lead: 2, moq: 50, qty: 2000, rating: '4.8' },
      { id: 'vp_2', vid: 'ven_sahyadri', pid: 'prod_cem_ut', cost: '338.00', lead: 3, moq: 40, qty: 1200, rating: '4.4' },
      { id: 'vp_3', vid: 'ven_maha', pid: 'prod_cem_ut', cost: '345.00', lead: 5, moq: 25, qty: 900, rating: '4.0' },
      { id: 'vp_4', vid: 'ven_birla', pid: 'prod_cem_amb', cost: '328.00', lead: 2, moq: 50, qty: 1500, rating: '4.8' },
      { id: 'vp_5', vid: 'ven_birla', pid: 'prod_cem_acc', cost: '326.00', lead: 2, moq: 50, qty: 1000, rating: '4.7' },
      { id: 'vp_6', vid: 'ven_birla', pid: 'prod_putty_birla', cost: '640.00', lead: 2, moq: 20, qty: 600, rating: '4.8' },
      { id: 'vp_7', vid: 'ven_pidilite', pid: 'prod_fev_sh', cost: '955.00', lead: 2, moq: 10, qty: 400, rating: '4.9' },
      { id: 'vp_8', vid: 'ven_pidilite', pid: 'prod_fev_mar', cost: '1185.00', lead: 2, moq: 10, qty: 300, rating: '4.9' },
      { id: 'vp_9', vid: 'ven_pidilite', pid: 'prod_drfix_lw', cost: '690.00', lead: 2, moq: 15, qty: 500, rating: '4.8' },
      { id: 'vp_10', vid: 'ven_pidilite', pid: 'prod_tile_adh', cost: '400.00', lead: 2, moq: 25, qty: 800, rating: '4.8' },
      { id: 'vp_11', vid: 'ven_asian', pid: 'prod_paint_apex', cost: '4100.00', lead: 2, moq: 5, qty: 200, rating: '4.8' },
      { id: 'vp_12', vid: 'ven_asian', pid: 'prod_paint_tractor', cost: '1630.00', lead: 2, moq: 10, qty: 250, rating: '4.7' },
      { id: 'vp_13', vid: 'ven_asian', pid: 'prod_primer_ap', cost: '2210.00', lead: 2, moq: 10, qty: 200, rating: '4.7' },
      { id: 'vp_14', vid: 'ven_finolex', pid: 'prod_wire_fin15', cost: '1255.00', lead: 3, moq: 10, qty: 500, rating: '4.7' },
      { id: 'vp_15', vid: 'ven_finolex', pid: 'prod_wire_fin25', cost: '1950.00', lead: 3, moq: 10, qty: 400, rating: '4.7' },
      { id: 'vp_16', vid: 'ven_finolex', pid: 'prod_fan_cr', cost: '1500.00', lead: 3, moq: 5, qty: 150, rating: '4.6' },
    ];
    for (const vp of vendorProdSeeds) {
      db.prepare(
        `INSERT INTO vendor_products (id, workspace_id, vendor_id, product_id, unit_cost, lead_time_days, min_order_qty, available_qty, quality_rating)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(vp.id, DEMO_WORKSPACE_ID, vp.vid, vp.pid, vp.cost, vp.lead, vp.moq, vp.qty, vp.rating);
    }

    // 8. Consistent Orders + Order Items + Invoices + Invoice Items + Payments + Allocations
    const prodMap = new Map(productSeeds.map((p) => [p.id, p]));

    const insertOrder = db.prepare(
      `INSERT INTO orders (
        id, workspace_id, order_number, customer_id, warehouse_id, order_date, delivery_date,
        subtotal, discount_amount, tax_amount, total_amount, status, notes, created_by, agent_run_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertOrderItem = db.prepare(
      `INSERT INTO order_items (
        id, workspace_id, order_id, product_id, quantity, unit_price, discount_pct, tax_rate, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertInvoice = db.prepare(
      `INSERT INTO invoices (
        id, workspace_id, invoice_number, customer_id, order_id, issue_date, due_date,
        subtotal, tax_amount, total_amount, paid_amount, outstanding_amount, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertInvItem = db.prepare(
      `INSERT INTO invoice_items (
        id, workspace_id, invoice_id, product_id, description, quantity, unit_price, tax_rate, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertPayment = db.prepare(
      `INSERT INTO payments (
        id, workspace_id, payment_number, customer_id, amount, unallocated_amount, payment_date, mode, reference, status, notes, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)`
    );
    const insertAlloc = db.prepare(
      `INSERT INTO payment_allocations (id, workspace_id, payment_id, invoice_id, amount, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    let invSeq = 1001;
    let paySeq = 5001;
    let ordSeq = 2001;

    interface SeedOrderSpec {
      customerId: string;
      warehouseId: string;
      daysAgo: number;
      status: string;
      items: Array<{ productId: string; qty: number }>;
      invoiceMode: 'paid' | 'unpaid' | 'partial' | 'overdue' | 'none';
      overdueDays?: number;
      partialRatio?: number;
    }

    const specificOrders: SeedOrderSpec[] = [
      // Rahul Traders: healthy customer, ~40,000 unpaid within 2.5L limit, plus past paid orders
      { customerId: 'cust_rahul', warehouseId: 'wh_pune', daysAgo: 45, status: 'delivered', items: [{ productId: 'prod_cem_ut', qty: 40 }, { productId: 'prod_fev_sh', qty: 6 }], invoiceMode: 'paid' },
      { customerId: 'cust_rahul', warehouseId: 'wh_pune', daysAgo: 12, status: 'delivered', items: [{ productId: 'prod_cem_ut', qty: 75 }, { productId: 'prod_fev_sh', qty: 5 }], invoiceMode: 'unpaid' },
      // Sharma Traders: ~1,88,000 unpaid against 2,00,000 limit!
      { customerId: 'cust_sharma', warehouseId: 'wh_pune', daysAgo: 52, status: 'delivered', items: [{ productId: 'prod_cem_ut', qty: 100 }], invoiceMode: 'paid' },
      { customerId: 'cust_sharma', warehouseId: 'wh_pune', daysAgo: 18, status: 'delivered', items: [{ productId: 'prod_tmt_12', qty: 18 }, { productId: 'prod_cem_ut', qty: 60 }], invoiceMode: 'unpaid' },
      { customerId: 'cust_sharma', warehouseId: 'wh_pune', daysAgo: 6, status: 'confirmed', items: [{ productId: 'prod_paint_apex', qty: 8 }], invoiceMode: 'unpaid' },
      // Gupta Traders: 3 overdue invoices (> 30 days)
      { customerId: 'cust_gupta', warehouseId: 'wh_mumbai', daysAgo: 125, status: 'delivered', items: [{ productId: 'prod_tmt_12', qty: 8 }], invoiceMode: 'overdue', overdueDays: 95 },
      { customerId: 'cust_gupta', warehouseId: 'wh_mumbai', daysAgo: 97, status: 'delivered', items: [{ productId: 'prod_cem_amb', qty: 80 }], invoiceMode: 'overdue', overdueDays: 67 },
      { customerId: 'cust_gupta', warehouseId: 'wh_mumbai', daysAgo: 78, status: 'delivered', items: [{ productId: 'prod_paint_apex', qty: 6 }], invoiceMode: 'overdue', overdueDays: 48 },
      // Raj Stores: clean standing
      { customerId: 'cust_raj', warehouseId: 'wh_mumbai', daysAgo: 28, status: 'delivered', items: [{ productId: 'prod_paint_tractor', qty: 10 }], invoiceMode: 'paid' },
      { customerId: 'cust_raj', warehouseId: 'wh_mumbai', daysAgo: 7, status: 'delivered', items: [{ productId: 'prod_paint_nerolac', qty: 16 }], invoiceMode: 'unpaid' },
      // Tiwari Hardware: overdue
      { customerId: 'cust_tiwari', warehouseId: 'wh_pune', daysAgo: 75, status: 'delivered', items: [{ productId: 'prod_cem_ut', qty: 65 }], invoiceMode: 'overdue', overdueDays: 45 },
      // Pending approval order in system
      { customerId: 'cust_mehta', warehouseId: 'wh_mumbai', daysAgo: 1, status: 'pending_approval', items: [{ productId: 'prod_fev_sh', qty: 15 }, { productId: 'prod_fev_mar', qty: 8 }], invoiceMode: 'none' },
      // Confirmed order holding reservation (matches 5 UltraTech & 2 Fevicol reserved in Pune)
      { customerId: 'cust_verma', warehouseId: 'wh_pune', daysAgo: 1, status: 'confirmed', items: [{ productId: 'prod_cem_ut', qty: 5 }, { productId: 'prod_fev_sh', qty: 2 }], invoiceMode: 'none' },
      // Confirmed order holding 10 Ambuja & 4 TMT reserved in Pune
      { customerId: 'cust_deshmukh', warehouseId: 'wh_pune', daysAgo: 1, status: 'processing', items: [{ productId: 'prod_cem_amb', qty: 10 }, { productId: 'prod_tmt_12', qty: 4 }], invoiceMode: 'none' },
    ];

    // Generate 42 more historical orders across the past 90 days across remaining customers & products
    const rotatingCustomers = customerSeeds.slice(4).map((c) => c.id);
    const rotatingProducts = productSeeds.filter((p) => p.id !== 'prod_cem_acc').map((p) => p.id);

    for (let i = 0; i < 42; i++) {
      const cid = rotatingCustomers[i % rotatingCustomers.length];
      const p1 = rotatingProducts[i % rotatingProducts.length];
      const p2 = rotatingProducts[(i + 7) % rotatingProducts.length];
      const daysAgo = 3 + ((i * 2) % 85);
      const isMumbai = i % 3 === 0;
      const invoiceMode: SeedOrderSpec['invoiceMode'] =
        i % 7 === 0 ? 'partial' : i % 5 === 0 ? 'unpaid' : i % 11 === 0 ? 'overdue' : 'paid';
      specificOrders.push({
        customerId: cid,
        warehouseId: isMumbai ? 'wh_mumbai' : 'wh_pune',
        daysAgo,
        status: daysAgo <= 3 ? 'shipped' : 'delivered',
        items: [
          { productId: p1, qty: 4 + (i % 12) },
          { productId: p2, qty: 2 + (i % 6) },
        ],
        invoiceMode,
        overdueDays: invoiceMode === 'overdue' ? 38 + (i % 20) : undefined,
        partialRatio: invoiceMode === 'partial' ? 0.5 : undefined,
      });
    }

    let orderItemSeq = 1;
    let invItemSeq = 1;
    let allocSeq = 1;

    for (const spec of specificOrders) {
      const orderId = `ord_${ordSeq}`;
      const orderNum = `ORD-${ordSeq}`;
      ordSeq++;
      const orderDate = dateDaysAgo(spec.daysAgo);
      const deliveryDate = dateDaysAgo(Math.max(0, spec.daysAgo - 2));
      const createdAt = isoDaysAgo(spec.daysAgo);

      let subtotal = new Decimal(0);
      let taxTotal = new Decimal(0);

      const lineRecords: Array<{
        productId: string;
        name: string;
        qty: number;
        unitPrice: string;
        taxRate: string;
        lineTotal: string;
      }> = [];

      for (const item of spec.items) {
        const prod = prodMap.get(item.productId)!;
        const unitPrice = new Decimal(prod.price);
        const qty = new Decimal(item.qty);
        const lineSub = unitPrice.mul(qty);
        const taxAmt = lineSub.mul(new Decimal(prod.tax)).div(100);
        const lineTotal = lineSub.plus(taxAmt).toDecimalPlaces(2);
        subtotal = subtotal.plus(lineSub);
        taxTotal = taxTotal.plus(taxAmt);
        lineRecords.push({
          productId: prod.id,
          name: prod.name,
          qty: item.qty,
          unitPrice: prod.price,
          taxRate: prod.tax,
          lineTotal: lineTotal.toFixed(2),
        });
      }

      const subStr = subtotal.toDecimalPlaces(2).toFixed(2);
      const taxStr = taxTotal.toDecimalPlaces(2).toFixed(2);
      const totalDec = subtotal.plus(taxTotal).toDecimalPlaces(2);
      const totalStr = totalDec.toFixed(2);

      insertOrder.run(
        orderId,
        DEMO_WORKSPACE_ID,
        orderNum,
        spec.customerId,
        spec.warehouseId,
        orderDate,
        deliveryDate,
        subStr,
        '0.00',
        taxStr,
        totalStr,
        spec.status,
        '',
        'Vikram Joshi',
        null,
        createdAt,
        createdAt
      );

      for (const lr of lineRecords) {
        insertOrderItem.run(
          `oi_${orderItemSeq++}`,
          DEMO_WORKSPACE_ID,
          orderId,
          lr.productId,
          lr.qty,
          lr.unitPrice,
          '0.00',
          lr.taxRate,
          lr.lineTotal
        );
      }

      if (spec.invoiceMode !== 'none') {
        const invId = `inv_${invSeq}`;
        const invNum = `INV-${invSeq}`;
        invSeq++;
        const issueDate = orderDate;
        const dueDate =
          spec.invoiceMode === 'overdue'
            ? dateDaysAgo(spec.overdueDays ?? 40)
            : dateDaysAhead(Math.max(5, 30 - spec.daysAgo));

        let paidDec = new Decimal(0);
        let invStatus = 'issued';
        if (spec.invoiceMode === 'paid') {
          paidDec = totalDec;
          invStatus = 'paid';
        } else if (spec.invoiceMode === 'partial') {
          paidDec = totalDec.mul(spec.partialRatio ?? 0.5).toDecimalPlaces(2);
          invStatus = 'partially_paid';
        } else if (spec.invoiceMode === 'overdue') {
          paidDec = new Decimal(0);
          invStatus = 'overdue';
        }
        const outstandingDec = totalDec.minus(paidDec).toDecimalPlaces(2);

        insertInvoice.run(
          invId,
          DEMO_WORKSPACE_ID,
          invNum,
          spec.customerId,
          orderId,
          issueDate,
          dueDate,
          subStr,
          taxStr,
          totalStr,
          paidDec.toFixed(2),
          outstandingDec.toFixed(2),
          invStatus,
          createdAt
        );

        for (const lr of lineRecords) {
          insertInvItem.run(
            `ii_${invItemSeq++}`,
            DEMO_WORKSPACE_ID,
            invId,
            lr.productId,
            lr.name,
            lr.qty,
            lr.unitPrice,
            lr.taxRate,
            lr.lineTotal
          );
        }

        if (paidDec.gt(0)) {
          const payId = `pay_${paySeq}`;
          const payNum = `PAY-${paySeq}`;
          paySeq++;
          const payDate = dateDaysAgo(Math.max(1, spec.daysAgo - 5));
          const mode = paySeq % 3 === 0 ? 'UPI' : paySeq % 2 === 0 ? 'RTGS' : 'NEFT';
          insertPayment.run(
            payId,
            DEMO_WORKSPACE_ID,
            payNum,
            spec.customerId,
            paidDec.toFixed(2),
            '0.00',
            payDate,
            mode,
            `UTR${20260000 + paySeq}`,
            `Payment against ${invNum}`,
            'Meera Iyer',
            isoDaysAgo(Math.max(1, spec.daysAgo - 5))
          );
          insertAlloc.run(`palc_${allocSeq++}`, DEMO_WORKSPACE_ID, payId, invId, paidDec.toFixed(2), isoDaysAgo(Math.max(1, spec.daysAgo - 5)));
        }
      }
    }

    // 2 Unallocated advance payments
    insertPayment.run(`pay_${paySeq}`, DEMO_WORKSPACE_ID, `PAY-${paySeq}`, 'cust_deshmukh', '25000.00', '25000.00', dateDaysAgo(2), 'NEFT', 'UTR20269911', 'Advance on-account payment pending invoice allocation', 'Meera Iyer', isoDaysAgo(2));
    paySeq++;
    insertPayment.run(`pay_${paySeq}`, DEMO_WORKSPACE_ID, `PAY-${paySeq}`, 'cust_patel', '15000.00', '15000.00', dateDaysAgo(1), 'UPI', 'UPI99812234', 'Advance payment received via UPI', 'Meera Iyer', isoDaysAgo(1));

    // 9. Purchase Orders (12 POs including delayed & pending approval)
    const poSeeds = [
      { id: 'po_3001', num: 'PO-3001', vid: 'ven_maha', wh: 'wh_pune', daysAgo: 10, expDays: -3, status: 'issued', pid: 'prod_cem_ut', qty: 120, recv: 0, cost: '345.00', notes: 'Delayed by 3 days due to Bhiwandi-Chakan transport strike.' },
      { id: 'po_3002', num: 'PO-3002', vid: 'ven_birla', wh: 'wh_pune', daysAgo: 1, expDays: 2, status: 'pending_approval', pid: 'prod_cem_ut', qty: 150, recv: 0, cost: '332.00', notes: 'Restock recommendation for Pune Central Godown.' },
      { id: 'po_3003', num: 'PO-3003', vid: 'ven_pidilite', wh: 'wh_pune', daysAgo: 14, expDays: -11, status: 'received', pid: 'prod_fev_sh', qty: 30, recv: 30, cost: '955.00', notes: 'Received in full.' },
      { id: 'po_3004', num: 'PO-3004', vid: 'ven_asian', wh: 'wh_mumbai', daysAgo: 20, expDays: -16, status: 'received', pid: 'prod_paint_apex', qty: 20, recv: 20, cost: '4100.00', notes: 'Delivered to Bhiwandi hub.' },
      { id: 'po_3005', num: 'PO-3005', vid: 'ven_finolex', wh: 'wh_pune', daysAgo: 5, expDays: 1, status: 'issued', pid: 'prod_wire_fin15', qty: 40, recv: 0, cost: '1255.00', notes: 'In transit.' },
      { id: 'po_3006', num: 'PO-3006', vid: 'ven_birla', wh: 'wh_mumbai', daysAgo: 30, expDays: -27, status: 'received', pid: 'prod_cem_amb', qty: 100, recv: 100, cost: '328.00', notes: 'Completed.' },
      { id: 'po_3007', num: 'PO-3007', vid: 'ven_pidilite', wh: 'wh_mumbai', daysAgo: 4, expDays: 1, status: 'partially_received', pid: 'prod_drfix_lw', qty: 40, recv: 25, cost: '690.00', notes: '15 cans balance expected tomorrow.' },
      { id: 'po_3008', num: 'PO-3008', vid: 'ven_sahyadri', wh: 'wh_pune', daysAgo: 40, expDays: -36, status: 'received', pid: 'prod_cem_ut', qty: 100, recv: 100, cost: '338.00', notes: 'Completed.' },
      { id: 'po_3009', num: 'PO-3009', vid: 'ven_asian', wh: 'wh_pune', daysAgo: 25, expDays: -22, status: 'received', pid: 'prod_paint_tractor', qty: 25, recv: 25, cost: '1630.00', notes: 'Completed.' },
      { id: 'po_3010', num: 'PO-3010', vid: 'ven_finolex', wh: 'wh_mumbai', daysAgo: 18, expDays: -14, status: 'received', pid: 'prod_fan_cr', qty: 20, recv: 20, cost: '1500.00', notes: 'Completed.' },
    ];
    for (const po of poSeeds) {
      const total = new Decimal(po.cost).mul(po.qty).toFixed(2);
      const expDate = po.expDays < 0 ? dateDaysAgo(-po.expDays) : dateDaysAhead(po.expDays);
      db.prepare(
        `INSERT INTO purchase_orders (id, workspace_id, po_number, vendor_id, warehouse_id, order_date, expected_date, total_amount, status, notes, created_by, agent_run_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      ).run(po.id, DEMO_WORKSPACE_ID, po.num, po.vid, po.wh, dateDaysAgo(po.daysAgo), expDate, total, po.status, po.notes, 'Suresh Nair', isoDaysAgo(po.daysAgo), now);
      db.prepare(
        `INSERT INTO purchase_order_items (id, workspace_id, purchase_order_id, product_id, quantity, received_quantity, unit_cost, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(`poi_${po.id}`, DEMO_WORKSPACE_ID, po.id, po.pid, po.qty, po.recv, po.cost, total);
    }

    // 10. Business Rules
    const rules = [
      { id: 'rule_high_val', name: 'High-Value Order Approval', desc: 'Orders with total value exceeding ₹25,000 require Manager or Owner approval before confirmation.', cat: 'Order Approval', enabled: 1, cond: { field: 'order_total', operator: 'gt', value: 25000 }, action: 'require_approval', priority: 10 },
      { id: 'rule_credit_limit', name: 'Credit Limit Breach Gate', desc: 'Orders where customer exposure exceeds configured credit limit must be blocked from auto-confirmation and escalated for approval.', cat: 'Credit Policy', enabled: 1, cond: { field: 'credit_exceeded', operator: 'eq', value: true }, action: 'require_approval', priority: 5 },
      { id: 'rule_overdue_block', name: 'Overdue Account Hold', desc: 'Customers with invoices overdue beyond 30 days require credit override approval for new orders.', cat: 'Overdue Accounts', enabled: 1, cond: { field: 'overdue_days', operator: 'gt', value: 30 }, action: 'require_approval', priority: 8 },
      { id: 'rule_discount_cap', name: 'Maximum Discount Threshold', desc: 'Discounts above 5% cannot be applied autonomously and require Sales Manager sign-off.', cat: 'Discount Limits', enabled: 1, cond: { field: 'discount_pct', operator: 'gt', value: 5 }, action: 'require_approval', priority: 12 },
      { id: 'rule_low_stock', name: 'Low Stock Reorder Trigger', desc: 'When available stock falls below reorder threshold, trigger procurement recommendation.', cat: 'Stock Thresholds', enabled: 1, cond: { field: 'below_reorder', operator: 'eq', value: true }, action: 'recommend_reorder', priority: 15 },
      { id: 'rule_po_approval', name: 'Purchase Order Execution Gate', desc: 'All AI-drafted purchase orders require Inventory Manager or Owner approval prior to vendor issuance.', cat: 'Purchase Order Approval', enabled: 1, cond: { field: 'po_total', operator: 'gt', value: 0 }, action: 'require_approval', priority: 7 },
      { id: 'rule_msg_approval', name: 'External Collection Message Gate', desc: 'Collection reminders and WhatsApp/SMS drafts require human approval before sending.', cat: 'Message Approvals', enabled: 1, cond: { field: 'external_message', operator: 'eq', value: true }, action: 'require_approval', priority: 6 },
    ];
    for (const r of rules) {
      db.prepare(
        `INSERT INTO business_rules (id, workspace_id, name, description, category, enabled, condition_json, action_type, priority, version, updated_by, effective_date, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Rajesh Kulkarni', ?, ?)`
      ).run(r.id, DEMO_WORKSPACE_ID, r.name, r.desc, r.cat, r.enabled, JSON.stringify(r.cond), r.action, r.priority, dateDaysAgo(60), now);
    }

    // 11. Pending Approvals & Tasks
    db.prepare(
      `INSERT INTO approvals (id, workspace_id, agent_run_id, action_type, entity_type, entity_id, title, reason, business_impact, risk_level, payload_json, payload_hash, evidence_json, status, requested_by, expires_at, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'VyaparFlow Agent', ?, ?)`
    ).run(
      'apr_seed_1',
      DEMO_WORKSPACE_ID,
      'confirm_order',
      'order',
      'ord_2012',
      'Approve Order ORD-2012 for Mehta Ply & Laminates',
      'Order value ₹33,759.80 exceeds the ₹25,000.00 autonomous threshold.',
      'Reserves 15 buckets Fevicol SH 5kg & 8 buckets Fevicol Marine at Mumbai Bhiwandi Hub.',
      'medium',
      JSON.stringify({ order_id: 'ord_2012', customer_id: 'cust_mehta', total_amount: '33759.80' }),
      crypto.createHash('sha256').update(JSON.stringify({ order_id: 'ord_2012', customer_id: 'cust_mehta', total_amount: '33759.80' })).digest('hex'),
      JSON.stringify([{ source_type: 'order', record_id: 'ord_2012', summary: 'Mehta Ply & Laminates · ₹33,759.80' }]),
      dateDaysAhead(3) + 'T23:59:59Z',
      isoDaysAgo(1)
    );

    db.prepare(
      `INSERT INTO approvals (id, workspace_id, agent_run_id, action_type, entity_type, entity_id, title, reason, business_impact, risk_level, payload_json, payload_hash, evidence_json, status, requested_by, expires_at, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'Suresh Nair', ?, ?)`
    ).run(
      'apr_seed_2',
      DEMO_WORKSPACE_ID,
      'issue_purchase_order',
      'purchase_order',
      'po_3002',
      'Approve Purchase Order PO-3002 to Birla Infra Supply',
      'Pune Central Godown UltraTech Cement stock (80 available) is below 90-bag reorder threshold.',
      'Issues PO for 150 bags at ₹332.00/bag (Total ₹49,800.00, 2-day lead time).',
      'medium',
      JSON.stringify({ po_id: 'po_3002', vendor_id: 'ven_birla', total_amount: '49800.00' }),
      crypto.createHash('sha256').update(JSON.stringify({ po_id: 'po_3002', vendor_id: 'ven_birla', total_amount: '49800.00' })).digest('hex'),
      JSON.stringify([{ source_type: 'purchase_order', record_id: 'po_3002', summary: 'Birla Infra Supply · 150 bags @ ₹332' }]),
      dateDaysAhead(5) + 'T23:59:59Z',
      isoDaysAgo(1)
    );

    const taskSeeds = [
      { id: 'tsk_1', type: 'Collection Follow-up', title: 'Follow up with Gupta Traders on 3 overdue invoices', desc: 'Total overdue ₹1,09,327 across 48–95 days past due. Confirm NEFT date.', prio: 'high', assignee: 'Meera Iyer', relType: 'customer', relId: 'cust_gupta', status: 'open', due: dateDaysAhead(1) },
      { id: 'tsk_2', type: 'Vendor Escalation', title: 'Track delayed PO-3001 with Maharashtra Building Mart', desc: 'PO-3001 (120 UltraTech Cement bags) is 3 days past expected arrival.', prio: 'high', assignee: 'Suresh Nair', relType: 'purchase_order', relId: 'po_3001', status: 'in_progress', due: dateDaysAhead(0) },
      { id: 'tsk_3', type: 'Inventory Replenishment', title: 'Review ACC Suraksha Cement zero-stock alert (Pune)', desc: 'Pune Central Godown has 0 bags on hand. Decide transfer from Mumbai or fresh PO.', prio: 'medium', assignee: 'Suresh Nair', relType: 'product', relId: 'prod_cem_acc', status: 'open', due: dateDaysAhead(2) },
      { id: 'tsk_4', type: 'Credit Review', title: 'Review Sharma Traders credit limit utilization', desc: 'Current unpaid invoices approach ₹2,00,000 limit.', prio: 'medium', assignee: 'Vikram Joshi', relType: 'customer', relId: 'cust_sharma', status: 'open', due: dateDaysAhead(3) },
    ];
    for (const t of taskSeeds) {
      db.prepare(
        `INSERT INTO tasks (id, workspace_id, task_type, title, description, priority, assignee, related_entity_type, related_entity_id, status, due_date, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Rajesh Kulkarni', ?)`
      ).run(t.id, DEMO_WORKSPACE_ID, t.type, t.title, t.desc, t.prio, t.assignee, t.relType, t.relId, t.status, t.due, isoDaysAgo(2));
    }

    // 12. Seeded Documents (including a clean sample PO & a policy reference)
    db.prepare(
      `INSERT INTO documents (id, workspace_id, filename, mime_type, file_size, doc_type, raw_text, extracted_json, safety_status, safety_notes, associated_entity_type, associated_entity_id, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'doc_seed_1',
      DEMO_WORKSPACE_ID,
      'PO_RahulTraders_Nov.txt',
      'text/plain',
      412,
      'Purchase Order',
      'Customer: Rahul Traders (Pune)\nItems: 20 bags UltraTech Cement 50kg, 5 buckets Fevicol SH 5kg\nRequested Delivery: Tomorrow morning 10 AM\nNotes: Standard 30-day credit terms.',
      JSON.stringify({ customer_name: 'Rahul Traders', items: [{ product: 'UltraTech Cement 50kg Bag', quantity: 20, unit: 'bag' }, { product: 'Fevicol SH 5kg Bucket', quantity: 5, unit: 'bucket' }], delivery_date: 'tomorrow' }),
      'clean',
      'Verified untrusted data block; no policy violations detected.',
      'customer',
      'cust_rahul',
      'Vikram Joshi',
      isoDaysAgo(3)
    );

    // 13. Seeded Benchmark Cases (15 ground-truth queries for SIE Evaluation)
    const bmCases = [
      { id: 'bmc_1', q: 'cement ka bag', cat: 'Product Alias (Hinglish)', type: 'product', ids: ['prod_cem_ut'], amb: 0, notes: 'Hinglish alias matching UltraTech Cement 50kg Bag' },
      { id: 'bmc_2', q: 'सीमेंट 50kg', cat: 'Product Alias (Hindi)', type: 'product', ids: ['prod_cem_ut'], amb: 0, notes: 'Devanagari Hindi query for cement' },
      { id: 'bmc_3', q: 'Rahul bhai', cat: 'Customer Alias', type: 'customer', ids: ['cust_rahul'], amb: 0, notes: 'Colloquial alias for Rahul Traders' },
      { id: 'bmc_4', q: 'paint 20 litre', cat: 'Ambiguous Product', type: 'product', ids: ['prod_paint_apex', 'prod_paint_berger'], amb: 1, notes: 'Matches multiple 20L paint buckets (Apex & WeatherCoat)' },
      { id: 'bmc_5', q: 'fevicol wood glue', cat: 'Semantic Product', type: 'product', ids: ['prod_fev_sh', 'prod_fev_mar'], amb: 0, notes: 'Semantic match to Fevicol SH & Marine' },
      { id: 'bmc_6', q: 'sariya 12mm', cat: 'Product Alias (Hinglish)', type: 'product', ids: ['prod_tmt_12'], amb: 0, notes: 'Hinglish term for Tata Tiscon TMT Bar 12mm' },
      { id: 'bmc_7', q: 'पानी की टंकी 1000L', cat: 'Product Alias (Hindi)', type: 'product', ids: ['prod_tank_sin'], amb: 0, notes: 'Hindi query for Sintex 1000L water tank' },
      { id: 'bmc_8', q: 'Gupta Buildmart overdue', cat: 'Customer Alias', type: 'customer', ids: ['cust_gupta'], amb: 0, notes: 'Alias for Gupta Traders' },
      { id: 'bmc_9', q: 'bijli wire 1.5 sqmm', cat: 'Semantic + Alias', type: 'product', ids: ['prod_wire_fin15', 'prod_wire_pol15'], amb: 0, notes: 'Matches 1.5 sqmm Finolex & Polycab wires' },
      { id: 'bmc_10', q: 'waterproofing chemical', cat: 'Semantic Product', type: 'product', ids: ['prod_drfix_lw'], amb: 0, notes: 'Semantic description match to Dr. Fixit Pidiproof LW+' },
      { id: 'bmc_11', q: 'invoice INV-1006', cat: 'Exact Document ID', type: 'invoice', ids: ['inv_1006'], amb: 0, notes: 'Exact invoice lookup' },
      { id: 'bmc_12', q: 'Sharma Ji Pune', cat: 'Customer Alias', type: 'customer', ids: ['cust_sharma'], amb: 0, notes: 'Alias + city match for Sharma Traders' },
      { id: 'bmc_13', q: 'paint can', cat: 'Ambiguous Product', type: 'product', ids: ['prod_paint_apex', 'prod_paint_tractor', 'prod_paint_berger', 'prod_paint_nerolac'], amb: 1, notes: 'Highly ambiguous paint query requiring clarification' },
      { id: 'bmc_14', q: 'taala 7 lever', cat: 'Product Alias (Hinglish)', type: 'product', ids: ['prod_lock_god'], amb: 0, notes: 'Hinglish query for Godrej Nav-Tal padlock' },
      { id: 'bmc_15', q: 'wall putty 40kg', cat: 'Product Match', type: 'product', ids: ['prod_putty_birla', 'prod_jk_putty'], amb: 0, notes: 'Matches Birla & JK 40kg wall putty' },
    ];
    for (const bc of bmCases) {
      db.prepare(
        `INSERT INTO benchmark_cases (id, workspace_id, query, category, expected_entity_type, expected_entity_ids_json, is_ambiguous, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(bc.id, DEMO_WORKSPACE_ID, bc.q, bc.cat, bc.type, JSON.stringify(bc.ids), bc.amb, bc.notes);
    }

    // 14. Seeded Notifications & Initial Audit Record
    const notifs = [
      { id: 'not_1', title: '2 Pending Approvals', msg: 'Order ORD-2012 (Mehta Ply) and PO-3002 (Birla Infra) require your review.', prio: 'high', cat: 'approval', rType: 'approval', rId: 'apr_seed_1', view: 'approvals' },
      { id: 'not_2', title: 'Low Stock: UltraTech Cement', msg: 'Pune Central Godown available stock is 80 bags (threshold: 90).', prio: 'high', cat: 'inventory', rType: 'product', rId: 'prod_cem_ut', view: 'inventory' },
      { id: 'not_3', title: 'Delayed Purchase Order PO-3001', msg: 'Maharashtra Building Mart delivery is 3 days past expected date.', prio: 'medium', cat: 'procurement', rType: 'purchase_order', rId: 'po_3001', view: 'purchase_orders' },
      { id: 'not_4', title: 'Overdue Account: Gupta Traders', msg: '3 invoices overdue up to 95 days. Follow-up recommended.', prio: 'high', cat: 'collections', rType: 'customer', rId: 'cust_gupta', view: 'collections' },
    ];
    for (const n of notifs) {
      db.prepare(
        `INSERT INTO notifications (id, workspace_id, title, message, priority, category, related_entity_type, related_entity_id, action_view, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(n.id, DEMO_WORKSPACE_ID, n.title, n.msg, n.prio, n.cat, n.rType, n.rId, n.view, isoDaysAgo(1));
    }

    // Seed 1 historical completed agent run + 1 failed agent run so Agent Activity & Dashboard aren't empty on initial load
    db.prepare(
      `INSERT INTO agent_runs (id, workspace_id, conversation_id, user_id, user_name, request_text, detected_language, intent, workflow_type, status, current_step, structured_request_json, evidence_json, business_context_json, result_summary, error_message, duration_ms, steps_count, tools_count, created_at, updated_at)
       VALUES (?, ?, NULL, 'usr_owner', 'Rajesh Kulkarni', ?, 'en', 'vendor_comparison', 'procurement', 'completed', 'Audit logged', ?, ?, ?, ?, NULL, 1240, 6, 4, ?, ?)`
    ).run(
      'run_seed_ok',
      DEMO_WORKSPACE_ID,
      'Compare vendors for UltraTech Cement 50kg Bag and recommend best option for Pune.',
      JSON.stringify({ intent: 'vendor_comparison', product: 'UltraTech Cement 50kg Bag', warehouse: 'Pune Central Godown' }),
      JSON.stringify([{ source_type: 'vendor', record_id: 'ven_birla', summary: 'Birla Infra Supply · ₹332/bag · 2d lead · 96% reliability' }]),
      JSON.stringify({ warehouse: 'Pune Central Godown', current_available: 80, threshold: 90 }),
      'Recommended Birla Infra Supply (₹332/bag, 2-day lead time, 96% reliability) over Sahyadri Logistics (₹338/bag) and Maharashtra Building Mart (₹345/bag). Draft PO-3002 created for approval.',
      isoDaysAgo(1),
      isoDaysAgo(1)
    );

    db.prepare(
      `INSERT INTO agent_runs (id, workspace_id, conversation_id, user_id, user_name, request_text, detected_language, intent, workflow_type, status, current_step, structured_request_json, evidence_json, business_context_json, result_summary, error_message, duration_ms, steps_count, tools_count, created_at, updated_at)
       VALUES (?, ?, NULL, 'usr_sales_exec', 'Rohit Patil', ?, 'en', 'create_order', 'order_creation', 'failed', 'Inventory verification', ?, ?, ?, '', ?, 680, 4, 3, ?, ?)`
    ).run(
      'run_seed_fail',
      DEMO_WORKSPACE_ID,
      'Create immediate dispatch order for 50 bags ACC Suraksha Cement from Pune Central Godown.',
      JSON.stringify({ intent: 'create_order', product: 'ACC Suraksha Cement 50kg Bag', quantity: 50, warehouse: 'wh_pune' }),
      JSON.stringify([{ source_type: 'inventory', record_id: 'inv_prod_cem_acc_pune', summary: 'ACC Suraksha Cement · Pune Available: 0 bags' }]),
      JSON.stringify({ warehouse: 'Pune Central Godown', available: 0, mumbai_available: 18 }),
      'Insufficient stock in Pune Central Godown (0 bags available; Mumbai hub holds 18 bags). Order creation halted by stock safeguard.',
      isoDaysAgo(2),
      isoDaysAgo(2)
    );

    db.prepare(
      `INSERT INTO audit_logs (id, workspace_id, actor, actor_role, event_type, action, entity_type, entity_id, agent_run_id, tool_name, approval_id, payload_summary, outcome, created_at)
       VALUES (?, ?, 'Rajesh Kulkarni', 'Owner', 'workspace_seeded', 'reset_demo_workspace', 'workspace', ?, NULL, NULL, NULL, 'Seeded Shree Ganesh Distributors demo dataset (24 customers, 36 products, 56 orders, 50 invoices, 6 vendors)', 'success', ?)`
    ).run('aud_seed_1', DEMO_WORKSPACE_ID, DEMO_WORKSPACE_ID, now);
  });

  tx();
}
