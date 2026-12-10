import { ApprovalStatus, RegularizationRequestType } from "@prisma/client";
import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import {
  buildRegularizationExcelXml,
  getRegularizationReport,
} from "@/modules/hrm/services/regularization.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const report = await getRegularizationReport(actor, {
    status: (searchParams.get("status") || "ALL") as ApprovalStatus | "ALL",
    fromDate: searchParams.get("fromDate") || undefined,
    toDate: searchParams.get("toDate") || undefined,
    employeeId: searchParams.get("employeeId") || undefined,
    departmentId: searchParams.get("departmentId") || undefined,
    requestType: (searchParams.get("requestType") || "ALL") as
      | RegularizationRequestType
      | "ALL",
  });

  const xml = buildRegularizationExcelXml(report);
  const fileDate = new Date().toISOString().slice(0, 10);

  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.ms-excel; charset=utf-8",
      "Content-Disposition": `attachment; filename="attendance-regularizations-${fileDate}.xls"`,
      "Cache-Control": "no-store",
    },
  });
}
