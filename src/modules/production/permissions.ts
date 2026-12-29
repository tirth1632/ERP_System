import type { SessionUser } from "@/lib/rbac";
import { satisfiesAccessLevel } from "@/lib/rbac-matrix";

export const movementNames = {
  OPENING: "Opening stock",
  PRODUCED: "Production",
  RECOUNT: "Correct stock count",
  RECEIVED: "Stock received",
  DISPATCHED: "Dispatch",
  DAMAGED: "Damage / loss",
};
export type MovementKind = keyof typeof movementNames;

export function stockPermissions(user: Pick<SessionUser, "matrix" | "isViewAsPreview">) {
  const { production, stock_inventory: stock } = user.matrix;
  // This ledger is company-wide. Assigned job permissions do not grant inventory access.
  const view = production?.scope === "ALL" && stock?.scope === "ALL" &&
    satisfiesAccessLevel(production.accessLevel, "VIEW") && satisfiesAccessLevel(stock.accessLevel, "VIEW");
  const kinds: MovementKind[] = [];
  if (view && !user.isViewAsPreview) {
    if (satisfiesAccessLevel(production.accessLevel, "EDIT")) kinds.push("PRODUCED");
    if (satisfiesAccessLevel(stock.accessLevel, "EDIT")) kinds.push("OPENING", "RECEIVED", "DISPATCHED", "DAMAGED", "RECOUNT");
  }
  return { view, kinds };
}
