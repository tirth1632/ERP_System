import { NextResponse } from "next/server";
import {uploadsRoot} from "@/lib/company-context";
import path from "path";
import fs from "fs/promises";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { getOrCreateCompanyProfile } from "@/modules/shared/services/settings.service";

const ALLOWED_EXT = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_SIZE_BYTES = 2 * 1024 * 1024;

export async function POST(request: Request) {
  const { user, error } = await requireApiAuth("settings:write");
  if (error) return error;

  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  }

  if (file.size > MAX_SIZE_BYTES) {
    return NextResponse.json({ error: "Logo must be under 2 MB" }, { status: 400 });
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return NextResponse.json(
      { error: "Only PNG, JPG, JPEG, or WEBP logos are allowed" },
      { status: 400 }
    );
  }

  const uploadRoot = uploadsRoot();
  const brandingDir = path.join(uploadRoot, "branding");
  await fs.mkdir(brandingDir, { recursive: true });

  const fileName = `company-logo-${crypto.randomUUID()}${ext}`;
  const fullPath = path.join(brandingDir, fileName);
  const buffer = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(fullPath, buffer);

  const logoUrl = `/api/files/branding/${fileName}`;
  const existing = await getOrCreateCompanyProfile();

  const updated = await prisma.companyProfile.update({
    where: { id: "default" },
    data: { logoUrl },
  });

  await logAudit({
    actorId: user.id,
    action: "UPDATE",
    entityType: "Settings",
    entityId: "logo",
    before: { logoUrl: existing.logoUrl },
    after: { logoUrl: updated.logoUrl },
    request,
  });

  return NextResponse.json({ logoUrl });
}
