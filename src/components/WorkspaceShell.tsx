import { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  CheckSquare,
  ClipboardList,
  CreditCard,
  FileText,
  FlaskConical,
  LayoutDashboard,
  Menu,
  Package,
  PhoneCall,
  Receipt,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import type { AuthUser, NavSection, NotificationItem, RoleName } from '../types';
import { formatDateShort } from '../lib/api';

interface WorkspaceShellProps {
  user: AuthUser;
  activeView: NavSection;
  onNavigate: (view: NavSection) => void;
  onSwitchRole: (role: RoleName) => Promise<void>;
  onResetDemo: () => Promise<void>;
  onExitToLanding: () => void;
  notifications: NotificationItem[];
  onMarkNotificationsRead: () => Promise<void>;
  children: React.ReactNode;
}

const NAV_GROUPS: Array<{
  group: string;
  items: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    group: 'Core',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'agent', label: 'AI Agent', icon: Bot },
    ],
  },
  {
    group: 'Business',
    items: [
      { id: 'orders', label: 'Orders', icon: ShoppingCart },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'products', label: 'Products', icon: Package },
      { id: 'inventory', label: 'Inventory', icon: Boxes },
      { id: 'vendors', label: 'Vendors', icon: Truck },
      { id: 'purchase_orders', label: 'Purchase Orders', icon: ClipboardList },
      { id: 'invoices', label: 'Invoices', icon: Receipt },
      { id: 'payments', label: 'Payments', icon: CreditCard },
      { id: 'collections', label: 'Collections', icon: PhoneCall },
      { id: 'documents', label: 'Documents', icon: FileText },
    ],
  },
  {
    group: 'Intelligence',
    items: [
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      { id: 'sie_intelligence', label: 'SIE Intelligence', icon: Sparkles },
      { id: 'sie_benchmark', label: 'SIE Benchmark', icon: FlaskConical },
      { id: 'guardrails', label: 'Guardrails & Rules', icon: ShieldAlert },
      { id: 'approvals', label: 'Approvals & Tasks', icon: CheckSquare },
      { id: 'activity', label: 'Agent Activity', icon: Activity },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const ROLES: RoleName[] = [
  'Owner',
  'Admin',
  'Sales Manager',
  'Sales Executive',
  'Accountant',
  'Inventory Manager',
  'Viewer',
];

export function WorkspaceShell({
  user,
  activeView,
  onNavigate,
  onSwitchRole,
  onResetDemo,
  onExitToLanding,
  notifications,
  onMarkNotificationsRead,
  children,
}: WorkspaceShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const currentLabel = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === activeView)?.label || 'Workspace';

  const handleReset = async () => {
    setResetting(true);
    try {
      await onResetDemo();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-[#E2E8F0] bg-white">
        <div className="flex h-16 items-center justify-between border-b border-[#E2E8F0] px-5">
          <button onClick={onExitToLanding} className="flex items-center gap-2.5 text-left cursor-pointer">
            <BrandLogo size={26} />
            <span className="font-display text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
              VyaparFlow AI
            </span>
          </button>
        </div>

        <div className="border-b border-[#E2E8F0] px-5 py-3">
          <p className="text-xs font-medium text-[#64748B]">Active Workspace</p>
          <p className="text-sm font-semibold text-[#0F172A] truncate">{user.workspaceName}</p>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((grp) => (
            <div key={grp.group}>
              <p className="px-3 mb-1.5 text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                {grp.group}
              </p>
              <div className="space-y-0.5">
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => onNavigate(item.id)}
                      className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#4338CA] text-white'
                          : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-[#E2E8F0] p-4">
          <p className="text-xs font-medium text-[#0F172A] truncate">{user.name}</p>
          <p className="text-xs text-[#64748B] truncate">{user.role} · Demo Mode</p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col bg-white border-r border-[#E2E8F0] h-full">
            <div className="flex h-16 items-center justify-between border-b border-[#E2E8F0] px-4">
              <div className="flex items-center gap-2">
                <BrandLogo size={24} />
                <span className="font-display font-bold text-[#0F172A]">VyaparFlow AI</span>
              </div>
              <button onClick={() => setMobileNavOpen(false)} className="p-1 text-[#64748B] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {NAV_GROUPS.map((grp) => (
                <div key={grp.group}>
                  <p className="px-3 mb-1.5 text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                    {grp.group}
                  </p>
                  {grp.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeView === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          onNavigate(item.id);
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer ${
                          active ? 'bg-[#4338CA] text-white' : 'text-[#64748B] hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[#E2E8F0] bg-white px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden rounded-lg p-2 text-[#64748B] hover:bg-slate-100 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#64748B] truncate">{user.workspaceName}</span>
              <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">/</span>
              <span className="font-display font-semibold text-[#0F172A] truncate">{currentLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Role Switcher */}
            <div className="hidden sm:flex items-center gap-1.5 text-xs">
              <span className="text-[#64748B]">Role:</span>
              <select
                value={user.role}
                onChange={(e) => onSwitchRole(e.target.value as RoleName)}
                aria-label="Switch demo RBAC role"
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#4338CA] focus:outline-none cursor-pointer"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            {/* Reset Demo Data */}
            {(user.role === 'Owner' || user.role === 'Admin') && (
              <button
                onClick={handleReset}
                disabled={resetting}
                title="Restore seeded Shree Ganesh Distributors data"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 text-[#64748B] ${resetting ? 'animate-spin' : ''}`} />
                <span className="hidden md:inline">{resetting ? 'Resetting...' : 'Reset Demo'}</span>
              </button>
            )}

            {/* Notifications */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                className="relative rounded-lg border border-[#E2E8F0] bg-white p-2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#DC2626] px-1 font-mono text-[10px] font-semibold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-[#E2E8F0] bg-white shadow-lg z-50">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-3">
                    <span className="font-display text-sm font-semibold text-[#0F172A]">Notifications</span>
                    <button
                      onClick={() => onMarkNotificationsRead()}
                      className="text-xs font-medium text-[#4338CA] hover:underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-[#E2E8F0]">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-xs text-[#64748B]">No notifications.</p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            if (n.action_view) onNavigate(n.action_view);
                            setNotifOpen(false);
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors cursor-pointer ${
                            !n.is_read ? 'bg-indigo-50/40' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[#0F172A]">{n.title}</span>
                            <span className="text-[#64748B] font-mono">{formatDateShort(n.created_at)}</span>
                          </div>
                          <p className="mt-1 text-xs text-[#64748B]">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => onNavigate('agent')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#4338CA] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3730A3] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Bot className="h-3.5 w-3.5" />
              <span>Ask AI</span>
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
