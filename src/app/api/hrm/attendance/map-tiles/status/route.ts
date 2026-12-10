import { NextResponse } from "next/server";
import { requireHrmActor } from "@/modules/hrm/rbac";
import { getMapTilesStatus } from "@/modules/hrm/services/map-tiles.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const { error } = await requireHrmActor();
  if (error) return error;

  const status = await getMapTilesStatus();
  return NextResponse.json(status);
}
