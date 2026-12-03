import { useState } from 'react';
import { ArrowRight, CheckCircle2, Lock, ShieldCheck, SlidersHorizontal, Workflow, X } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import type { NavSection } from '../types';

interface LandingPageProps {
  onEnterDemo: (targetView?: NavSection, initialPrompt?: string) => Promise<void>;
  onLogin: (email: string, password: string) => Promise<void>;
  loading: boolean;
}

const DEMO_SCENARIOS = [
  {
    code: 'Scenario A',
    title: 'Hinglish End-to-End Order',
    prompt: 'Rahul bhai, 20 cement ke bag aur 5 Fevicol bhej dena. Kal delivery chahiye.',
    outcome: 'Resolves Rahul Traders & multilingual SKUs, verifies Pune stock & credit, creates draft, requests L2 approval.',
  },
  {
    code: 'Scenario B',
    title: 'Credit Limit Violation',
    prompt: 'Send 100 bags of cement to Sharma Traders.',
    outcome: 'Detects credit exposure exceeding ₹2,00,000 policy limit and triggers credit escalation gate.',
  },
  {
    code: 'Scenario C',
    title: 'Ambiguous Product Clarification',
    prompt: 'Send 10 paint cans to Raj Stores.',
    outcome: 'SIE retrieval surfaces 4 paint SKUs and pauses for explicit user clarification instead of guessing.',
  },
  {
    code: 'Scenario D',
    title: 'Warehouse Stock Shortage',
    prompt: 'Fulfil the order for 100 bags of cement.',
    outcome: 'Identifies Pune shortage (80 avail), calculates Mumbai hub split (40 avail), and suggests vendor restock.',
  },
  {
    code: 'Scenario E',
    title: 'Overdue Collections Follow-up',
    prompt: 'Follow up with Gupta Traders regarding their overdue invoices.',
    outcome: 'Fetches 3 overdue invoices, drafts Hinglish/English reminder, and gates send behind approval.',
  },
  {
    code: 'Scenario F',
    title: 'Procurement & Vendor Comparison',
    prompt: 'We are running low on cement. Find the best vendor and prepare a purchase order.',
    outcome: 'Compares Birla Infra, Sahyadri & Maharashtra Mart by cost/lead time/reliability and drafts PO.',
  },
];

export function LandingPage({ onEnterDemo, onLogin, loading }: LandingPageProps) {
  const [showSignIn, setShowSignIn] = useState(false);
  const [email, setEmail] = useState('rajesh@shreeganesh.in');
  const [password, setPassword] = useState('demo1234');
  const [authErr, setAuthErr] = useState('');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [bayImgFailed, setBayImgFailed] = useState(false);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    try {
      await onLogin(email, password);
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Sign in failed');
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Strict 3-Zone Top Navigation Contract */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-6 py-4">
          <a href="#top" className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0">
            <BrandLogo size={26} />
            <span className="font-display">VyaparFlow AI</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#64748B]">
            <a href="#workflow" className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Workflow
            </a>
            <a href="#capabilities" className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <a href="#superlinked" className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Superlinked SIE
            </a>
            <a href="#scenarios" className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Demo Scenarios
            </a>
          </nav>

          <div className="shrink-0">
            <button
              onClick={() => onEnterDemo('dashboard')}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg bg-[#4338CA] px-4 py-2 text-sm font-medium text-white hover:bg-[#3730A3] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <span>{loading ? 'Entering...' : 'Enter Demo Workspace'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="mx-auto max-w-[1280px] px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between py-2">
            <div>
              <p className="text-xs font-medium tracking-wide text-[#4338CA] mb-4">
                Built for Indian Wholesalers &amp; Distributors · Shree Ganesh Distributors Demo
              </p>
              <h1 className="font-display text-[clamp(2.25rem,4vw,3.6rem)] font-bold leading-[1.08] tracking-tight text-[#0F172A] text-balance">
                Your Business Operations, Handled Intelligently.
              </h1>
              <p className="mt-4 text-lg font-medium text-[#0D9488]">
                Understand. Decide. Act. Verify.
              </p>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-[#64748B]">
                VyaparFlow AI helps Indian distributors manage orders, customers, inventory, credit, procurement, and collections using an intelligent business operations agent—grounded in deterministic backend logic and human approval gates.
              </p>
            </div>

            <div className="mt-8">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={() => onEnterDemo('dashboard')}
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#4338CA] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#3730A3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Enter Demo Workspace</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  onClick={() => onEnterDemo('agent')}
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-5 py-2.5 text-sm font-medium text-[#0F172A] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Explore AI Agent</span>
                </button>
                <button
                  onClick={() => setShowSignIn(true)}
                  className="px-3 py-2.5 text-sm font-medium text-[#64748B] hover:text-[#0F172A] underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Sign In with Credentials
                </button>
              </div>
              <p className="mt-4 text-xs text-[#64748B]">
                Supports English, Hindi, Hinglish &amp; Marathi · Typed Tool Registry · Payload-Bound Approvals
              </p>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[340px] overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
              {!heroImgFailed ? (
                <img
                  src="/src/assets/images/hero_vyapar_operations_1796031234547.jpg"
                  alt="Indian wholesale distribution warehouse and operations command desk"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full min-h-[340px] flex-col items-center justify-center bg-slate-100 p-8 text-center">
                  <Workflow className="h-10 w-10 text-[#4338CA] mb-3" />
                  <p className="font-display font-semibold text-[#0F172A]">Shree Ganesh Distributors Operations Hub</p>
                  <p className="text-sm text-[#64748B] mt-1">Pune Central Godown &amp; Mumbai Bhiwandi Logistics</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Problem & Solution */}
      <section className="border-y border-[#E2E8F0] bg-white py-16">
        <div className="mx-auto max-w-[1280px] px-6 grid grid-cols-1 md:grid-cols-2 gap-12">
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#DC2626] mb-2">01. The Operational Bottleneck</p>
            <h2 className="font-display text-2xl font-bold text-[#0F172A] text-balance">
              Manual WhatsApp orders, fragmented spreadsheets, and blind credit risk.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              Distributors receive orders in mixed Hinglish voice notes, PDF purchase orders, and text messages—forcing teams to manually cross-check Pune vs. Mumbai godown stock, overdue invoices, and credit caps before confirming a single dispatch.
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#0D9488] mb-2">02. The Agentic Solution</p>
            <h2 className="font-display text-2xl font-bold text-[#0F172A] text-balance">
              Verified reasoning paired with deterministic ERP rules and human sign-off.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              VyaparFlow AI uses Groq Cloud to normalize multilingual requests, Superlinked SIE to match colloquial product and customer aliases, and deterministic SQLite engines to verify credit and inventory before routing drafts through human approval.
            </p>
          </div>
        </div>
      </section>

      {/* Agent Workflow Pipeline */}
      <section id="workflow" className="mx-auto max-w-[1280px] px-6 py-16">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-semibold text-[#4338CA] mb-2">03. Durable State Machine</p>
          <h2 className="font-display text-3xl font-bold text-[#0F172A] text-balance">
            Every request moves through an auditable, verifiable workflow.
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { step: '01', title: 'Understand & Guardrail', desc: 'Validates input against prompt-injection rules and extracts structured multilingual intent via Groq Cloud.' },
            { step: '02', title: 'SIE Retrieval & Rerank', desc: 'Matches Hinglish, Hindi & Marathi aliases across customers, catalogue SKUs, and historical notes.' },
            { step: '03', title: 'Deterministic Checks', desc: 'Computes live warehouse stock (On Hand - Reserved) and Decimal credit exposure against active rules.' },
            { step: '04', title: 'Approve, Execute & Verify', desc: 'Persists order or PO draft, binds approval to payload hash, revalidates stock, and logs audit trail.' },
          ].map((item) => (
            <div key={item.step} className="rounded-xl border border-[#E2E8F0] bg-white p-6">
              <span className="font-mono text-xs font-semibold text-[#4338CA]">{item.step}</span>
              <h3 className="mt-2 font-display text-base font-semibold text-[#0F172A]">{item.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Capabilities Asymmetric Bento */}
      <section id="capabilities" className="border-t border-[#E2E8F0] bg-white py-16">
        <div className="mx-auto max-w-[1280px] px-6">
          <div className="max-w-2xl mb-10">
            <p className="text-xs font-semibold text-[#4338CA] mb-2">04. Full Distribution Suite</p>
            <h2 className="font-display text-3xl font-bold text-[#0F172A] text-balance">
              18 integrated modules grounded in a single source of truth.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { title: 'Order & Credit Operations', text: 'Manual and AI-assisted order creation with deterministic exposure checks and automatic approval triggers.' },
                { title: 'Multi-Warehouse Inventory', text: 'Atomic stock reservations, warehouse transfers, reorder thresholds, and movement audit trails.' },
                { title: 'Vendor & Procurement AI', text: 'Compare supplier unit cost, lead times, and reliability before preparing draft purchase orders.' },
                { title: 'Invoices, Payments & Collections', text: 'PDF tax invoices, payment allocations, configurable aging buckets, and Hinglish reminder drafts.' },
                { title: 'Document Intelligence', text: 'Upload PDF, XLSX, CSV, DOCX, or images with MIME gates, OCR extraction, and injection isolation.' },
                { title: 'RBAC & Guardrails', text: '7 role profiles, L0–L3 tool risk matrix, step/loop budgets, and immutable workspace audit logs.' },
              ].map((cap) => (
                <div key={cap.title} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-5">
                  <h3 className="font-display text-sm font-semibold text-[#0F172A]">{cap.title}</h3>
                  <p className="mt-1.5 text-sm text-[#64748B] leading-relaxed">{cap.text}</p>
                </div>
              ))}
            </div>

            <div className="lg:col-span-5 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
              {!bayImgFailed ? (
                <img
                  src="/src/assets/images/warehouse_dispatch_bay_1796031236111.jpg"
                  alt="Organized cement bags, adhesive drums, and hardware cartons in dispatch bay"
                  referrerPolicy="no-referrer"
                  onError={() => setBayImgFailed(true)}
                  className="h-full w-full object-cover min-h-[280px]"
                />
              ) : (
                <div className="flex h-full min-h-[280px] items-center justify-center p-8 text-sm text-[#64748B]">
                  Pune Central Godown &amp; Mumbai Bhiwandi Hub
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Superlinked SIE & Guardrails */}
      <section id="superlinked" className="mx-auto max-w-[1280px] px-6 py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white p-8">
            <p className="text-xs font-semibold text-[#0D9488] mb-2">05. Superlinked Intelligence Engine (SIE)</p>
            <h2 className="font-display text-2xl font-bold text-[#0F172A] text-balance">
              Honest semantic retrieval &amp; reranking—never a source of stale financial truth.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              VyaparFlow AI routes colloquial queries such as &ldquo;cement ka bag&rdquo;, &ldquo;Rahul bhai&rdquo;, or &ldquo;पानी की टंकी&rdquo; through a centralized SIE service supporting encoding, hybrid retrieval, and cross-encoder reranking. Every matched candidate is then verified against live SQLite records before pricing, stock, or credit calculations run.
            </p>
            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm text-[#0F172A]">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-[#0D9488] mt-0.5 shrink-0" />
                <span>Live SIE capability detection &amp; latency telemetry</span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-[#0D9488] mt-0.5 shrink-0" />
                <span>Controlled 3-way evaluation benchmark (Keyword vs SIE vs Rerank)</span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-[#0D9488] mt-0.5 shrink-0" />
                <span>Explicitly labelled local hybrid fallback when API key is unset</span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-[#0D9488] mt-0.5 shrink-0" />
                <span>Ambiguity detection that asks clarification instead of guessing</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs font-semibold text-[#4338CA] mb-2">06. Guardrails &amp; Human Approval</p>
              <h3 className="font-display text-xl font-bold text-[#0F172A]">
                Zero autonomous financial leaks.
              </h3>
              <ul className="mt-4 space-y-3 text-sm text-[#64748B]">
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-[#4338CA] mt-0.5 shrink-0" />
                  <span>Prompt-injection scanner isolates untrusted uploaded PDFs and notes.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Lock className="h-4 w-4 text-[#4338CA] mt-0.5 shrink-0" />
                  <span>Approvals bind to a SHA-256 payload hash and revalidate stock on execution.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <SlidersHorizontal className="h-4 w-4 text-[#4338CA] mt-0.5 shrink-0" />
                  <span>Configurable L0–L3 autonomy levels and deterministic business rules.</span>
                </li>
              </ul>
            </div>
            <button
              onClick={() => onEnterDemo('guardrails')}
              className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-[#4338CA] hover:text-[#3730A3] cursor-pointer"
            >
              <span>Inspect Guardrails &amp; Rules Console</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Demo Scenarios Launcher Preview */}
      <section id="scenarios" className="border-t border-[#E2E8F0] bg-white py-16">
        <div className="mx-auto max-w-[1280px] px-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-xs font-semibold text-[#4338CA] mb-2">07. Live Test Scenarios</p>
              <h2 className="font-display text-3xl font-bold text-[#0F172A]">
                Try any real operational workflow in one click.
              </h2>
            </div>
            <button
              onClick={() => onEnterDemo('agent')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#4338CA] px-4 py-2 text-sm font-medium text-white hover:bg-[#3730A3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Open AI Agent Workspace</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {DEMO_SCENARIOS.map((sc) => (
              <button
                key={sc.code}
                onClick={() => onEnterDemo('agent', sc.prompt)}
                className="text-left rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-5 hover:border-[#4338CA] hover:bg-white transition-colors cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                    <span className="font-mono font-medium text-[#4338CA]">{sc.code}</span>
                    <span>Click to launch</span>
                  </div>
                  <h3 className="mt-2 font-display text-base font-semibold text-[#0F172A]">{sc.title}</h3>
                  <p className="mt-2 rounded-lg bg-white border border-[#E2E8F0] px-3 py-2 font-mono text-xs text-[#0F172A]">
                    &ldquo;{sc.prompt}&rdquo;
                  </p>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#64748B]">{sc.outcome}</p>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2E8F0] bg-[#F8FAFC] py-8">
        <div className="mx-auto max-w-[1280px] px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#64748B]">
          <div className="flex items-center gap-2">
            <BrandLogo size={20} />
            <span className="font-medium text-[#0F172A]">VyaparFlow AI</span>
            <span aria-hidden="true">·</span>
            <span>Seeded Demo Workspace: Shree Ganesh Distributors</span>
          </div>
          <div className="flex items-center gap-6">
            <button onClick={() => onEnterDemo('sie_intelligence')} className="hover:text-[#0F172A] cursor-pointer">
              SIE Intelligence
            </button>
            <button onClick={() => onEnterDemo('sie_benchmark')} className="hover:text-[#0F172A] cursor-pointer">
              SIE Benchmark
            </button>
            <button onClick={() => setShowSignIn(true)} className="hover:text-[#0F172A] cursor-pointer">
              Workspace Login
            </button>
          </div>
        </div>
      </footer>

      {/* Optional Email/Password Sign In Modal */}
      {showSignIn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">Sign in to Shree Ganesh Distributors</h3>
              <button onClick={() => setShowSignIn(false)} className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">Work Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#4338CA] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm focus:border-[#4338CA] focus:outline-none"
                />
              </div>
              <p className="text-xs text-[#64748B]">
                Seeded demo password: <span className="font-mono text-[#0F172A]">demo1234</span> (Owner: <span className="font-mono">rajesh@shreeganesh.in</span>, Accountant: <span className="font-mono">meera@shreeganesh.in</span>)
              </p>
              {authErr && <p className="text-xs font-medium text-[#DC2626]">{authErr}</p>}
              <div className="flex items-center justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowSignIn(false)} className="rounded-lg border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="rounded-lg bg-[#4338CA] px-4 py-2 text-sm font-medium text-white hover:bg-[#3730A3] cursor-pointer">
                  Sign In
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
