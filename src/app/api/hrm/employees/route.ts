import { EmployeeGroup, EmployeeStatus, EmploymentType } from "@prisma/client";
import { NextResponse } from "next/server";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { createEmployee, listEmployees } from "@/modules/hrm/services/employee.service";
import { createEmployeeSchema } from "@/modules/hrm/validators/employee";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const result = await listEmployees(actor, {
    orgBranchId: searchParams.get("orgBranchId") || undefined,
    search: searchParams.get("search") || undefined,
    departmentId: searchParams.get("departmentId") || undefined,
    status: (searchParams.get("status") as EmployeeStatus | "ALL") || "ALL",
    workLocationId: searchParams.get("workLocationId") || undefined,
    employmentType:
      (searchParams.get("employmentType") as EmploymentType | "ALL") || "ALL",
    empGroup: (searchParams.get("empGroup") as EmployeeGroup | "ALL") || "ALL",
    sortBy:
      (searchParams.get("sortBy") as
        | "fullName"
        | "empCode"
        | "joiningDate"
        | "department") || "empCode",
    sortOrder: (searchParams.get("sortOrder") as "asc" | "desc") || "asc",
    page: Number(searchParams.get("page") || 1),
    pageSize: Number(searchParams.get("pageSize") || 12),
  });

  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  if (!isHrAdmin(actor)) {
    return NextResponse.json(
      { error: "Only Super Admin or HR Admin can add employees" },
      { status: 403 }
    );
  }

  const body = await request.json();
  const parsed = createEmployeeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const employee = await createEmployee(actor, parsed.data, request);
    return NextResponse.json({ employee }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Unable to create employee" },
      { status: 400 }
    );
  }
}
