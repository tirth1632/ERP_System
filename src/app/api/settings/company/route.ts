import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma,primary } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { extractStateCodeFromGstin, findStateByNameOrCode } from "@/lib/states";
import { getOrCreateCompanyProfile } from "@/modules/shared/services/settings.service";

export const dynamic = "force-dynamic";

const updateCompanySchema = z.object({
  companyName: z.string().min(2).max(150),
  tagline: z.string().max(200).optional().nullable(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, "Invalid GSTIN format")
    .optional()
    .or(z.literal(""))
    .nullable(),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, "Invalid PAN format")
    .optional()
    .or(z.literal(""))
    .nullable(),
  email: z.string().email().optional().or(z.literal("")).nullable(),
  phone: z.string().max(30).optional().nullable(),
  website: z.string().max(150).optional().nullable(),
  addressLine1: z.string().max(200).optional().nullable(),
  addressLine2: z.string().max(200).optional().nullable(),
  city: z.string().min(1).max(100),
  state: z.string().min(1).max(100),
  stateCode: z.string().min(2).max(2),
  pincode: z.string().max(10).optional().nullable(),
  quotePrefix: z.string().min(1).max(30),
  financialYear: z.string().min(4).max(20),
  quoteNextSeq: z.coerce.number().int().min(1),
  quoteDefaultTerms: z.string().max(5000).optional().nullable(),
  whatsappTemplates: z
    .object({
      leadIntro: z.string().max(1000),
      quoteShare: z.string().max(1000),
      tdsShare: z.string().max(1000),
      followUp: z.string().max(1000),
    })
    .optional(),
});

export async function GET() {
  const { error } = await requireApiAuth("settings:read");
  if (error) return error;

  const profile = await getOrCreateCompanyProfile();
  return NextResponse.json({ profile });
}

export async function PATCH(request: Request) {
  const { user, error } = await requireApiAuth("settings:write");
  if (error) return error;

  const body = await request.json();
  const parsed = updateCompanySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const existing = await getOrCreateCompanyProfile();
  const data = parsed.data;
  const resolvedState = findStateByNameOrCode(data.stateCode) ?? findStateByNameOrCode(data.state);
  const gstStateCode = extractStateCodeFromGstin(data.gstin);

  const updated = await prisma.companyProfile.update({
    where: { id: "default" },
    data: {
      companyName: data.companyName,
      tagline: data.tagline ?? null,
      gstin: data.gstin || null,
      pan: data.pan || null,
      email: data.email || null,
      phone: data.phone || null,
      website: data.website || null,
      addressLine1: data.addressLine1 || null,
      addressLine2: data.addressLine2 || null,
      city: data.city,
      state: resolvedState?.name ?? data.state,
      stateCode: gstStateCode ?? resolvedState?.code ?? data.stateCode,
      pincode: data.pincode || null,
      quotePrefix: data.quotePrefix.trim(),
      financialYear: data.financialYear.trim(),
      quoteNextSeq: data.quoteNextSeq,
      quoteDefaultTerms: data.quoteDefaultTerms ?? null,
      whatsappTemplates: data.whatsappTemplates ?? existing.whatsappTemplates ?? undefined,
    },
  });

  if(user.company && user.company!=="main")await primary.companySpace.update({where:{code:user.company},data:{name:updated.companyName}});
  await logAudit({
    actorId: user.id,
    action: "UPDATE",
    entityType: "Settings",
    entityId: "default",
    before: existing,
    after: updated,
    request,
  });

  return NextResponse.json({ profile: updated });
}
