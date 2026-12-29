import { redirect } from "next/navigation";
import { getCurrentUser, hasModuleAccess, hasPermission, isAdminRole } from "@/lib/rbac";
import { AccountWorkspace } from "@/components/account/account-workspace";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  if (!hasPermission(user, "hrm:read")) redirect("/forbidden");

  return <AccountWorkspace payrollAccess={isAdminRole(user) || user.roleCode === "ACCOUNTANT" || hasModuleAccess(user, "hrm_admin_payroll", "VIEW")} finance={isAdminRole(user)} actorEmployeeId={isAdminRole(user) ? null : user.employeeId} />;
}
