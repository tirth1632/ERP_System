import {companyKey} from "./company-context";
import { createHash } from "node:crypto";
import { stockPermissions } from "@/modules/production/permissions";
import { accountAccess } from "@/modules/account/access";
import { prisma } from "@/lib/prisma";
import { hasModuleAccess, hasPermission, type SessionUser } from "@/lib/rbac";

// PostgreSQL maintains these counters for every writer, including imports and jobs.
// Share one inexpensive snapshot across all open dashboards in this process.
type Counter = { name: string; writes: bigint };
const snapshots=new Map<string,{until:number;rows:Promise<Counter[]>}>();

function counters() {
  const company=companyKey();
  let snapshot=snapshots.get(company);
  if (!snapshot || Date.now() >= snapshot.until) {
    snapshot = {
      until: Date.now() + 1500,
      rows: prisma.$queryRaw<Counter[]>`
        SELECT relname AS name, n_tup_ins + n_tup_upd + n_tup_del AS writes
        FROM pg_stat_user_tables
        WHERE schemaname = current_schema() AND current_setting('track_counts') = 'on'
        ORDER BY relname`,
    };
  }
  snapshots.set(company,snapshot);
  return snapshot.rows;
}

export async function dashboardVersion(user: SessionUser) {
  const rows = await counters();
  if (!rows.length) return null;
  const tables = new Set(["User", "PortalRole", "ModulePermission", "CompanyProfile", "Department", "Employee", "OrgBranch"]);
  const watch = (...names: string[]) => names.forEach(name => tables.add(name));
  if (stockPermissions(user).view) watch("StockMovement", "ProductVariant", "Product");
  if (accountAccess(user).view) watch("AccountEntry");
  if (hasModuleAccess(user, "crm", "OWN")) {
    watch("Lead", "Customer", "FollowUp");
    if (hasPermission(user, "quotations:read")) watch("Quotation");
  }
  if (hasModuleAccess(user, "quotations_orders", "OWN")) watch("SalesOrder");
  if (hasPermission(user, "hrm:read") || hasModuleAccess(user, "hrm_team_approvals", "OWN") ||
      hasModuleAccess(user, "hrm_self", "OWN") || user.roleCode === "ADMIN") {
    watch("AttendanceRecord", "AttendanceRegularization", "LeaveBalance", "LeaveRequest",
      "ExpenseClaim", "PayrollRun", "PayrollItem", "TravelAdvance");
  }
  if (user.roleCode === "ADMIN") {
    if (!user.isViewAsPreview && hasPermission(user, "audit:read")) watch("AuditLog");
    if (hasModuleAccess(user, "hrm_admin_payroll", "VIEW") && user.matrix.hrm_admin_payroll.scope === "ALL")
      watch("EmployeeLocationTrack");
  }
  // Send no table names, counts, or records to the browser.
  const hash = createHash("sha256").update(JSON.stringify([user.company,user.id, user.roleCode, user.isViewAsPreview, user.matrix]));
  for (const row of rows) if (tables.has(row.name)) hash.update(row.name + ":" + row.writes + ";");
  return hash.digest("hex");
}
