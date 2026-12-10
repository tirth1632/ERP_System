import { describe, expect, it } from "vitest";
import { FollowUpStatus, SupplyType } from "@prisma/client";
import {
  calculateQuotationTotals,
  extractMaxNumericSuffix,
  isFollowUpDueTodayOrOverdue,
  isFollowUpOverdue,
} from "@/modules/crm/calculations";
import {
  createActivitySchema,
  createCustomerSchema,
  createFollowUpSchema,
  createLeadSchema,
  createQuotationSchema,
} from "@/modules/crm/validators";
import { extractStateCodeFromGstin, findStateByNameOrCode } from "@/lib/states";
import { buildWhatsAppUrl, normalizePhone } from "@/lib/phone";

describe("CRM calculations & helpers", () => {
  it("computes Intra-State CGST + SGST accurately with discounts", () => {
    const res = calculateQuotationTotals({
      companyStateCode: "24",
      partyStateCode: "24",
      items: [
        { quantity: 100, rate: 460, discountPercent: 10, gstRate: 18 },
        { quantity: 10, rate: 540, discountPercent: 0, gstRate: 18 },
      ],
    });

    expect(res.supplyType).toBe(SupplyType.INTRA_STATE);
    // Line 1: 46000 gross, 4600 disc -> 41400 taxable, 18% GST = 7452 (3726 CGST + 3726 SGST)
    expect(res.lines[0].grossAmount).toBe(46000);
    expect(res.lines[0].discountAmount).toBe(4600);
    expect(res.lines[0].taxableAmount).toBe(41400);
    expect(res.lines[0].cgstAmount).toBe(3726);
    expect(res.lines[0].sgstAmount).toBe(3726);
    expect(res.lines[0].igstAmount).toBe(0);
    expect(res.lines[0].lineTotal).toBe(48852);

    // Line 2: 5400 taxable, 18% GST = 972 (486 + 486) -> 6372
    expect(res.subtotal).toBe(51400);
    expect(res.discountTotal).toBe(4600);
    expect(res.taxableAmount).toBe(46800);
    expect(res.cgstTotal).toBe(4212);
    expect(res.sgstTotal).toBe(4212);
    expect(res.igstTotal).toBe(0);
    expect(res.grandTotal).toBe(55224);
  });

  it("computes Inter-State IGST accurately", () => {
    const res = calculateQuotationTotals({
      companyStateCode: "24",
      partyStateCode: "27",
      items: [{ quantity: 50, rate: 400, discountPercent: 0, gstRate: 18 }],
    });

    expect(res.supplyType).toBe(SupplyType.INTER_STATE);
    expect(res.taxableAmount).toBe(20000);
    expect(res.cgstTotal).toBe(0);
    expect(res.sgstTotal).toBe(0);
    expect(res.igstTotal).toBe(3600);
    expect(res.grandTotal).toBe(23600);
  });

  it("splits odd-paisa GST into CGST + SGST without rounding drift", () => {
    const res = calculateQuotationTotals({
      companyStateCode: "24",
      partyStateCode: "24",
      items: [{ quantity: 1, rate: 100.05, discountPercent: 0, gstRate: 18 }],
    });
    // 100.05 * 18% = 18.009 -> round2 = 18.01 -> CGST 9.01, SGST 9.00
    expect(res.cgstTotal).toBe(9.01);
    expect(res.sgstTotal).toBe(9);
    expect(res.grandTotal).toBe(118.06);
  });

  it("extracts max numeric suffix for sequential code generation", () => {
    expect(
      extractMaxNumericSuffix(["JI-LD-0001", "JI-LD-0020", "JI-LD-0009"], "JI-LD-")
    ).toBe(20);
    expect(extractMaxNumericSuffix([], "JI-CUST-")).toBe(0);
  });

  it("detects overdue and due-today follow-ups correctly", () => {
    const now = new Date("2026-12-10T14:00:00");
    const past = new Date("2026-12-10T10:00:00");
    const laterToday = new Date("2026-12-10T18:00:00");
    const tomorrow = new Date("2026-12-11T10:00:00");

    expect(isFollowUpOverdue(past, FollowUpStatus.PENDING, now)).toBe(true);
    expect(isFollowUpOverdue(past, FollowUpStatus.COMPLETED, now)).toBe(false);
    expect(isFollowUpOverdue(laterToday, FollowUpStatus.PENDING, now)).toBe(false);

    expect(isFollowUpDueTodayOrOverdue(laterToday, FollowUpStatus.PENDING, now)).toBe(true);
    expect(isFollowUpDueTodayOrOverdue(tomorrow, FollowUpStatus.PENDING, now)).toBe(false);
  });

  it("validates state/GSTIN/phone utilities used by CRM", () => {
    expect(extractStateCodeFromGstin("24AABCS1429B1ZS")).toBe("24");
    expect(findStateByNameOrCode("24")?.name).toBe("Gujarat");
    expect(normalizePhone("+91-98250-12345")).toBe("9825012345");
    expect(buildWhatsAppUrl("9825012345", "Hi")).toContain("https://wa.me/919825012345");
  });
});

describe("CRM Zod validators", () => {
  it("validates valid lead creation payload", () => {
    const parsed = createLeadSchema.safeParse({
      name: "Bhavesh Trivedi",
      phone: "+91-9825300001",
      city: "Ahmedabad",
      stateCode: "24",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects invalid GSTIN on customer creation", () => {
    const parsed = createCustomerSchema.safeParse({
      companyName: "Test Tiles",
      gstin: "BADGSTIN",
      contactName: "Raj",
      contactPhone: "9825012345",
    });
    expect(parsed.success).toBe(false);
  });

  it("requires leadId or customerId for activities", () => {
    const invalid = createActivitySchema.safeParse({
      type: "CALL",
      subject: "Follow up",
    });
    expect(invalid.success).toBe(false);

    const valid = createActivitySchema.safeParse({
      type: "CALL",
      subject: "Follow up",
      leadId: "lead_123",
    });
    expect(valid.success).toBe(true);
  });

  it("validates follow-up and quotation payloads", () => {
    expect(
      createFollowUpSchema.safeParse({
        title: "Call dealer",
        dueAt: "2026-12-12T10:00:00.000Z",
      }).success
    ).toBe(true);

    expect(
      createQuotationSchema.safeParse({
        partyName: "Shreeji Ceramica",
        partyState: "Gujarat",
        partyStateCode: "24",
        validUntil: "2026-12-25T00:00:00.000Z",
        items: [{ productVariantId: "var_1", quantity: 10, rate: 460, discountPercent: 0 }],
      }).success
    ).toBe(true);
  });
});
