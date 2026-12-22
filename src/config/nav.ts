import {
  LayoutDashboard, ShoppingCart, Building2, LineChart, FileBarChart, Receipt, Landmark, Users, Network,
  ShieldCheck, Trophy, Bot, ListChecks, Car, Mail, Coins, Bell, ScrollText, Settings, type LucideIcon,
} from 'lucide-react';
import type { PermissionModule } from '@/lib/permissions';

export interface NavItem {
  label: string; path: string; icon: LucideIcon; module: PermissionModule | null;
  /** Development phase that delivers the full module (1 = available now). */
  phase: number; description: string;
}

/** Sidebar order is the spec's navigation structure (part 4.2). */
export const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard, module: 'dashboard', phase: 10, description: 'Group performance across all businesses' },
  { label: 'Dream Car', path: '/dream-car', icon: Car, module: 'dashboard', phase: 12, description: 'Our Lexus goal: profit opens the curtain' },
  { label: 'Daily Tasks', path: '/tasks', icon: ListChecks, module: null, phase: 12, description: 'Your checklist: listings, product fixes, social media' },
  { label: 'Sales & Orders', path: '/sales', icon: ShoppingCart, module: 'sales', phase: 4, description: 'Order records, supplier costs, profit and loss per order' },
  { label: 'Business Entities', path: '/entities', icon: Building2, module: 'business_entities', phase: 2, description: 'Manage businesses and their financial settings' },
  { label: 'Sales Performance', path: '/sales-performance', icon: LineChart, module: 'sales_performance', phase: 9, description: 'Period and business analysis of sales and profit' },
  { label: 'Race Course', path: '/race-course', icon: Trophy, module: 'sales_performance', phase: 9, description: 'Zeenex Mart vs Zeepets: who is winning on profit and sales' },
  { label: 'Email Marketing', path: '/email-marketing', icon: Mail, module: 'settings', phase: 12, description: 'Send designed emails to customers from the business mailbox' },
  { label: 'AI Team', path: '/ai-team', icon: Bot, module: 'settings', phase: 12, description: 'AI employees: reports, approvals and content ideas' },
  { label: 'Reports & Analytics', path: '/reports', icon: FileBarChart, module: 'reports', phase: 9, description: 'Excel and PDF reports' },
  { label: 'Business Expenses', path: '/expenses', icon: Receipt, module: 'expenses', phase: 6, description: 'One-time and recurring operating expenses' },
  { label: 'Financial Closing', path: '/shareholders/closing', icon: Landmark, module: 'financial_closing', phase: 7, description: 'Calculate, approve and close each month' },
  { label: 'Shareholders', path: '/shareholders', icon: Landmark, module: 'shareholders', phase: 7, description: 'Allocation rules, monthly distributions and payments' },
  { label: 'Employees', path: '/employees', icon: Users, module: 'employees', phase: 8, description: 'Employee records and employment history' },
  { label: 'Departments', path: '/departments', icon: Network, module: 'departments', phase: 8, description: 'Department management' },
  { label: 'User Management', path: '/users', icon: ShieldCheck, module: 'users', phase: 1, description: 'Users, roles and permissions' },
  { label: 'Currency Management', path: '/currency', icon: Coins, module: 'currency', phase: 3, description: 'Exchange rates and conversion history' },
  { label: 'Notifications', path: '/notifications', icon: Bell, module: 'notifications', phase: 10, description: 'Alerts and reminders' },
  { label: 'Audit Logs', path: '/audit-logs', icon: ScrollText, module: 'audit_logs', phase: 11, description: 'Immutable record of important activity' },
  { label: 'Settings', path: '/settings', icon: Settings, module: 'settings', phase: 11, description: 'Company, financial and integration settings' },
];
