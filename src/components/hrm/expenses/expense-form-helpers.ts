import type {
  ExpenseClaimItem,
  ExpenseReceiptItem,
} from "@/components/hrm/expenses/expense-types";
import type { ExpenseLineMeta } from "@/modules/hrm/expenses/calculations";

export interface DraftExpenseLine {
  lineDate: string;
  category: string;
  amount: string;
  gstAmount: string;
  vendorName: string;
  description: string;
  paymentMode: string;
  fieldVisitId: string;
  customerId: string;
  travelAdvanceId: string;
  vehicleType: string;
  odometerStart: string;
  odometerEnd: string;
  claimedKm: string;
  cityTier: string;
  noReceipt: boolean;
  noReceiptReason: string;
  meta: ExpenseLineMeta;
  receipts: ExpenseReceiptItem[];
}

export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  TRAVEL: "Travel (Bus / Train / Taxi)",
  FUEL: "Fuel & Vehicle Mileage",
  FOOD: "Food & Meals",
  LODGING: "Lodging & Hotel Stay",
  CLIENT_MEETING: "Client Meeting",
  COMMUNICATION: "Communication",
  COURIER_POSTAGE: "Courier / Postage",
  SAMPLE_MATERIAL: "Sample / Demo Material",
  PARKING_TOLL: "Parking / Toll",
  OTHER: "Other",
};

export const PAYMENT_MODE_OPTIONS = [
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI" },
  { value: "PERSONAL_CARD", label: "Card" },
  { value: "CORPORATE_CARD", label: "Company Card" },
];

export function emptyDraftLine(overrides?: Partial<DraftExpenseLine>): DraftExpenseLine {
  return {
    lineDate: new Date().toISOString().slice(0, 10),
    category: "TRAVEL",
    amount: "",
    gstAmount: "0",
    vendorName: "",
    description: "",
    paymentMode: "PERSONAL_CARD",
    fieldVisitId: "",
    customerId: "",
    travelAdvanceId: "",
    vehicleType: "TWO_WHEELER",
    odometerStart: "",
    odometerEnd: "",
    claimedKm: "",
    cityTier: "TIER_2",
    noReceipt: false,
    noReceiptReason: "",
    meta: {},
    receipts: [],
    ...overrides,
  };
}

export function mapClaimToDraftLines(claim: ExpenseClaimItem): DraftExpenseLine[] {
  if (claim.lines.length === 0) {
    return [
      emptyDraftLine({
        lineDate: claim.expenseDate,
        category: claim.category,
        amount: String(claim.amount),
        description: claim.description,
      }),
    ];
  }
  return claim.lines.map((l) => ({
    lineDate: l.lineDate,
    category: l.category,
    amount: String(l.amount),
    gstAmount: String(l.gstAmount ?? 0),
    vendorName: l.vendorName || "",
    description: l.description,
    paymentMode: l.paymentMode || "PERSONAL_CARD",
    fieldVisitId: l.fieldVisitId || "",
    customerId: l.customerId || "",
    travelAdvanceId: l.travelAdvanceId || "",
    vehicleType: l.vehicleType || "TWO_WHEELER",
    odometerStart: l.odometerStart !== null ? String(l.odometerStart) : "",
    odometerEnd: l.odometerEnd !== null ? String(l.odometerEnd) : "",
    claimedKm: l.claimedKm !== null ? String(l.claimedKm) : "",
    cityTier: l.cityTier || "TIER_2",
    noReceipt: Boolean(l.noReceiptReason) && l.receipts.length === 0,
    noReceiptReason: l.noReceiptReason || "",
    meta: l.meta ?? {},
    receipts: l.receipts ?? [],
  }));
}

/**
 * Compresses large receipt images in-browser via Canvas before uploading to protected storage.
 * Leaves PDFs and small images untouched.
 */
export async function compressReceiptImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= 350 * 1024) {
    return file;
  }

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1600;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob || blob.size >= file.size) {
              resolve(file);
              return;
            }
            const baseName = file.name.replace(/\.[^.]+$/, "");
            resolve(new File([blob], `${baseName}.jpg`, { type: "image/jpeg" }));
          },
          "image/jpeg",
          0.8
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export async function uploadReceiptFile(
  file: File,
  employeeId?: string
): Promise<ExpenseReceiptItem> {
  const prepared = await compressReceiptImage(file);
  const fd = new FormData();
  fd.append("file", prepared);
  if (employeeId) fd.append("employeeId", employeeId);
  const res = await fetch("/api/hrm/expenses/upload", { method: "POST", body: fd });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Upload failed");
  return json.receipt as ExpenseReceiptItem;
}

export function buildExistingLinesForValidation(
  claims: ExpenseClaimItem[],
  employeeId: string | null,
  excludeClaimId?: string | null
) {
  return claims
    .filter((c) => c.id !== excludeClaimId && c.status !== "REJECTED" && c.status !== "WITHDRAWN")
    .flatMap((c) => {
      if (c.lines.length > 0) {
        return c.lines.map((l) => ({
          lineDate: l.lineDate,
          amount: Number(l.amount),
          vendorName: c.employeeId === employeeId ? l.vendorName : null,
          category: c.employeeId === employeeId ? l.category : undefined,
          receiptHashes: (l.receipts ?? []).map((r) => r.fileHash).filter(Boolean),
          claimNumber: c.claimNumber,
        }));
      }
      return [
        {
          lineDate: c.expenseDate,
          amount: Number(c.amount),
          vendorName: null,
          category: c.employeeId === employeeId ? c.category : undefined,
          receiptHashes: [],
          claimNumber: c.claimNumber,
        },
      ];
    });
}
