import { NextResponse } from "next/server";
import { requireAdminOnlyApi } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { getOrCreateCompanyProfile } from "@/modules/shared/services/settings.service";
import { buildTablePdf } from "@/modules/hrm/payroll/pdf-zip";
import {
  exportOrgChartExcelBuffer,
  getOrgChartWorkspace,
} from "@/modules/settings/org-chart.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { user, error } = await requireAdminOnlyApi();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") || "excel";

  if (format === "pdf") {
    const [ws, company] = await Promise.all([
      getOrgChartWorkspace(user),
      getOrCreateCompanyProfile(),
    ]);
    const branchMap = new Map(ws.branches.map((b) => [b.id, b.name]));
    const branchBars = ws.branches
      .filter((b) => b.isActive && !b.isHidden)
      .map((b) => ({
        label: b.name,
        value: ws.people.filter((p) => p.orgBranchId === b.id).length,
      }));

    const pdf = buildTablePdf({
      title: "Organisation Chart & Portal Access Directory",
      subtitle: `Total Users: ${ws.summary.totalUsers} | Active: ${ws.summary.active} | Unallocated: ${ws.summary.unallocated} | Vacant Heads: ${ws.summary.vacantHeads}`,
      companyName: company.companyName,
      companyAddress: `${company.addressLine1 ?? ""} ${company.city}, ${company.state}`.trim(),
      headers: [
        "Name",
        "Emp Code",
        "Role",
        "Branch",
        "Reporting Head",
        "Status",
        "Last Login",
      ],
      rows: ws.people.map((p) => [
        p.name,
        p.empCode ?? "-",
        p.roleName,
        p.orgBranchId ? branchMap.get(p.orgBranchId) ?? "-" : "Unallocated",
        p.reportingManagerName ?? (p.isAdminRoot ? "Top Admin" : "-"),
        p.portalStatus,
        p.lastLoginAt ? p.lastLoginAt.slice(0, 10) : "Never",
      ]),
      chartBars: branchBars,
    });

    await logAudit({
      actorId: user.id,
      action: "ORG_EXPORT_PDF",
      entityType: "OrgBranch",
      entityId: "org-chart",
      after: { count: ws.people.length },
      request,
    });

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="joyous-org-chart.pdf"',
        "Cache-Control": "no-store",
      },
    });
  }

  const buf = await exportOrgChartExcelBuffer(user);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.ms-excel; charset=utf-8",
      "Content-Disposition": 'attachment; filename="joyous-org-users.xls"',
      "Cache-Control": "no-store",
    },
  });
}
