import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { getHrmMasters } from "@/modules/hrm/services/employee.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const { actor, error } = await requireHrmActor();
  if (error) return error;

  const masters = await getHrmMasters(actor);
  return NextResponse.json(masters);
}
