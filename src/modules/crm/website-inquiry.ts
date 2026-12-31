import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/phone";
import { generateNextLeadNumber } from "./lead-number";
import { createLeadSchema } from "./validators";

export const inquirySchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  companyName: z.string().trim().min(2).max(120),
  phoneNumber: z.string().trim().transform(s => s.replace(/\./g, "")).pipe(createLeadSchema.shape.phone),
  email: z.string().trim().email().max(254).toLowerCase(),
  inquiryType: z.enum(["General Inquiry", "Product Inquiry", "Manufacturing Inquiry", "Business Partnership", "Other"]),
  subject: z.string().trim().max(160).optional(),
  productOrService: z.string().trim().max(160).optional(),
  message: z.string().trim().min(15).max(3000),
  websiteHoneypot: z.literal("").optional(),
});

// The website uses grade and pack IDs, while CRM groups variants under product families.
const websiteFamilies = new Map([
  ["JF-6001", "JF-TA"], ["JF-6002", "JF-TA"], ["JF-6003", "JF-TA"], ["JF-6004", "JF-TA"],
  ["JF-BLOCK-40", "JB-BA"], ["JF-GROUT-1", "JF-PG"],
  ["JS-7000", "JS-WP"], ["JS-7002", "JS-WP"], ["JS-7003", "JS-WP"],
  ["JE-ADH-BULK", "JE-EA"], ["JE-ADH-PACK", "JE-EA"],
]);

export function productFamily(value: string) {
  const label = value.trim().toUpperCase();
  const id = label.match(/\(([A-Z0-9-]+)\)$/)?.[1] ?? label;
  if (/^JOYO FIX 600[1-4] T[1-4]$/.test(label)) return "JF-TA";
  if (/^JOYO SHIELD \/ FIX (7000|7002)$/.test(label)) return "JS-WP";
  return websiteFamilies.get(id) ?? id;
}

export async function recordInquiry(input: z.infer<typeof inquirySchema>) {
  const notes = [input.inquiryType, input.subject, input.productOrService && "Product or service · " + input.productOrService,
    "", input.message].filter(line => line !== undefined).join("\n");
  const normalizedPhone = normalizePhone(input.phoneNumber);
  return prisma.$transaction(async tx => {
    const leadNumber = await generateNextLeadNumber(tx);
    const source = await tx.lookupOption.upsert({
      where: { category_code: { category: "LEAD_SOURCE", code: "WEBSITE" } },
      create: { category: "LEAD_SOURCE", code: "WEBSITE", label: "Website", isSystem: true },
      update: {}, select: { id: true },
    });
    const fields = { name: input.fullName, company: input.companyName, email: input.email,
      phone: input.phoneNumber, normalizedPhone, sourceId: source.id, notes };
    const recent = await tx.lead.findFirst({
      where: { ...fields, deletedAt: null, createdAt: { gte: new Date(Date.now() - 60000) } },
      select: { leadNumber: true },
    });
    if (recent) return { referenceNumber: recent.leadNumber, created: false };

    const existing = await tx.lead.findFirst({ where: { deletedAt: null,
      OR: [{ normalizedPhone }, { email: { equals: input.email, mode: "insensitive" } }] },
      select: { id: true }, orderBy: { createdAt: "desc" } });
    const product = input.productOrService ? await tx.product.findFirst({
      where: { isActive: true, category: {not:"MANUFACTURING"}, OR: [{ code: { equals: productFamily(input.productOrService), mode: "insensitive" } },
        { variants: { some: { sku: { equals: input.productOrService, mode: "insensitive" }, isActive: true } } },
        { name: { equals: input.productOrService, mode: "insensitive" } }] }, select: { id:true },
    }) : null;
    await tx.lead.create({ data: {
      ...fields, leadNumber, stage: "NEW", whatsappNumber: input.phoneNumber,
      isPossibleDuplicate: !!existing, duplicateOfLeadId: existing?.id,
      products: product ? { create: { productId: product.id } } : undefined,
      stageHistory: { create: { toStage: "NEW", note: "Received via website" } },
    } });
    return { referenceNumber: leadNumber, created: true };
  });
}
