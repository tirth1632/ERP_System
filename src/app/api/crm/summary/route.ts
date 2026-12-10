import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/rbac";
import { getCrmSummary } from "@/modules/crm/crm.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const { user, error } = await requireApiAuth("leads:read");
  if (error) return error;

  const summary = await getCrmSummary(user);
  return NextResponse.json({ summary });
}
