import { redirect } from "next/navigation";
import { FaceEnrollmentStatus } from "@prisma/client";
import { hasPermission } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { getHrmActor, isHrAdmin, isManagerOrHr } from "@/modules/hrm/rbac";
import { getHrmMasters, getHrmSummary } from "@/modules/hrm/services/employee.service";
import { HrmWorkspace } from "@/components/hrm/hrm-workspace";

export const dynamic = "force-dynamic";

export default async function HrmPage() {
  const actor = await getHrmActor();
  if (!actor) redirect("/login");
  if (!hasPermission(actor.user.role, "hrm:read")) {
    redirect("/");
  }

  const [summary, masters, actorEmp] = await Promise.all([
    getHrmSummary(actor),
    getHrmMasters(),
    actor.employeeId
      ? prisma.employee.findUnique({
          where: { id: actor.employeeId },
          select: { id: true, fullName: true, faceStatus: true },
        })
      : Promise.resolve(null),
  ]);

  const isSuperAdmin = actor.user.role === "SUPER_ADMIN";

  const searchParamsData = undefined;
  void searchParamsData;
  return (
    <HrmWorkspace
      initialSummary={summary}
      masters={masters}
      canCreateEmployee={isHrAdmin(actor)}
      canEditEmployee={isHrAdmin(actor)}
      canApproveAttendance={isManagerOrHr(actor)}
      actorEmployeeId={isSuperAdmin ? null : actorEmp?.id ?? null}
      actorEmployeeName={actorEmp?.fullName ?? actor.user.name}
      actorFaceStatus={actorEmp?.faceStatus ?? FaceEnrollmentStatus.NOT_ENROLLED}
      actorHrmRole={actor.hrmRole}
      isSuperAdmin={isSuperAdmin}
    />
  );
}
