import {
  ActivityType,
  CustomerType,
  FollowUpStatus,
  LeadStage,
  Priority,
  QuotationStatus,
  SupplyType,
} from "@prisma/client";

export type BadgeVariant =
  | "default"
  | "secondary"
  | "success"
  | "warning"
  | "destructive"
  | "info"
  | "outline";

export const LEAD_STAGE_META: Record<
  LeadStage,
  { label: string; variant: BadgeVariant; order: number }
> = {
  NEW: { label: "New", variant: "info", order: 1 },
  CONTACTED: { label: "Contacted", variant: "secondary", order: 2 },
  SAMPLE_SITE_VISIT: { label: "Sample / Site Visit", variant: "warning", order: 3 },
  QUOTATION_SENT: { label: "Quotation Sent", variant: "info", order: 4 },
  NEGOTIATION: { label: "Negotiation", variant: "warning", order: 5 },
  WON: { label: "Won", variant: "success", order: 6 },
  LOST: { label: "Lost", variant: "destructive", order: 7 },
};

export const PRIORITY_META: Record<Priority, { label: string; variant: BadgeVariant }> = {
  LOW: { label: "Low", variant: "secondary" },
  MEDIUM: { label: "Medium", variant: "info" },
  HIGH: { label: "High", variant: "warning" },
  URGENT: { label: "Urgent", variant: "destructive" },
};

export const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = {
  DEALER: "Dealer",
  DISTRIBUTOR: "Distributor",
  CONTRACTOR: "Contractor",
  BUILDER: "Builder",
  ARCHITECT: "Architect",
  RETAIL: "Retail",
};

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  CALL: "Phone Call",
  MEETING: "Meeting",
  SITE_VISIT: "Site Visit",
  SAMPLE_DISPATCH: "Sample Dispatch",
  NOTE: "Note",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
  TDS_SENT: "TDS Sent",
};

export const QUOTATION_STATUS_META: Record<
  QuotationStatus,
  { label: string; variant: BadgeVariant }
> = {
  DRAFT: { label: "Draft", variant: "secondary" },
  SENT: { label: "Sent", variant: "info" },
  ACCEPTED: { label: "Accepted", variant: "success" },
  REJECTED: { label: "Rejected", variant: "destructive" },
  EXPIRED: { label: "Expired", variant: "warning" },
};

export const FOLLOW_UP_STATUS_META: Record<
  FollowUpStatus,
  { label: string; variant: BadgeVariant }
> = {
  PENDING: { label: "Pending", variant: "warning" },
  COMPLETED: { label: "Completed", variant: "success" },
  CANCELLED: { label: "Cancelled", variant: "secondary" },
};

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface QuotationLineInput {
  quantity: number;
  rate: number;
  discountPercent?: number;
  gstRate: number;
}

export interface CalculatedQuotationLine {
  quantity: number;
  rate: number;
  discountPercent: number;
  grossAmount: number;
  discountAmount: number;
  taxableAmount: number;
  gstRate: number;
  cgstRate: number;
  cgstAmount: number;
  sgstRate: number;
  sgstAmount: number;
  igstRate: number;
  igstAmount: number;
  lineTotal: number;
}

export interface CalculatedQuotationTotals {
  supplyType: SupplyType;
  lines: CalculatedQuotationLine[];
  subtotal: number;
  discountTotal: number;
  taxableAmount: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  roundOff: number;
  grandTotal: number;
}

/**
 * Determine GST supply type and compute line + header totals.
 * Intra-state splits GST equally into CGST + SGST; inter-state uses IGST.
 */
export function calculateQuotationTotals(params: {
  companyStateCode: string;
  partyStateCode: string;
  items: QuotationLineInput[];
}): CalculatedQuotationTotals {
  const isIntra =
    params.companyStateCode.trim() !== "" &&
    params.companyStateCode.trim() === params.partyStateCode.trim();
  const supplyType = isIntra ? SupplyType.INTRA_STATE : SupplyType.INTER_STATE;

  let subtotal = 0;
  let discountTotal = 0;
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const lines: CalculatedQuotationLine[] = params.items.map((item) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const rate = Math.max(0, Number(item.rate) || 0);
    const discPct = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
    const gstRate = Math.max(0, Number(item.gstRate) || 0);

    const grossAmount = round2(qty * rate);
    const discountAmount = round2((grossAmount * discPct) / 100);
    const taxableAmount = round2(grossAmount - discountAmount);
    const totalGst = round2((taxableAmount * gstRate) / 100);

    const cgstRate = isIntra ? round2(gstRate / 2) : 0;
    const sgstRate = isIntra ? round2(gstRate / 2) : 0;
    const igstRate = isIntra ? 0 : gstRate;

    const cgstAmount = isIntra ? round2(totalGst / 2) : 0;
    const sgstAmount = isIntra ? round2(totalGst - cgstAmount) : 0;
    const igstAmount = isIntra ? 0 : totalGst;
    const lineTotal = round2(taxableAmount + cgstAmount + sgstAmount + igstAmount);

    subtotal = round2(subtotal + grossAmount);
    discountTotal = round2(discountTotal + discountAmount);
    taxableTotal = round2(taxableTotal + taxableAmount);
    cgstTotal = round2(cgstTotal + cgstAmount);
    sgstTotal = round2(sgstTotal + sgstAmount);
    igstTotal = round2(igstTotal + igstAmount);

    return {
      quantity: qty,
      rate,
      discountPercent: discPct,
      grossAmount,
      discountAmount,
      taxableAmount,
      gstRate,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      igstRate,
      igstAmount,
      lineTotal,
    };
  });

  const grandTotal = round2(taxableTotal + cgstTotal + sgstTotal + igstTotal);

  return {
    supplyType,
    lines,
    subtotal,
    discountTotal,
    taxableAmount: taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    roundOff: 0,
    grandTotal,
  };
}

export function extractMaxNumericSuffix(codes: string[], prefix: string): number {
  let max = 0;
  for (const code of codes) {
    if (!code.startsWith(prefix)) continue;
    const tail = code.slice(prefix.length);
    const n = Number.parseInt(tail, 10);
    if (!Number.isNaN(n) && n > max) {
      max = n;
    }
  }
  return max;
}

export function isFollowUpOverdue(
  dueAt: Date | string,
  status: FollowUpStatus,
  now: Date = new Date()
): boolean {
  if (status !== FollowUpStatus.PENDING) return false;
  const due = typeof dueAt === "string" ? new Date(dueAt) : dueAt;
  return due.getTime() < now.getTime();
}

export function endOfCrmDay(now: Date) {
  const offset = 330 * 60_000;
  const local = new Date(now.getTime() + offset);
  local.setUTCHours(23, 59, 59, 999);
  return new Date(local.getTime() - offset);
}

export function isFollowUpDueTodayOrOverdue(
  dueAt: Date | string,
  status: FollowUpStatus,
  now: Date = new Date()
): boolean {
  if (status !== FollowUpStatus.PENDING) return false;
  const due = typeof dueAt === "string" ? new Date(dueAt) : dueAt;
  const endOfToday = endOfCrmDay(now);
  return due.getTime() <= endOfToday.getTime();
}
