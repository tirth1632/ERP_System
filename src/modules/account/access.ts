import type { SessionUser } from "@/lib/rbac";

export function accountAccess(user: Pick<SessionUser, "matrix" | "isViewAsPreview" | "mustChangePassword">) {
  const rule = user.matrix.accounting_billing;
  // This ledger contains company-wide data. Legacy "own customer" access is insufficient.
  const view = !user.mustChangePassword && rule?.scope === "ALL" && ["VIEW","EDIT","FULL"].includes(rule.accessLevel);
  const write = view && !user.isViewAsPreview && rule.accessLevel !== "VIEW";
  return { view, write, voidEntry: write && rule.accessLevel === "FULL" };
}
