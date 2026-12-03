export type RoleName =
  | 'Owner'
  | 'Admin'
  | 'Sales Manager'
  | 'Sales Executive'
  | 'Accountant'
  | 'Inventory Manager'
  | 'Viewer';

export type NavSection =
  | 'dashboard'
  | 'agent'
  | 'orders'
  | 'customers'
  | 'products'
  | 'inventory'
  | 'vendors'
  | 'purchase_orders'
  | 'invoices'
  | 'payments'
  | 'collections'
  | 'documents'
  | 'analytics'
  | 'sie_intelligence'
  | 'sie_benchmark'
  | 'guardrails'
  | 'approvals'
  | 'activity'
  | 'settings';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  role: RoleName;
  permissions: string[];
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  priority: string;
  category: string;
  related_entity_type: string | null;
  related_entity_id: string | null;
  action_view: NavSection | null;
  is_read: number;
  created_at: string;
}
