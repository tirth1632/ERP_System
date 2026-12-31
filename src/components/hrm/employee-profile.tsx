import { notFound, redirect } from "next/navigation";
import { hasPermission } from "@/lib/rbac";
import { canViewEmployeeCompensation, getHrmActor } from "@/modules/hrm/rbac";
import { getEmployeeProfile, getHrmMasters } from "@/modules/hrm/services/employee.service";
import {
  EmployeeProfileShell,
  ExtendedEmployeeProfile,
} from "@/components/hrm/employee-profile-shell";

export async function EmployeeProfile({ id, account = false }: { id: string; account?: boolean }) {
  const actor = await getHrmActor();
  if (!actor) redirect("/login");
  if (actor.user.mustChangePassword) redirect("/change-password");
  if (!hasPermission(actor.user, "hrm:read")) {
    redirect("/forbidden");
  }

  const canViewAccount = canViewEmployeeCompensation(actor, id);
  if (account && !canViewAccount) redirect("/forbidden");
  const [result, masters] = await Promise.all([
    getEmployeeProfile(actor, id),
    account ? undefined : getHrmMasters(actor),
  ]);

  if (result.forbidden) {
    redirect("/forbidden");
  }
  if (!result.employee) {
    notFound();
  }

  const serialized = JSON.parse(
    JSON.stringify(result.employee)
  ) as ExtendedEmployeeProfile;

  return (
    <EmployeeProfileShell key={account ? "payroll" : "records"}
      account={account}
      canViewAccount={canViewAccount}
      initialEmployee={serialized}
      initialPermissions={result.permissions}
      masters={masters}
    />
  );
}
