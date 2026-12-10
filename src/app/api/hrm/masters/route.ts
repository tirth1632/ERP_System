import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { getHrmMasters } from "@/modules/hrm/services/employee.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const { error } = await requireHrmActor();
  if (error) return error;

  const masters = await getHrmMasters();
  return NextResponse.json(masters);
}
