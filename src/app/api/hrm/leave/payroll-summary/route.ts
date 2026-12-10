import { NextResponse } from "next/server";
import { isAccountantOrHr, requireHrmActor } from "@/modules/hrm/rbac";
import { getMonthlyLopForPayroll } from "@/modules/hrm/services/leave-reports.service";
import { getIstDateParts } from "@/modules/hrm/services/shift-attendance.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isAccountantOrHr(actor)) {
    return NextResponse.json(
      { error: "Only Accountant or HR Admin can access Payroll LOP data." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const istNow = getIstDateParts(new Date());
  const month = Number(searchParams.get("month") || istNow.month + 1);
  const year = Number(searchParams.get("year") || istNow.year);

  const summary = await getMonthlyLopForPayroll(month, year);
  return NextResponse.json(summary);
}
