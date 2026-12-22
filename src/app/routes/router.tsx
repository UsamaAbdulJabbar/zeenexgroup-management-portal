import * as React from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/providers/AuthProvider';
import { AppLayout } from '@/app/layouts/AppLayout';
import { ConfigMissing, Forbidden, FullPageSpinner, NotFound, PendingActivation } from '@/components/common/Screens';
import { env } from '@/config/env';
import type { PermissionAction, PermissionModule } from '@/lib/permissions';
import { ForgotPasswordPage, LoginPage, ResetPasswordPage } from '@/modules/auth/pages';

const DashboardPage = React.lazy(() => import('@/modules/dashboard/DashboardPage'));
const EntityListPage = React.lazy(() => import('@/modules/business-entities/EntityListPage'));
const EntityFormPage = React.lazy(() => import('@/modules/business-entities/EntityFormPage'));
const EntityDetailPage = React.lazy(() => import('@/modules/business-entities/EntityDetailPage'));
const UsersPage = React.lazy(() => import('@/modules/users/UsersPage'));
const AccountPage = React.lazy(() => import('@/modules/users/AccountPage'));
const OrdersListPage = React.lazy(() => import('@/modules/sales/OrdersListPage'));
const OrderFormPage = React.lazy(() => import('@/modules/sales/OrderFormPage'));
const OrderDetailPage = React.lazy(() => import('@/modules/sales/OrderDetailPage'));
const AiTeamPage = React.lazy(() => import('@/modules/ai-team/AiTeamPage'));
const EmailMarketingPage = React.lazy(() => import('@/modules/marketing/EmailMarketingPage'));
const TasksPage = React.lazy(() => import('@/modules/tasks/TasksPage'));
const DreamCarPage = React.lazy(() => import('@/modules/dream/DreamCarPage'));
const RaceCoursePage = React.lazy(() => import('@/modules/race/RaceCoursePage'));
const SalesPerformancePage = React.lazy(() => import('@/modules/sales-performance/SalesPerformancePage'));
const ReportsPage = React.lazy(() => import('@/modules/reports/ReportsPage'));
const ExpensesPage = React.lazy(() => import('@/modules/expenses/ExpensesPage'));
const ShareholdersPage = React.lazy(() => import('@/modules/shareholders/ShareholdersPage'));
const ShareholderDetailPage = React.lazy(() => import('@/modules/shareholders/ShareholderDetailPage'));
const ClosingPage = React.lazy(() => import('@/modules/closing/ClosingPage'));
const EmployeesPage = React.lazy(() => import('@/modules/employees/EmployeesPage'));
const EmployeeFormPage = React.lazy(() => import('@/modules/employees/EmployeeFormPage'));
const EmployeeDetailPage = React.lazy(() => import('@/modules/employees/EmployeeDetailPage'));
const DepartmentsPage = React.lazy(() => import('@/modules/departments/DepartmentsPage'));
const CurrencyPage = React.lazy(() => import('@/modules/currency/CurrencyPage'));
const NotificationsPage = React.lazy(() => import('@/modules/notifications/NotificationsPage'));
const AuditLogsPage = React.lazy(() => import('@/modules/audit-logs/AuditLogsPage'));
const SettingsPage = React.lazy(() => import('@/modules/settings/SettingsPage'));

/** Redirects anonymous visitors to /login; shows activation / config screens when needed. */
function ProtectedRoute() {
  const { loading, session, profile, recovery } = useAuth();
  const location = useLocation();
  if (!env.isConfigured) return <ConfigMissing />;
  if (loading) return <FullPageSpinner />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (recovery) return <Navigate to="/reset-password" replace />;
  if (!profile?.is_active) return <PendingActivation />;
  return <Outlet />;
}

/** UX guard only - Postgres RLS is the real enforcement. */
function RequirePermission({ module, action = 'view', children }: { module: PermissionModule; action?: PermissionAction; children: React.ReactNode }) {
  const { can } = useAuth();
  return can(module, action) ? <>{children}</> : <Forbidden />;
}

const Lazy = ({ children }: { children: React.ReactNode }) => <React.Suspense fallback={<FullPageSpinner />}>{children}</React.Suspense>;
const guard = (module: PermissionModule, el: React.ReactNode, action: PermissionAction = 'view') =>
  <RequirePermission module={module} action={action}><Lazy>{el}</Lazy></RequirePermission>;

const Missing = ({ children }: { children: React.ReactNode }) => (env.isConfigured ? <>{children}</> : <ConfigMissing />);

export const router = createBrowserRouter([
  { path: '/login', element: <Missing><LoginPage /></Missing> },
  { path: '/forgot-password', element: <Missing><ForgotPasswordPage /></Missing> },
  { path: '/reset-password', element: <Missing><ResetPasswordPage /></Missing> },
  {
    element: <ProtectedRoute />,
    children: [{
      element: <AppLayout />,
      children: [
        { index: true, element: guard('dashboard', <DashboardPage />) },
        { path: 'entities', element: guard('business_entities', <EntityListPage />) },
        { path: 'entities/new', element: guard('business_entities', <EntityFormPage />, 'create') },
        { path: 'entities/:id', element: guard('business_entities', <EntityDetailPage />) },
        { path: 'entities/:id/edit', element: guard('business_entities', <EntityFormPage />, 'edit') },
        { path: 'users', element: guard('users', <UsersPage />) },
        { path: 'account', element: <Lazy><AccountPage /></Lazy> },
        { path: 'sales', element: guard('sales', <OrdersListPage />) },
        { path: 'sales/new', element: guard('sales', <OrderFormPage />, 'create') },
        { path: 'sales/:id', element: guard('sales', <OrderDetailPage />) },
        { path: 'sales/:id/edit', element: guard('sales', <OrderFormPage />, 'edit') },
        { path: 'ai-team', element: guard('settings', <AiTeamPage />) },
        { path: 'email-marketing', element: guard('settings', <EmailMarketingPage />) },
        { path: 'tasks', element: <Lazy><TasksPage /></Lazy> },
        { path: 'dream-car', element: guard('dashboard', <DreamCarPage />) },
        { path: 'race-course', element: guard('sales_performance', <RaceCoursePage />) },
        { path: 'sales-performance', element: guard('sales_performance', <SalesPerformancePage />) },
        { path: 'reports', element: guard('reports', <ReportsPage />) },
        { path: 'expenses', element: guard('expenses', <ExpensesPage />) },
        { path: 'shareholders', element: guard('shareholders', <ShareholdersPage />) },
        { path: 'shareholders/closing', element: guard('financial_closing', <ClosingPage />) },
        { path: 'shareholders/:id', element: guard('shareholders', <ShareholderDetailPage />) },
        { path: 'employees', element: guard('employees', <EmployeesPage />) },
        { path: 'employees/new', element: guard('employees', <EmployeeFormPage />, 'create') },
        { path: 'employees/:id', element: guard('employees', <EmployeeDetailPage />) },
        { path: 'employees/:id/edit', element: guard('employees', <EmployeeFormPage />, 'edit') },
        { path: 'departments', element: guard('departments', <DepartmentsPage />) },
        { path: 'currency', element: guard('currency', <CurrencyPage />) },
        { path: 'notifications', element: guard('notifications', <NotificationsPage />) },
        { path: 'audit-logs', element: guard('audit_logs', <AuditLogsPage />) },
        { path: 'settings', element: guard('settings', <SettingsPage />) },
        { path: '*', element: <NotFound /> },
      ],
    }],
  },
]);
