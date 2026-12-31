// Only navigation state is portable between companies. Never carry record IDs or searches.
const sections: Record<string, Record<string,string>> = {
  "/crm": { tab: "leads customers followups quotations" },
  "/account": { tab: "sale purchase banking" },
  "/production": { stage: "RAW SEMI FINISHED" },
  "/hrm": {
    tab: "employees attendance tracking overtime leave payroll reports",
    section: "payroll expenses commissions reports",
    subtab: "tracking today my map flagged regularizations field dashboard claims approvals advances payouts policies reports PAYROLL_COST EXPENSES",
    payView: "monthly salary payslips_history standard_rules",
  },
  "/settings": { tab: "company quotes users permissions audit hrm-attendance", filter: "security" },
  "/employee": { quick: "1" },
  "/dashboard": {},
};

export function companyDestination({pathname,search}: Pick<Location,"pathname"|"search">) {
  if (pathname.startsWith("/hrm/employees/")) return "/hrm?tab=employees";
  if (pathname.startsWith("/account/employees/")) return "/hrm?tab=payroll";
  const allowed = sections[pathname];
  if (!allowed) return "/dashboard";
  const params = new URLSearchParams(search);
  const next = new URLSearchParams();
  for (const [key,values] of Object.entries(allowed)) {
    const value = params.get(key);
    if (value && values.split(" ").includes(value)) next.set(key,value);
  }
  return pathname + (next.size ? "?" + next.toString() : "");
}
