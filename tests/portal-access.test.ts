import { describe, expect, it } from "vitest";
import { agreedAccess } from "../src/lib/head-access";
import { sectionHead, sections, accessSummary, currentChoice } from "../src/lib/portal-access";
import { getDefaultMatrixForRole } from "../src/lib/rbac-matrix";
import { stockPermissions } from "../src/modules/production/permissions";

describe("Role access", () => {
  it("groups custom section heads without pulling in employees or admins", () => {
    const branches = new Set(["ME","ADMIN","EMPLOYEE"]);
    const head = (code:string, defaultHrmRole="EMPLOYEE")=>sectionHead({code,defaultHrmRole},branches);
    expect(["ME","ADMIN","EMPLOYEE","SALES_HEAD","ACCOUNTANT"].map(c=>head(c))).toEqual([true,false,false,true,false]);
    expect(head("CUSTOM","MANAGER")).toBe(true);
  });

  it("does not copy a different head's stock or CRM privileges", () => {
    const roles = ["SALES_HEAD","PRODUCTION_HEAD","STORE_HEAD"].map(r=>({permissions:Object.values(getDefaultMatrixForRole(r))}));
    const common = agreedAccess(roles);
    expect([...common.keys()].sort()).toEqual(["hrm_admin_payroll","hrm_self","hrm_team_approvals","hrm_team_reports"]);
    expect(agreedAccess([]).size).toBe(0);
    expect(agreedAccess([roles[0],roles[0]]).get("crm")?.accessLevel).toBe("FULL");
  });

  it("uses the same Production choices as the inventory ledger", () => {
    const section = sections.find(s=>s.keys.includes("production"))!;
    const matrix = getDefaultMatrixForRole("EMPLOYEE");
    expect(currentChoice(section,Object.values(matrix))).toBe("No access");
    const kinds = section.options.map(option=>{
      section.keys.forEach((k,i)=>Object.assign(matrix[k],option.grants[i]));
      const permissions=stockPermissions({matrix,isViewAsPreview:false});
      expect(currentChoice(section,Object.values(matrix))).toBe(option.label);
      return [permissions.view, permissions.kinds.includes("PRODUCED"),permissions.kinds.includes("RECEIVED")];
    });
    expect(kinds).toEqual([[false,false,false],[true,false,false],[true,true,false],[true,false,true],[true,true,true]]);
  });

  it("shows unavailable quotations when CRM is off and keeps settings admin-only", () => {
    const rows=Object.values(getDefaultMatrixForRole("STORE_HEAD"));
    const summary=accessSummary(rows,false);
    expect(summary.find(x=>x.label==="CRM / Quotations")?.access).toBe("No access");
    expect(summary.find(x=>x.label==="Settings")?.access).toBe("No access");
    expect(summary.map(s=>s.label).join(" ")).not.toMatch(/CMS|purchase|BOM|onsite|performance/i);
  });
});
