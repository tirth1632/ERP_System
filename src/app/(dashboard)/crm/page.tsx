import { redirect } from "next/navigation";
import { getCurrentUser, hasPermission, isRecordScopedToUser } from "@/lib/rbac";
import { getCrmWorkspaceBootstrap } from "@/modules/crm/crm.service";
import { CrmWorkspace } from "@/components/crm/crm-workspace";

export const dynamic = "force-dynamic";

export default async function CrmPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "leads:read")) {
    redirect("/");
  }

  const bootstrap = await getCrmWorkspaceBootstrap(user);

  return (
    <CrmWorkspace
      initialSummary={bootstrap.summary}
      masters={bootstrap.masters}
      initialLeads={bootstrap.leads}
      initialCustomers={bootstrap.customers}
      initialFollowUps={bootstrap.followUps}
      initialQuotations={bootstrap.quotations}
      permissions={{
        canWriteLeads: hasPermission(user.role, "leads:write"),
        canDeleteLeads: hasPermission(user.role, "leads:delete"),
        canWriteCustomers: hasPermission(user.role, "customers:write"),
        canDeleteCustomers: hasPermission(user.role, "customers:delete"),
        canWriteActivities: hasPermission(user.role, "activities:write"),
        canWriteQuotes: hasPermission(user.role, "quotations:write"),
        canAssignOwner: !isRecordScopedToUser(user.role),
      }}
    />
  );
}
