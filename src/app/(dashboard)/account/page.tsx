import { getCurrentUser } from "@/lib/rbac";
import { accountAccess } from "@/modules/account/access";
import { ledgerData } from "@/modules/account/ledger";
import { BusinessAccount } from "@/components/account/business-account";
import { redirect } from "next/navigation";

// Keep existing notification and bookmark links working.
export default async function AccountPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (!["payroll","expenses","reports"].includes(String(params.tab))) {
    const user = await getCurrentUser();
    if (!user) redirect("/login");
    if (user.mustChangePassword) redirect("/change-password");
    const access = accountAccess(user);
    if (!access.view) redirect("/forbidden");
    return <BusinessAccount initial={await ledgerData()} access={access} />;
  }
  const query = new URLSearchParams({ tab: "payroll" });
  if (params.tab === "expenses" || params.tab === "reports") query.set("section", params.tab);
  for (const key of ["subtab", "fieldVisitId", "statusFilter"]) {
    const value = params[key];
    if (typeof value === "string") query.set(key, value);
  }
  redirect("/hrm?" + query.toString());
}
