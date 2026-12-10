import { notFound, redirect } from "next/navigation";
import { hasPermission } from "@/lib/rbac";
import { getHrmActor } from "@/modules/hrm/rbac";
import { getEmployeeProfile, getHrmMasters } from "@/modules/hrm/services/employee.service";
import {
  EmployeeProfileShell,
  ExtendedEmployeeProfile,
} from "@/components/hrm/employee-profile-shell";

export const dynamic = "force-dynamic";

export default async function EmployeeProfilePage(context: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getHrmActor();
  if (!actor) redirect("/login");
  if (!hasPermission(actor.user.role, "hrm:read")) {
    redirect("/");
  }

  const { id } = await context.params;
  const [result, masters] = await Promise.all([
    getEmployeeProfile(actor, id),
    getHrmMasters(),
  ]);

  if (result.forbidden) {
    redirect("/hrm");
  }
  if (!result.employee) {
    notFound();
  }

  const serialized = JSON.parse(
    JSON.stringify(result.employee)
  ) as ExtendedEmployeeProfile;

  return (
    <EmployeeProfileShell
      initialEmployee={serialized}
      initialPermissions={result.permissions}
      masters={masters}
    />
  );
}
