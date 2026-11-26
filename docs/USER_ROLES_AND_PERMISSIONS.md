# Roles & permissions

Permission = `module × action` (view, create, edit, delete, export, approve), stored in `permissions` / `role_permissions` and enforced by RLS via `has_permission()`.

| Role | Access |
|---|---|
| Super Admin | Everything; cannot be demoted/deactivated if last active one |
| Admin | All business modules; no employee CNIC; audit log view/export |
| Finance Manager | Dashboard, sales, performance, reports, expenses, shareholders, currency, closing (view/create/edit/export/approve); view entities. **No CNIC, no users** |
| Sales Manager | Sales + performance (no delete/approve); view dashboard/entities/currency |
| HR Manager | Employees + departments only. CNIC needs the explicit `employee_sensitive` permission |
| Employee | Dashboard + notifications |
| Viewer | Read-only on dashboard, sales, entities, performance, reports, expenses |

Business restriction: Super Admin/Admin see all entities. Any other user with "Restricted" set only sees entities granted in *User Management*.
Inactive users get no data (all policies require an active profile). Custom roles/permission editing UI arrives in Phase 11; the tables already support custom roles.
