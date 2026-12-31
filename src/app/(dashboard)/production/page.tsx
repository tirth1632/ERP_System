import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/rbac";
import { stockPermissions } from "@/modules/production/permissions";
import { stockSnapshot } from "@/modules/production/stock";
import { Inventory } from "./inventory";

export const dynamic = "force-dynamic";

export default async function ProductionPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const { view, kinds } = stockPermissions(user);
  if (!view || user.mustChangePassword) redirect("/forbidden");
  return <Inventory initial={await stockSnapshot(!!kinds.length,undefined,kinds.includes("PRODUCED"))} kinds={kinds} />;
}
