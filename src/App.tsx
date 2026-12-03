import { useCallback, useEffect, useState } from 'react';
import { LandingPage } from './components/LandingPage';
import { WorkspaceShell } from './components/WorkspaceShell';
import { DashboardView } from './components/DashboardView';
import { AgentWorkspaceView } from './components/AgentWorkspaceView';
import { CustomersView, InventoryView, OrdersView, ProductsView } from './components/BusinessOpsViews';
import {
  CollectionsView,
  DocumentsView,
  InvoicesView,
  PaymentsView,
  PurchaseOrdersView,
  VendorsView,
} from './components/SupplyFinanceViews';
import {
  AgentActivityView,
  AnalyticsView,
  ApprovalsTasksView,
  GuardrailsRulesView,
  SettingsView,
  SIEBenchmarkView,
  SIEIntelligenceView,
} from './components/IntelligenceViews';
import { apiFetch, setAuthToken } from './lib/api';
import type { AuthUser, NavSection, NotificationItem, RoleName } from './types';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeView, setActiveView] = useState<NavSection>('dashboard');
  const [pendingPrompt, setPendingPrompt] = useState<string | undefined>(undefined);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [entering, setEntering] = useState(false);
  const [globalErr, setGlobalErr] = useState('');

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('/notifications');
      setNotifications(res.notifications || []);
    } catch {
      // Ignore background notification errors
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshNotifications();
    const timer = setInterval(refreshNotifications, 15000);
    return () => clearInterval(timer);
  }, [user, refreshNotifications]);

  const handleEnterDemo = async (targetView: NavSection = 'dashboard', initialPrompt?: string) => {
    setEntering(true);
    setGlobalErr('');
    try {
      const session = await apiFetch<{ token: string; user: AuthUser }>('/auth/demo-session', {
        method: 'POST',
        body: JSON.stringify({ role: 'Owner' }),
      });
      setAuthToken(session.token);
      setUser(session.user);
      setActiveView(targetView);
      if (initialPrompt) setPendingPrompt(initialPrompt);
    } catch (err) {
      setGlobalErr(err instanceof Error ? err.message : 'Unable to start demo session');
    } finally {
      setEntering(false);
    }
  };

  const handleLogin = async (email: string, password: string) => {
    setEntering(true);
    setGlobalErr('');
    try {
      const session = await apiFetch<{ token: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(session.token);
      setUser(session.user);
      setActiveView('dashboard');
    } finally {
      setEntering(false);
    }
  };

  const handleSwitchRole = async (role: RoleName) => {
    const session = await apiFetch<{ token: string; user: AuthUser }>('/auth/demo-session', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    setAuthToken(session.token);
    setUser(session.user);
    await refreshNotifications();
  };

  const handleResetDemo = async () => {
    const session = await apiFetch<{ token: string; user: AuthUser }>('/workspace/reset-demo', {
      method: 'POST',
    });
    setAuthToken(session.token);
    setUser(session.user);
    await refreshNotifications();
  };

  const handleMarkNotificationsRead = async () => {
    await apiFetch('/notifications/read-all', { method: 'POST' });
    await refreshNotifications();
  };

  const handleLaunchAgentPrompt = (prompt: string) => {
    setPendingPrompt(prompt);
    setActiveView('agent');
  };

  if (!user) {
    return (
      <>
        {globalErr && (
          <div className="bg-red-50 border-b border-red-200 px-6 py-2 text-xs text-[#DC2626] text-center">
            {globalErr}
          </div>
        )}
        <LandingPage onEnterDemo={handleEnterDemo} onLogin={handleLogin} loading={entering} />
      </>
    );
  }

  return (
    <WorkspaceShell
      user={user}
      activeView={activeView}
      onNavigate={(view) => {
        setActiveView(view);
        refreshNotifications();
      }}
      onSwitchRole={handleSwitchRole}
      onResetDemo={handleResetDemo}
      onExitToLanding={() => {
        setAuthToken('');
        setUser(null);
        setNotifications([]);
      }}
      notifications={notifications}
      onMarkNotificationsRead={handleMarkNotificationsRead}
    >
      {activeView === 'dashboard' && (
        <DashboardView
          user={user}
          onNavigate={setActiveView}
          onLaunchAgentPrompt={handleLaunchAgentPrompt}
        />
      )}
      {activeView === 'agent' && (
        <AgentWorkspaceView
          user={user}
          initialPrompt={pendingPrompt}
          onConsumeInitialPrompt={() => setPendingPrompt(undefined)}
          onNavigate={setActiveView}
        />
      )}
      {activeView === 'orders' && <OrdersView user={user} onNavigate={setActiveView} />}
      {activeView === 'customers' && <CustomersView />}
      {activeView === 'products' && <ProductsView />}
      {activeView === 'inventory' && <InventoryView />}
      {activeView === 'vendors' && <VendorsView />}
      {activeView === 'purchase_orders' && <PurchaseOrdersView />}
      {activeView === 'invoices' && <InvoicesView />}
      {activeView === 'payments' && <PaymentsView />}
      {activeView === 'collections' && <CollectionsView onLaunchAgentPrompt={handleLaunchAgentPrompt} />}
      {activeView === 'documents' && <DocumentsView onLaunchAgentPrompt={handleLaunchAgentPrompt} />}
      {activeView === 'analytics' && <AnalyticsView />}
      {activeView === 'sie_intelligence' && <SIEIntelligenceView user={user} />}
      {activeView === 'sie_benchmark' && <SIEBenchmarkView user={user} />}
      {activeView === 'guardrails' && <GuardrailsRulesView user={user} />}
      {activeView === 'approvals' && <ApprovalsTasksView user={user} />}
      {activeView === 'activity' && <AgentActivityView />}
      {activeView === 'settings' && (
        <SettingsView user={user} onResetDemo={handleResetDemo} onNavigate={setActiveView} />
      )}
    </WorkspaceShell>
  );
}
