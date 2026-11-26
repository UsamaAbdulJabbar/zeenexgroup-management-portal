/** Must match the modules/actions seeded in supabase/migrations/*_reference_data.sql. */
export const PERMISSION_MODULES = [
  'dashboard', 'sales', 'business_entities', 'sales_performance', 'reports', 'expenses', 'shareholders',
  'employees', 'employee_sensitive', 'departments', 'users', 'currency', 'notifications', 'audit_logs',
  'settings', 'financial_closing',
] as const;
export const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'delete', 'export', 'approve'] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];
export type PermissionKey = `${PermissionModule}:${PermissionAction}`;

/**
 * UX helper ONLY. These checks hide buttons/links; the real enforcement is Row Level Security in Postgres
 * (see supabase/migrations/*_rls.sql), so editing this in the browser grants nothing.
 */
export const hasPermission = (granted: ReadonlySet<string>, module: PermissionModule, action: PermissionAction) =>
  granted.has(`${module}:${action}`);
