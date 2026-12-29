import { DataScope, HrmRole, PermissionLevel, Role } from "@prisma/client";

export const SYSTEM_ROLE_CODES = [
  "ADMIN",
  "SALES_HEAD",
  "PRODUCTION_HEAD",
  "STORE_HEAD",
  "EMPLOYEE",
] as const;

export type SystemRoleCode = (typeof SYSTEM_ROLE_CODES)[number];

export type ModuleKey =
  | "cms"
  | "crm"
  | "quotations_orders"
  | "catalogue_prices"
  | "stock_inventory"
  | "purchase"
  | "production"
  | "onsite_jobs"
  | "accounting_billing"
  | "hrm_self"
  | "hrm_team_approvals"
  | "hrm_performance"
  | "hrm_admin_payroll"
  | "hrm_team_reports"
  | "settings_admin";

export interface ModuleDefinition {
  key: ModuleKey;
  label: string;
  category: "WEBSITE" | "SALES" | "OPERATIONS" | "FINANCE" | "HRM" | "ADMIN";
  description: string;
  sortOrder: number;
}

export const MODULE_DEFINITIONS: ModuleDefinition[] = [
  {
    key: "cms",
    label: "Website content (CMS)",
    category: "WEBSITE",
    description: "Public website pages, banners, and published content",
    sortOrder: 1,
  },
  {
    key: "crm",
    label: "CRM: leads, customers, activities",
    category: "SALES",
    description: "Lead pipeline, customer master, follow-ups, and CRM activities",
    sortOrder: 2,
  },
  {
    key: "quotations_orders",
    label: "Quotations and sales orders",
    category: "SALES",
    description: "GST quotations, discount guardrails, and sales orders",
    sortOrder: 3,
  },
  {
    key: "catalogue_prices",
    label: "Product catalogue and prices",
    category: "SALES",
    description: "Product variants, base prices, and price revision proposals",
    sortOrder: 4,
  },
  {
    key: "stock_inventory",
    label: "Stock and inventory",
    category: "OPERATIONS",
    description: "Warehouse inventory levels, material requests, and stock movements",
    sortOrder: 5,
  },
  {
    key: "purchase",
    label: "Purchase (PO, GRN, suppliers)",
    category: "OPERATIONS",
    description: "Purchase orders, goods receipt notes, and supplier records",
    sortOrder: 6,
  },
  {
    key: "production",
    label: "Production (BOM, orders, job cards, QC)",
    category: "OPERATIONS",
    description: "Bill of materials, production orders, job cards, and quality checks",
    sortOrder: 7,
  },
  {
    key: "onsite_jobs",
    label: "Onsite job work",
    category: "OPERATIONS",
    description: "Site application requests, technician assignments, and field job logs",
    sortOrder: 8,
  },
  {
    key: "accounting_billing",
    label: "Accounting and billing (invoices, ledgers, GST)",
    category: "FINANCE",
    description: "Tax invoices, customer outstandings, ledgers, and GST returns",
    sortOrder: 9,
  },
  {
    key: "hrm_self",
    label: "HRM: own profile, attendance, leave, payslips, expenses",
    category: "HRM",
    description: "Self-service attendance check-in, leave, payslips, and expenses",
    sortOrder: 10,
  },
  {
    key: "hrm_team_approvals",
    label: "HRM: team attendance, leave, overtime, regularization, expense (stage 1) approvals",
    category: "HRM",
    description: "Stage 1 approvals for department and reporting-chain employees",
    sortOrder: 11,
  },
  {
    key: "hrm_performance",
    label: "HRM: team performance reviews and goals",
    category: "HRM",
    description: "Appraisal reviews, KPI tracking, and individual/team goals",
    sortOrder: 12,
  },
  {
    key: "hrm_admin_payroll",
    label: "HRM: employee master (all), payroll, salary, compliance, exit, all reports",
    category: "HRM",
    description: "Company-wide employee master, salary structures, payroll, and compliance",
    sortOrder: 13,
  },
  {
    key: "hrm_team_reports",
    label: "HRM: team headcount and attendance reports (no salary data)",
    category: "HRM",
    description: "Department headcount, leave, and attendance summaries without salary data",
    sortOrder: 14,
  },
  {
    key: "settings_admin",
    label: "Settings, users and roles, audit log",
    category: "ADMIN",
    description: "Company profile, user management, permission matrix, and audit logs",
    sortOrder: 15,
  },
];

export interface RoleDefinitionSeed {
  code: SystemRoleCode;
  name: string;
  description: string;
  defaultHrmRole: HrmRole;
  defaultScope: DataScope;
  sortOrder: number;
}

export const DEFAULT_ROLE_DEFINITIONS: RoleDefinitionSeed[] = [
  {
    code: "ADMIN",
    name: "Admin",
    description:
      "Full company-wide access across CRM, Operations, HRM, Payroll, Accounting, Settings, Users & Audit Log.",
    defaultHrmRole: HrmRole.HR_ADMIN,
    defaultScope: DataScope.ALL,
    sortOrder: 1,
  },
  {
    code: "SALES_HEAD",
    name: "Sales Head",
    description:
      "Full CRM, Quotations (with discount limit), Customer billing view, Sales team HRM approvals, and operational visibility.",
    defaultHrmRole: HrmRole.MANAGER,
    defaultScope: DataScope.TEAM,
    sortOrder: 2,
  },
  {
    code: "PRODUCTION_HEAD",
    name: "Production Head",
    description:
      "Full Production & Onsite Job Work control, Material Requests, Sales Order production view, and Plant team HRM approvals.",
    defaultHrmRole: HrmRole.MANAGER,
    defaultScope: DataScope.TEAM,
    sortOrder: 3,
  },
  {
    code: "STORE_HEAD",
    name: "Store Head",
    description:
      "Full Stock, Inventory & Purchase control, Production material issue, Dispatch visibility, and Store team HRM approvals.",
    defaultHrmRole: HrmRole.MANAGER,
    defaultScope: DataScope.TEAM,
    sortOrder: 4,
  },
  {
    code: "EMPLOYEE",
    name: "Employee",
    description:
      "Self-service HRM (attendance, leave, payslips, expenses, own goals) plus assigned CRM leads, stock tasks, job cards, or onsite jobs.",
    defaultHrmRole: HrmRole.EMPLOYEE,
    defaultScope: DataScope.OWN,
    sortOrder: 5,
  },
];

export const SYSTEM_ROLE_LABELS: Record<string, string> = {
  ADMIN: "Admin",
  SALES_HEAD: "Sales Head",
  PRODUCTION_HEAD: "Production Head",
  STORE_HEAD: "Store Head",
  EMPLOYEE: "Employee",
  SUPER_ADMIN: "Admin",
  SALES_MANAGER: "Sales Head",
  SALES_EXECUTIVE: "Employee",
  VIEWER: "Employee",
};

export interface MatrixEntry {
  moduleKey: ModuleKey;
  moduleLabel: string;
  accessLevel: PermissionLevel;
  scope: DataScope;
  notes?: string | null;
  constraintsJson?: Record<string, unknown> | null;
}

type CellTuple = [PermissionLevel, DataScope, string?, Record<string, unknown>?];

const MATRIX_SPEC: Record<ModuleKey, Record<SystemRoleCode, CellTuple>> = {
  cms: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["NONE", "OWN"],
    PRODUCTION_HEAD: ["NONE", "OWN"],
    STORE_HEAD: ["NONE", "OWN"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  crm: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["FULL", "ALL", "Company-wide CRM access (configurable to TEAM)", { configurableScope: true }],
    PRODUCTION_HEAD: ["NONE", "OWN"],
    STORE_HEAD: ["NONE", "OWN"],
    EMPLOYEE: ["ASSIGNED", "ASSIGNED", "Assigned leads, customers & activities only"],
  },
  quotations_orders: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["FULL", "ALL", "Discount limit applies", { discountLimitApplies: true }],
    PRODUCTION_HEAD: ["VIEW", "OWN", "View own orders' production details only"],
    STORE_HEAD: ["VIEW", "ALL"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  catalogue_prices: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["VIEW", "ALL", "Can propose price changes", { canProposePriceChanges: true }],
    PRODUCTION_HEAD: ["VIEW", "ALL"],
    STORE_HEAD: ["VIEW", "ALL"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  stock_inventory: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["VIEW", "ALL", "View availability only"],
    PRODUCTION_HEAD: ["VIEW", "ALL", "View stock & raise material requests", { canRaiseMaterialRequests: true }],
    STORE_HEAD: ["FULL", "ALL"],
    EMPLOYEE: ["ASSIGNED", "ASSIGNED", "Assigned stock tasks only"],
  },
  purchase: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["NONE", "OWN"],
    PRODUCTION_HEAD: ["NONE", "OWN"],
    STORE_HEAD: ["FULL", "ALL"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  production: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["VIEW", "ALL", "View production status"],
    PRODUCTION_HEAD: ["FULL", "ALL"],
    STORE_HEAD: ["VIEW", "ALL", "View material needs & issue materials", { canIssueMaterials: true }],
    EMPLOYEE: ["ASSIGNED", "ASSIGNED", "Assigned job cards only"],
  },
  onsite_jobs: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["EDIT", "ALL", "Create job requests & view status"],
    PRODUCTION_HEAD: ["FULL", "ALL", "Full control including assigning technicians"],
    STORE_HEAD: ["VIEW", "ALL", "View materials used"],
    EMPLOYEE: ["ASSIGNED", "ASSIGNED", "Assigned onsite jobs only"],
  },
  accounting_billing: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["VIEW", "OWN", "View invoices and outstanding of own customers"],
    PRODUCTION_HEAD: ["NONE", "OWN"],
    STORE_HEAD: ["NONE", "OWN"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  hrm_self: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["OWN", "OWN"],
    PRODUCTION_HEAD: ["OWN", "OWN"],
    STORE_HEAD: ["OWN", "OWN"],
    EMPLOYEE: ["OWN", "OWN"],
  },
  hrm_team_approvals: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["EDIT", "TEAM", "Department & reporting chain Stage-1 approvals"],
    PRODUCTION_HEAD: ["EDIT", "TEAM", "Department & reporting chain Stage-1 approvals"],
    STORE_HEAD: ["EDIT", "TEAM", "Department & reporting chain Stage-1 approvals"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  hrm_performance: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["EDIT", "TEAM", "Team performance reviews and goals"],
    PRODUCTION_HEAD: ["EDIT", "TEAM", "Team performance reviews and goals"],
    STORE_HEAD: ["EDIT", "TEAM", "Team performance reviews and goals"],
    EMPLOYEE: ["OWN", "OWN", "Own reviews and goals only"],
  },
  hrm_admin_payroll: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["NONE", "OWN"],
    PRODUCTION_HEAD: ["NONE", "OWN"],
    STORE_HEAD: ["NONE", "OWN"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  hrm_team_reports: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["VIEW", "TEAM", "Team headcount & attendance reports (no salary data)"],
    PRODUCTION_HEAD: ["VIEW", "TEAM", "Team headcount & attendance reports (no salary data)"],
    STORE_HEAD: ["VIEW", "TEAM", "Team headcount & attendance reports (no salary data)"],
    EMPLOYEE: ["NONE", "OWN"],
  },
  settings_admin: {
    ADMIN: ["FULL", "ALL"],
    SALES_HEAD: ["NONE", "OWN"],
    PRODUCTION_HEAD: ["NONE", "OWN"],
    STORE_HEAD: ["NONE", "OWN"],
    EMPLOYEE: ["NONE", "OWN"],
  },
};

export function getDefaultMatrixForRole(roleCode: string): Record<ModuleKey, MatrixEntry> {
  const normalized = normalizeRoleCode(undefined, roleCode);
  const effectiveCode: SystemRoleCode = SYSTEM_ROLE_CODES.includes(normalized as SystemRoleCode)
    ? (normalized as SystemRoleCode)
    : "EMPLOYEE";

  const out = {} as Record<ModuleKey, MatrixEntry>;
  for (const mod of MODULE_DEFINITIONS) {
    const [accessLevel, scope, notes, constraintsJson] = MATRIX_SPEC[mod.key][effectiveCode];
    out[mod.key] = {
      moduleKey: mod.key,
      moduleLabel: mod.label,
      accessLevel,
      scope,
      notes: notes ?? null,
      constraintsJson: constraintsJson ?? null,
    };
  }
  return out;
}

export function getAllDefaultMatrixRows() {
  const rows: Array<{
    roleCode: SystemRoleCode;
    moduleKey: ModuleKey;
    moduleLabel: string;
    accessLevel: PermissionLevel;
    scope: DataScope;
    notes: string | null;
    constraintsJson: Record<string, unknown> | null;
    sortOrder: number;
  }> = [];

  for (const roleCode of SYSTEM_ROLE_CODES) {
    for (const mod of MODULE_DEFINITIONS) {
      const [accessLevel, scope, notes, constraintsJson] = MATRIX_SPEC[mod.key][roleCode];
      rows.push({
        roleCode,
        moduleKey: mod.key,
        moduleLabel: mod.label,
        accessLevel,
        scope,
        notes: notes ?? null,
        constraintsJson: constraintsJson ?? null,
        sortOrder: mod.sortOrder,
      });
    }
  }
  return rows;
}

/**
 * Maps any legacy enum `Role` or `roleCode` string cleanly into a canonical role code.
 * Supports future custom roles (e.g. "ACCOUNTANT") without code changes.
 */
export function normalizeRoleCode(
  legacyRole?: Role | string | null,
  roleCode?: string | null
): string {
  const candidate = (roleCode || legacyRole || "EMPLOYEE").trim().toUpperCase();
  if (candidate === "SUPER_ADMIN" || candidate === "ADMIN") return "ADMIN";
  if (candidate === "SALES_MANAGER" || candidate === "SALES_HEAD") return "SALES_HEAD";
  if (candidate === "PRODUCTION_HEAD") return "PRODUCTION_HEAD";
  if (candidate === "STORE_HEAD") return "STORE_HEAD";
  if (
    candidate === "SALES_EXECUTIVE" ||
    candidate === "VIEWER" ||
    candidate === "EMPLOYEE"
  ) {
    return "EMPLOYEE";
  }
  return candidate;
}

export function mapRoleCodeToLegacyEnum(roleCode: string): Role {
  const norm = normalizeRoleCode(undefined, roleCode);
  switch (norm) {
    case "ADMIN":
      return Role.ADMIN;
    case "SALES_HEAD":
      return Role.SALES_HEAD;
    case "PRODUCTION_HEAD":
      return Role.PRODUCTION_HEAD;
    case "STORE_HEAD":
      return Role.STORE_HEAD;
    default:
      return Role.EMPLOYEE;
  }
}

export function mapRoleCodeToHrmRole(roleCode: string): HrmRole {
  const norm = normalizeRoleCode(undefined, roleCode);
  if (norm === "ADMIN") return HrmRole.HR_ADMIN;
  if (
    norm === "SALES_HEAD" ||
    norm === "PRODUCTION_HEAD" ||
    norm === "STORE_HEAD" ||
    norm.endsWith("_HEAD")
  ) {
    return HrmRole.MANAGER;
  }
  if (norm === "ACCOUNTANT") return HrmRole.ACCOUNTANT;
  return HrmRole.EMPLOYEE;
}

export function isHeadRoleCode(roleCode: string): boolean {
  const norm = normalizeRoleCode(undefined, roleCode);
  return (
    norm === "SALES_HEAD" ||
    norm === "PRODUCTION_HEAD" ||
    norm === "STORE_HEAD" ||
    norm.endsWith("_HEAD")
  );
}

const LEVEL_RANK: Record<PermissionLevel, number> = {
  NONE: 0,
  OWN: 1,
  ASSIGNED: 1,
  VIEW: 2,
  EDIT: 3,
  FULL: 4,
};

export function satisfiesAccessLevel(
  granted: PermissionLevel | undefined | null,
  required: PermissionLevel
): boolean {
  if (!granted || granted === "NONE") return required === "NONE";
  if (required === "OWN" || required === "ASSIGNED") {
    return LEVEL_RANK[granted] >= 1;
  }
  return LEVEL_RANK[granted] >= LEVEL_RANK[required];
}

export type LegacyPermission =
  | "hrm:read"
  | "hrm:write"
  | "leads:read"
  | "leads:write"
  | "leads:delete"
  | "leads:reopen"
  | "leads:import"
  | "leads:export"
  | "customers:read"
  | "customers:write"
  | "customers:delete"
  | "activities:write"
  | "quotations:read"
  | "quotations:write"
  | "quotations:convert"
  | "products:read"
  | "products:write"
  | "reports:read"
  | "reports:export"
  | "settings:read"
  | "settings:write"
  | "users:manage"
  | "audit:read";

export function evaluateLegacyPermission(
  matrix: Record<string, MatrixEntry>,
  permission: LegacyPermission
): boolean {
  const cell = (k: ModuleKey) => matrix[k]?.accessLevel ?? "NONE";

  switch (permission) {
    case "leads:read":
    case "customers:read":
      return cell("crm") !== "NONE";
    case "leads:write":
    case "leads:import":
    case "leads:export":
    case "customers:write":
    case "activities:write":
      return (
        cell("crm") === "FULL" ||
        cell("crm") === "EDIT" ||
        cell("crm") === "ASSIGNED" ||
        cell("crm") === "OWN"
      );
    case "leads:delete":
    case "leads:reopen":
    case "customers:delete":
      return cell("crm") === "FULL";
    case "quotations:read":
      return satisfiesAccessLevel(cell("quotations_orders"), "VIEW");
    case "quotations:write":
    case "quotations:convert":
      return satisfiesAccessLevel(cell("quotations_orders"), "EDIT");
    case "products:read":
      return satisfiesAccessLevel(cell("catalogue_prices"), "VIEW");
    case "products:write":
      return satisfiesAccessLevel(cell("catalogue_prices"), "EDIT");
    case "reports:read":
    case "reports:export":
      return (
        cell("crm") !== "NONE" ||
        cell("hrm_team_reports") !== "NONE" ||
        cell("hrm_admin_payroll") !== "NONE"
      );
    case "hrm:read":
      return (
        cell("hrm_self") !== "NONE" ||
        cell("hrm_team_approvals") !== "NONE" ||
        cell("hrm_team_reports") !== "NONE" ||
        cell("hrm_admin_payroll") !== "NONE"
      );
    case "hrm:write":
      return (
        satisfiesAccessLevel(cell("hrm_admin_payroll"), "EDIT") ||
        satisfiesAccessLevel(cell("hrm_team_approvals"), "EDIT")
      );
    case "settings:read":
    case "audit:read":
      return satisfiesAccessLevel(cell("settings_admin"), "VIEW");
    case "settings:write":
    case "users:manage":
      return satisfiesAccessLevel(cell("settings_admin"), "FULL");
    default:
      return false;
  }
}

export function validatePasswordStrength(password: string): string | null {
  if (password.length < 8) return "Password must be at least 8 characters long.";
  if (!/[A-Z]/.test(password)) return "Password must contain at least one uppercase letter.";
  if (!/[a-z]/.test(password)) return "Password must contain at least one lowercase letter.";
  if (!/[0-9]/.test(password)) return "Password must contain at least one digit.";
  if (!/[^A-Za-z0-9]/.test(password)) {
    return "Password must contain at least one special character.";
  }
  return null;
}

export function normalizeLoginMobile(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  return digits.slice(-10);
}
