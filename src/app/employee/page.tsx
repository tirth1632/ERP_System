import { redirect } from "next/navigation";
import { getCurrentUser, hasPermission, isAdminRole } from "@/lib/rbac";
import { headers } from "next/headers";
import { getHrmMasters } from "@/modules/hrm/services/employee.service";
import { getHrmActor } from "@/modules/hrm/rbac";
import { prisma } from "@/lib/prisma";
import { getOrCreateCompanyProfile } from "@/modules/shared/services/settings.service";
import { canSwitch, hasCrmEdit } from "@/lib/company-access";
import { EmployeeApp } from "./employee-app";

export const dynamic = "force-dynamic";
export const metadata = { title: "Joyous Employee" };

export default async function EmployeePage({ searchParams }: { searchParams: Promise<{ quick?: string }> }) {
  const pairing = (await headers()).get("x-joyous-pair");
  if (pairing === "admin" && (await searchParams).quick !== "1") {
    const user = await getCurrentUser();
    if (user && (isAdminRole(user) || user.isViewAsPreview)) redirect("/dashboard");
  }
  const actor = await getHrmActor();
  if (!actor) redirect("/login?callbackUrl=/employee");
  if (actor.user.mustChangePassword) redirect("/change-password");
  const admin = !actor.user.isViewAsPreview && isAdminRole(actor.user) &&
    hasPermission(actor.user, "hrm:read") && pairing !== "employee";
  const employee = actor.employeeId && !actor.user.isViewAsPreview &&
    actor.hrmRole === "EMPLOYEE" && hasPermission(actor.user, "hrm:read")
    ? await prisma.employee.findFirst({
        where: { id: actor.employeeId, userId: actor.user.id, deletedAt: null, status: { not: "EXITED" } },
        select: { id: true, fullName: true, faceStatus: true },
      }) : null;
  const showCrm = !isAdminRole(actor.user) && canSwitch(actor.user) &&
    await hasCrmEdit(prisma, actor.user.roleCode);
  if (showCrm && !employee) redirect("/crm");
  const { companyName, logoUrl } = await getOrCreateCompanyProfile();
  return <EmployeeApp showCrm={showCrm} workspace={actor.user.company??"main"} employee={employee} company={companyName} logo={logoUrl} showDashboard={!!admin && pairing === "admin"}
    admin={admin ? { name: actor.user.name, masters: await getHrmMasters(actor) } : null} />;
}
