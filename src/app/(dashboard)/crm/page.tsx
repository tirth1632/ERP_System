import { redirect } from "next/navigation";
import { getCurrentUser, hasPermission, isRecordScopedToUser } from "@/lib/rbac";
import { getCrmWorkspaceBootstrap } from "@/modules/crm/crm.service";
import { CrmWorkspace } from "@/components/crm/crm-workspace";

export const dynamic = "force-dynamic";

export default async function CrmPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  if (!hasPermission(user, "leads:read")) {
    redirect("/forbidden");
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
        canWriteLeads: !user.isViewAsPreview && hasPermission(user, "leads:write"),
        canDeleteLeads: !user.isViewAsPreview && hasPermission(user, "leads:delete"),
        canWriteCustomers: !user.isViewAsPreview && hasPermission(user, "customers:write"),
        canDeleteCustomers: !user.isViewAsPreview && hasPermission(user, "customers:delete"),
        canWriteActivities: !user.isViewAsPreview && hasPermission(user, "activities:write"),
        canReadQuotes: hasPermission(user, "quotations:read"),
        canWriteQuotes: !user.isViewAsPreview && hasPermission(user, "quotations:write"),
        canAssignOwner: !user.isViewAsPreview && !isRecordScopedToUser(user),
      }}
    />
  );
}
