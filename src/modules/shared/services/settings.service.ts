import { LookupCategory } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export interface WhatsAppTemplates {
  leadIntro: string;
  quoteShare: string;
  tdsShare: string;
  followUp: string;
}

export const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplates = {
  leadIntro:
    "Hello {{name}}, thank you for contacting Joyous Industries regarding {{products}}. Our technical sales team will assist you shortly.",
  quoteShare:
    "Hello {{name}}, please find your Joyous Industries quotation {{quoteNumber}} (Total: {{grandTotal}}). Valid until {{validUntil}}. Let us know if you need any clarification.",
  tdsShare:
    "Hello {{name}}, sharing the Technical Data Sheet (TDS) for {{productName}} from Joyous Industries.",
  followUp:
    "Hello {{name}}, following up regarding your requirement with Joyous Industries. Let us know a convenient time to discuss.",
};

export const DEFAULT_QUOTE_TERMS = [
  "1. GST @ applicable rate (18% standard for construction chemicals) extra as shown.",
  "2. Prices are Ex-Works Ahmedabad, Gujarat unless otherwise specified.",
  "3. Payment: 100% advance or as per approved credit terms.",
  "4. Delivery within 3-5 working days from order confirmation.",
  "5. Quotation valid for 15 days from the date of issue.",
].join("\n");

export async function getOrCreateCompanyProfile() {
  let profile = await prisma.companyProfile.findUnique({
    where: { id: "default" },
  });

  if (!profile) {
    profile = await prisma.companyProfile.create({
      data: {
        id: "default",
        companyName: "Joyous Industries",
        tagline: "Construction Chemicals & Building Material Solutions",
        gstin: "24AUKPP1387P1ZW",
        pan: "AUKPP1387P",
        email: "contact@joyousindustries.in",
        phone: "+91-9727590994",
        website: "https://joyousindustries.in",
        addressLine1: "216/2/2, C/O. Lalit Tiles Factory, Near Shree Ram Park",
        addressLine2: "Thakkarbapanagar",
        city: "Ahmedabad",
        state: "Gujarat",
        stateCode: "24",
        pincode: "382350",
        quotePrefix: "JI/QT",
        financialYear: "2026-27",
        quoteNextSeq: 1,
        quoteDefaultTerms: DEFAULT_QUOTE_TERMS,
        whatsappTemplates: DEFAULT_WHATSAPP_TEMPLATES as unknown as object,
      },
    });
  }

  return {
    ...profile,
    salesMaxDiscountPercent: Number(profile.salesMaxDiscountPercent ?? 15),
  };
}

export async function getLookupOptions(category?: LookupCategory) {
  return prisma.lookupOption.findMany({
    where: category ? { category } : undefined,
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { label: "asc" }],
  });
}
