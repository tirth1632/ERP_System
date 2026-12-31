import type { DataScope, PermissionLevel } from "@prisma/client";
import type { ModuleKey } from "./rbac-matrix";

type Grant = { accessLevel: PermissionLevel; scope: DataScope };
export type AccessRow = { moduleKey: string } & Grant;
type Choice = { label: string; grants: Grant[] };
type Section = { label: string; detail: string; keys: ModuleKey[]; options: Choice[] };
const grant = (accessLevel: PermissionLevel, scope: DataScope = "OWN"): Grant => ({ accessLevel, scope });
const option = (label: string, ...grants: Grant[]): Choice => ({ label, grants });
const none = grant("NONE");
const off = option("No access", none);
const view = grant("VIEW", "ALL");
const edit = grant("EDIT", "ALL");
const full = grant("FULL", "ALL");

export const sections: Section[] = [
  { label: "CRM", detail: "Leads, Customers and Follow-ups. Full access includes deletion.", keys: ["crm"],
    options: [off, option("View assigned", grant("VIEW")), option("Manage assigned", grant("ASSIGNED","ASSIGNED")),
      option("View all", view), option("Edit all", edit), option("Full access", full)] },
  { label: "CRM / Quotations", detail: "Only available with CRM access. Follows CRM record limits.", keys: ["quotations_orders"],
    options: [off, option("View own", grant("VIEW")), option("View", view), option("Create and edit", edit), option("Full access", full)] },
  { label: "Manufacturing", detail: "Raw, semi-finished and finished stock. Production includes formulas and approved deductions.", keys: ["production","stock_inventory"],
    options: [option("No access", none, none), option("View stock", view, view), option("Record production", full, view),
      option("Manage stock movements", view, full), option("Manage both", full, full)] },
  { label: "Account", detail: "Company-wide Sale, Purchase and Banking records. Full access includes voiding entries.", keys: ["accounting_billing"],
    options: [off, option("View", view), option("Add entries", edit), option("Full access", full)] },
  { label: "HRM", detail: "Personal attendance, leave, overtime and expenses. Team or payroll access also opens these sections.", keys: ["hrm_self"],
    options: [off, option("Personal records", grant("OWN"))] },
  { label: "HRM / Team approvals", detail: "Additional team access. Managers and acting heads also have duties through their assignments.", keys: ["hrm_team_approvals"],
    options: [off, option("View team", grant("VIEW","TEAM")), option("Approve for team", grant("EDIT","TEAM"))] },
  { label: "HRM / Reports", detail: "Final report for managers and HR within their team scope.", keys: ["hrm_team_reports"],
    options: [off, option("View reports", grant("VIEW","TEAM"))] },
  { label: "HRM / Payroll", detail: "Additional payroll rights. Full access also grants HR administration.", keys: ["hrm_admin_payroll"],
    options: [off, option("View payroll", view), option("Manage payments", edit), option("Payroll and HR admin", full)] },
];

export function sectionHead(role: { code: string; defaultHrmRole: string }, branches: Set<string>) {
  return role.code !== "ADMIN" && role.code !== "EMPLOYEE" &&
    (branches.has(role.code) || role.code.endsWith("_HEAD") || role.defaultHrmRole === "MANAGER");
}

export function currentChoice(section: Section, rows: AccessRow[]) {
  const current = section.keys.map(key => rows.find(row => row.moduleKey === key) ?? none);
  const match = section.options.find(opt => opt.grants.every((g,i) => g.accessLevel === current[i].accessLevel &&
    (g.accessLevel === "NONE" || g.scope === current[i].scope)));
  if (match) return match.label;
  if (section.keys[0] === "accounting_billing") return "No access";
  if (section.keys[0] === "production") {
    const [prod, stock] = current;
    if (!current.every(g => g.scope === "ALL" && ["VIEW","EDIT","FULL"].includes(g.accessLevel))) return "No access";
    return section.options[(prod.accessLevel === "VIEW" ? 1 : 2) + (stock.accessLevel === "VIEW" ? 0 : 2)].label;
  }
  if (section.keys[0] === "hrm_self") return "Personal records";
  return current.map(g => g.accessLevel.toLowerCase() + " (" + g.scope.toLowerCase() + ")").join(", ");
}

export function accessSummary(rows: AccessRow[], admin: boolean) {
  return sections.map(section => {
    const access = admin && ["hrm_team_approvals","hrm_admin_payroll"].includes(section.keys[0]) ? "Included with Admin" : currentChoice(section, rows);
    if (section.keys[0] === "quotations_orders" && currentChoice(sections[0], rows) === "No access") return { label: section.label, access: "No access" };
    return { label: section.label, access };
  }).concat({ label: "Settings", access: admin ? "Admin only" : "No access" });
}
