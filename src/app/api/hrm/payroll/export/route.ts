import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import {
  exportBankTransferCsv,
  exportBulkPayslipsZip,
  exportPayrollRegisterExcel,
  exportSalaryStructurePdf,
  exportSinglePayslipPdf,
} from "@/modules/hrm/services/payroll-exports.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type") || "excel";
  const runId = searchParams.get("runId") || "";
  const itemId = searchParams.get("itemId") || "";
  const passwordMode = searchParams.get("passwordMode") || undefined;

  try {
    if (type === "salary-structure") {
      const employeeId = searchParams.get("employeeId") || "";
      if (!employeeId) {
        return NextResponse.json({ error: "employeeId is required" }, { status: 400 });
      }
      const res = await exportSalaryStructurePdf(actor, employeeId, request);
      return new NextResponse(new Uint8Array(res.pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${res.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (type === "payslip") {
      if (!itemId) return NextResponse.json({ error: "itemId is required" }, { status: 400 });
      const res = await exportSinglePayslipPdf(actor, itemId, { passwordMode }, request);
      return new NextResponse(new Uint8Array(res.pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${res.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (!runId) return NextResponse.json({ error: "runId is required" }, { status: 400 });

    if (type === "bank-csv") {
      const res = await exportBankTransferCsv(actor, runId, request);
      if (searchParams.get("preview") === "true") {
        return NextResponse.json({ skipped: res.skipped, filename: res.filename });
      }
      return new NextResponse(res.csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${res.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (type === "payslips-zip") {
      const res = await exportBulkPayslipsZip(actor, runId, { passwordMode }, request);
      return new NextResponse(new Uint8Array(res.zip), {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${res.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const excel = await exportPayrollRegisterExcel(actor, runId, request);
    return new NextResponse(excel.xml, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.ms-excel; charset=utf-8",
        "Content-Disposition": `attachment; filename="${excel.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === "FORBIDDEN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (msg.startsWith("RATE_LIMIT_EXCEEDED")) {
      return NextResponse.json({ error: msg }, { status: 429 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
