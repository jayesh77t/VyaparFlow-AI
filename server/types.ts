export type RoleName =
  | 'Owner'
  | 'Admin'
  | 'Sales Manager'
  | 'Sales Executive'
  | 'Accountant'
  | 'Inventory Manager'
  | 'Viewer';

export type AutonomyLevel = 'L0' | 'L1' | 'L2' | 'L3';

export type WorkflowStatus =
  | 'queued'
  | 'running'
  | 'waiting_for_clarification'
  | 'waiting_for_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected';

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'executed'
  | 'cancelled';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  role: RoleName;
  permissions: string[];
}

export const ROLE_PERMISSIONS: Record<RoleName, string[]> = {
  Owner: ['*'],
  Admin: [
    'workspace:read',
    'workspace:manage',
    'orders:read',
    'orders:write',
    'orders:approve',
    'customers:read',
    'customers:write',
    'products:read',
    'products:write',
    'inventory:read',
    'inventory:write',
    'inventory:approve',
    'vendors:read',
    'vendors:write',
    'purchase_orders:read',
    'purchase_orders:write',
    'purchase_orders:approve',
    'invoices:read',
    'invoices:write',
    'payments:read',
    'payments:write',
    'collections:read',
    'collections:write',
    'documents:read',
    'documents:write',
    'rules:read',
    'rules:write',
    'guardrails:read',
    'guardrails:write',
    'approvals:read',
    'approvals:decide',
    'tasks:read',
    'tasks:write',
    'agent:run',
    'sie:read',
    'sie:manage',
    'benchmarks:run',
    'audit:read',
    'analytics:read',
    'settings:read',
    'settings:write',
  ],
  'Sales Manager': [
    'workspace:read',
    'orders:read',
    'orders:write',
    'orders:approve',
    'customers:read',
    'customers:write',
    'products:read',
    'inventory:read',
    'vendors:read',
    'invoices:read',
    'invoices:write',
    'payments:read',
    'collections:read',
    'collections:write',
    'documents:read',
    'documents:write',
    'rules:read',
    'guardrails:read',
    'approvals:read',
    'approvals:decide',
    'tasks:read',
    'tasks:write',
    'agent:run',
    'sie:read',
    'benchmarks:run',
    'audit:read',
    'analytics:read',
    'settings:read',
  ],
  'Sales Executive': [
    'workspace:read',
    'orders:read',
    'orders:write',
    'customers:read',
    'customers:write',
    'products:read',
    'inventory:read',
    'invoices:read',
    'collections:read',
    'documents:read',
    'documents:write',
    'approvals:read',
    'tasks:read',
    'tasks:write',
    'agent:run',
    'sie:read',
    'analytics:read',
  ],
  Accountant: [
    'workspace:read',
    'orders:read',
    'customers:read',
    'products:read',
    'vendors:read',
    'purchase_orders:read',
    'invoices:read',
    'invoices:write',
    'payments:read',
    'payments:write',
    'collections:read',
    'collections:write',
    'documents:read',
    'documents:write',
    'rules:read',
    'approvals:read',
    'approvals:decide',
    'tasks:read',
    'tasks:write',
    'agent:run',
    'sie:read',
    'audit:read',
    'analytics:read',
  ],
  'Inventory Manager': [
    'workspace:read',
    'orders:read',
    'products:read',
    'products:write',
    'inventory:read',
    'inventory:write',
    'inventory:approve',
    'vendors:read',
    'vendors:write',
    'purchase_orders:read',
    'purchase_orders:write',
    'purchase_orders:approve',
    'documents:read',
    'documents:write',
    'approvals:read',
    'approvals:decide',
    'tasks:read',
    'tasks:write',
    'agent:run',
    'sie:read',
    'analytics:read',
  ],
  Viewer: [
    'workspace:read',
    'orders:read',
    'customers:read',
    'products:read',
    'inventory:read',
    'vendors:read',
    'purchase_orders:read',
    'invoices:read',
    'payments:read',
    'collections:read',
    'documents:read',
    'rules:read',
    'guardrails:read',
    'approvals:read',
    'tasks:read',
    'sie:read',
    'audit:read',
    'analytics:read',
    'settings:read',
  ],
};

export function hasPermission(user: AuthUser, permission: string): boolean {
  if (user.permissions.includes('*')) return true;
  if (user.permissions.includes(permission)) return true;
  const [resource] = permission.split(':');
  return user.permissions.includes(`${resource}:*`);
}
