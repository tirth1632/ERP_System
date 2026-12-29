import { redirect } from "next/navigation";
import { FaceEnrollmentStatus } from "@prisma/client";
import { hasModuleAccess, hasPermission, isAdminRole } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { getHrmActor, isHrAdmin, isManagerOrHr } from "@/modules/hrm/rbac";
import { getHrmMasters, getHrmSummary, listEmployees } from "@/modules/hrm/services/employee.service";
import { HrmWorkspace } from "@/components/hrm/hrm-workspace";

export const dynamic = "force-dynamic";

export default async function HrmPage({ searchParams }: {
  searchParams: Promise<{ tab?: string; subtab?: string; fieldVisitId?: string }>;
}) {
  const actor = await getHrmActor();
  if (!actor) redirect("/login");
  if (actor.user.mustChangePassword) redirect("/change-password");
  if (!hasPermission(actor.user, "hrm:read")) {
    redirect("/forbidden");
  }

  const { tab, subtab, fieldVisitId } = await searchParams;
  if (tab === "reports" && (subtab === "PAYROLL_COST" || subtab === "EXPENSES")) {
    redirect(isAdminRole(actor.user) ? "/account?tab=reports&subtab=" + subtab : "/forbidden");
  }
  if (tab === "payroll" || tab === "expenses") {
    const params = new URLSearchParams({ tab });
    if (subtab) params.set("subtab", subtab);
    if (fieldVisitId) params.set("fieldVisitId", fieldVisitId);
    redirect("/account?" + params.toString());
  }
  const canReport = isManagerOrHr(actor) && hasModuleAccess(actor.user, "hrm_team_reports", "VIEW");
  if (tab === "reports" && !canReport) redirect("/forbidden");
  const initialTab = isAdminRole(actor.user) && (tab === "tracking" || subtab === "tracking") ? "tracking" : tab && ["attendance", "overtime", "leave", "reports"].includes(tab)
    ? tab : "employees";
  const isSuperAdmin = isAdminRole(actor.user);
  const [summary, masters, directory, actorEmp] = await Promise.all([
    getHrmSummary(actor),
    getHrmMasters(actor),
    initialTab === "employees" && actor.hrmRole !== "EMPLOYEE" ? listEmployees(actor, { pageSize: 10 }) : undefined,
    !isSuperAdmin && actor.employeeId
      ? prisma.employee.findUnique({
          where: { id: actor.employeeId },
          select: { id: true, fullName: true, faceStatus: true },
        })
      : Promise.resolve(null),
  ]);

  return (
    <HrmWorkspace
      canReport={canReport}
      initialTab={initialTab}
      initialDirectory={directory}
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
