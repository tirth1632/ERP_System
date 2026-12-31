"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  Camera,
  FileText,
  Loader2,
  Plus,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type {
  ExpenseReceiptItem,
  ExpenseWorkspacePayload,
} from "@/components/hrm/expenses/expense-types";
import {
  validateExpenseSubmissionDraft,
  type CategoryPolicyRule,
  type ExpenseLineMeta,
} from "@/modules/hrm/expenses/calculations";
import {
  buildExistingLinesForValidation,
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_MODE_OPTIONS,
  uploadReceiptFile,
} from "@/components/hrm/expenses/expense-form-helpers";

export function QuickAddExpenseCard({
  data,
  onOpenFullBuilder,
  onSaved,
}: {
  data: ExpenseWorkspacePayload;
  onOpenFullBuilder: () => void;
  onSaved: () => void;
}) {
  const [quickDate, setQuickDate] = useState(new Date().toISOString().slice(0, 10));
  const [quickCat, setQuickCat] = useState("FOOD");
  const [quickAmt, setQuickAmt] = useState("");
  const [quickVendor, setQuickVendor] = useState("");
  const [quickDesc, setQuickDesc] = useState("");
  const [quickMode, setQuickMode] = useState("UPI");
  const [quickNoReceipt, setQuickNoReceipt] = useState(false);
  const [quickNoReceiptReason, setQuickNoReceiptReason] = useState("");
  const [quickReceipts, setQuickReceipts] = useState<ExpenseReceiptItem[]>([]);
  const [quickVehicle, setQuickVehicle] = useState("TWO_WHEELER");
  const [quickKm, setQuickKm] = useState("");
  const [quickStartPlace, setQuickStartPlace] = useState("");
  const [quickEndPlace, setQuickEndPlace] = useState("");
  const [quickMeta, setQuickMeta] = useState<ExpenseLineMeta>({ peopleCount: 1 });
  const [quickCustomerId, setQuickCustomerId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const actorEmp = data.masters.employees.find((e) => e.id === data.actorEmployeeId);
  const existingLines = useMemo(
    () => buildExistingLinesForValidation(data.claims, data.actorEmployeeId, null),
    [data.claims, data.actorEmployeeId]
  );

  const computedAmount = useMemo(() => {
    if (quickCat === "FUEL" && Number(quickKm || 0) > 0) {
      const rate = Number(data.policy.vehicleRates[quickVehicle] ?? 4.5);
      return Math.round(Number(quickKm) * rate);
    }
    return Number(quickAmt || 0);
  }, [quickCat, quickKm, quickVehicle, quickAmt, data.policy.vehicleRates]);

  const validation = useMemo(
    () =>
      validateExpenseSubmissionDraft({
        title: quickDesc || "Quick Expense",
        periodFrom: quickDate,
        periodTo: quickDate,
        employeeGrade: actorEmp?.grade || "L3",
        lines: [
          {
            lineDate: quickDate,
            category: quickCat,
            amount: computedAmount,
            vendorName: quickVendor || null,
            description: quickDesc,
            paymentMode: quickMode,
            customerId: quickCustomerId || null,
            vehicleType: quickVehicle,
            claimedKm: quickKm ? Number(quickKm) : null,
            noReceipt: quickNoReceipt,
            noReceiptReason: quickNoReceiptReason,
            receipts: quickReceipts,
            meta:
              quickCat === "FUEL"
                ? { ...quickMeta, startPlace: quickStartPlace, endPlace: quickEndPlace }
                : quickMeta,
          },
        ],
        policy: {
          noReceiptLimit: data.policy.noReceiptLimit,
          claimWindowDays: data.policy.claimWindowDays,
          distanceMismatchPercent: data.policy.distanceMismatchPercent,
          categoryRules: data.policy.categoryRules as unknown as Record<string, CategoryPolicyRule>,
        },
        existingLines,
      }),
    [
      quickDesc,
      quickDate,
      actorEmp?.grade,
      quickCat,
      computedAmount,
      quickVendor,
      quickMode,
      quickCustomerId,
      quickVehicle,
      quickKm,
      quickNoReceipt,
      quickNoReceiptReason,
      quickReceipts,
      quickMeta,
      quickStartPlace,
      quickEndPlace,
      data.policy,
      existingLines,
    ]
  );

  const handleFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const r = await uploadReceiptFile(files[0], data.actorEmployeeId || undefined);
      setQuickReceipts((prev) => [...prev, r]);
      setQuickNoReceipt(false);
      toast.success(`Attached "${r.fileName}".`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const submitQuick = async (submitNow: boolean) => {
    if (submitNow && !validation.valid) {
      const err =
        validation.headerErrors[0] ||
        validation.lineIssues.find((i) => i.severity === "ERROR")?.message ||
        "Fix required fields first.";
      return toast.error(err);
    }
    const resolvedTitle =
      quickDesc.trim() || `${EXPENSE_CATEGORY_LABELS[quickCat] || quickCat} Expense`;

    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_CLAIM",
          title: resolvedTitle,
          periodFrom: quickDate,
          periodTo: quickDate,
          submit: submitNow,
          lines: [
            {
              lineDate: quickDate,
              category: quickCat,
              amount: computedAmount,
              vendorName: quickVendor || null,
              description: quickDesc.trim(),
              paymentMode: quickMode,
              customerId: quickCustomerId || null,
              vehicleType: quickCat === "FUEL" ? quickVehicle : null,
              claimedKm: quickCat === "FUEL" && quickKm ? Number(quickKm) : null,
              noReceipt: quickNoReceipt,
              noReceiptReason: quickNoReceiptReason || null,
              meta:
                quickCat === "FUEL"
                  ? { startPlace: quickStartPlace, endPlace: quickEndPlace }
                  : quickMeta,
              receipts: quickReceipts,
            },
          ],
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Quick save failed");
      toast.success(submitNow ? "Quick expense submitted!" : "Quick expense saved as Draft.");
      setQuickAmt("");
      setQuickKm("");
      setQuickVendor("");
      setQuickDesc("");
      setQuickReceipts([]);
      setQuickNoReceipt(false);
      setQuickNoReceiptReason("");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const firstBlockingIssue = validation.lineIssues.find((i) => i.severity === "ERROR");

  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-base">Quick Add Expense (Camera-First Mobile Ready)</CardTitle>
          <CardDescription>
            Snap a bill photo or upload first, fill one screen, and save as Draft or Submit.
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={onOpenFullBuilder}>
          <Plus className="mr-1.5 h-4 w-4" /> Full Multi-Line Claim
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Step 1: Camera-First Receipt Capture Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700">
              <Camera className="h-3.5 w-3.5" />
              <span>{uploading ? "Uploading..." : "Take Photo (Camera)"}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  void handleFile(e.target.files);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
              <Upload className="h-3.5 w-3.5" />
              <span>Upload Bill</span>
              <input
                type="file"
                accept="image/*,.pdf"
                className="hidden"
                onChange={(e) => {
                  void handleFile(e.target.files);
                  e.currentTarget.value = "";
                }}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {quickReceipts.map((r, ri) => (
              <span
                key={`${r.fileHash}-${ri}`}
                className="inline-flex items-center gap-1 rounded bg-white border border-slate-200 px-2 py-1 text-[11px]"
              >
                <FileText className="h-3 w-3 text-blue-600" />
                <span className="max-w-28 truncate">{r.fileName}</span>
                <button
                  type="button"
                  onClick={() => setQuickReceipts((p) => p.filter((_, i) => i !== ri))}
                  className="text-rose-600 hover:text-rose-800"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        </div>

        {/* One-screen fields */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-6">
          <div>
            <Label className="text-xs">
              Date <span className="text-rose-600">*</span>
            </Label>
            <Input
              type="date"
              value={quickDate}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setQuickDate(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Label className="text-xs">
              Category <span className="text-rose-600">*</span>
            </Label>
            <Select value={quickCat} onChange={(e) => setQuickCat(e.target.value)}>
              {Object.keys(data.policy.categoryRules).map((k) => (
                <option key={k} value={k}>
                  {EXPENSE_CATEGORY_LABELS[k] || k}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label className="text-xs">
              Amount (₹) <span className="text-rose-600">*</span>
            </Label>
            <Input
              type="number"
              step="0.01"
              value={quickCat === "FUEL" && Number(quickKm || 0) > 0 ? String(computedAmount) : quickAmt}
              readOnly={quickCat === "FUEL" && Number(quickKm || 0) > 0}
              onChange={(e) => setQuickAmt(e.target.value)}
              placeholder="450"
            />
          </div>
          <div>
            <Label className="text-xs">Mode</Label>
            <Select value={quickMode} onChange={(e) => setQuickMode(e.target.value)}>
              {PAYMENT_MODE_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label className="text-xs">Vendor</Label>
            <Input
              value={quickVendor}
              onChange={(e) => setQuickVendor(e.target.value)}
              placeholder="Merchant..."
            />
          </div>
        </div>

        {/* Compact conditional row for quick categories */}
        {quickCat === "FUEL" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4 rounded border border-amber-200 bg-amber-50/40 p-2 text-xs">
            <Select value={quickVehicle} onChange={(e) => setQuickVehicle(e.target.value)}>
              <option value="TWO_WHEELER">Bike (₹{data.policy.vehicleRates.TWO_WHEELER ?? 4.5}/km)</option>
              <option value="CAR">Car (₹{data.policy.vehicleRates.CAR ?? 10}/km)</option>
            </Select>
            <Input value={quickStartPlace} onChange={(e) => setQuickStartPlace(e.target.value)} placeholder="Start place *" />
            <Input value={quickEndPlace} onChange={(e) => setQuickEndPlace(e.target.value)} placeholder="End place *" />
            <Input type="number" step="0.1" value={quickKm} onChange={(e) => setQuickKm(e.target.value)} placeholder="Distance km *" />
          </div>
        )}
        {quickCat === "TRAVEL" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
            <Input value={quickMeta.from || ""} onChange={(e) => setQuickMeta({ ...quickMeta, from: e.target.value })} placeholder="From *" />
            <Input value={quickMeta.to || ""} onChange={(e) => setQuickMeta({ ...quickMeta, to: e.target.value })} placeholder="To *" />
            <Input value={quickMeta.bookingRef || ""} onChange={(e) => setQuickMeta({ ...quickMeta, bookingRef: e.target.value })} placeholder="Ticket / Booking Ref *" />
          </div>
        )}
        {quickCat === "FOOD" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
            <Input type="number" min="1" value={quickMeta.peopleCount ?? ""} onChange={(e) => setQuickMeta({ ...quickMeta, peopleCount: Number(e.target.value || 0) })} placeholder="Number of people *" />
          </div>
        )}
        {quickCat === "LODGING" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4 text-xs">
            <Input value={quickMeta.hotelName || ""} onChange={(e) => setQuickMeta({ ...quickMeta, hotelName: e.target.value })} placeholder="Hotel name *" />
            <Input value={quickMeta.city || ""} onChange={(e) => setQuickMeta({ ...quickMeta, city: e.target.value })} placeholder="City *" />
            <Input type="date" value={quickMeta.checkInDate || ""} onChange={(e) => setQuickMeta({ ...quickMeta, checkInDate: e.target.value })} title="Check-in Date" />
            <Input type="date" value={quickMeta.checkOutDate || ""} onChange={(e) => setQuickMeta({ ...quickMeta, checkOutDate: e.target.value })} title="Check-out Date" />
          </div>
        )}
        {quickCat === "CLIENT_MEETING" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
            <Select value={quickCustomerId} onChange={(e) => setQuickCustomerId(e.target.value)}>
              <option value="">Select CRM Customer *</option>
              {data.masters.customers.map((cu) => <option key={cu.id} value={cu.id}>{cu.companyName}</option>)}
            </Select>
            <Input value={quickMeta.purpose || ""} onChange={(e) => setQuickMeta({ ...quickMeta, purpose: e.target.value })} placeholder="Meeting purpose *" />
            <Input value={quickMeta.attendees || ""} onChange={(e) => setQuickMeta({ ...quickMeta, attendees: e.target.value })} placeholder="Attendees *" />
          </div>
        )}
        {quickCat === "COURIER_POSTAGE" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
            <Input value={quickMeta.destination || ""} onChange={(e) => setQuickMeta({ ...quickMeta, destination: e.target.value })} placeholder="Destination *" />
            <Input value={quickMeta.consignmentNumber || ""} onChange={(e) => setQuickMeta({ ...quickMeta, consignmentNumber: e.target.value })} placeholder="Consignment / Docket # *" />
          </div>
        )}
        {quickCat === "SAMPLE_MATERIAL" && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
            <Select value={quickCustomerId} onChange={(e) => setQuickCustomerId(e.target.value)}>
              <option value="">Select CRM Customer *</option>
              {data.masters.customers.map((cu) => <option key={cu.id} value={cu.id}>{cu.companyName}</option>)}
            </Select>
            <Input value={quickMeta.product || ""} onChange={(e) => setQuickMeta({ ...quickMeta, product: e.target.value })} placeholder="Product name *" />
          </div>
        )}
        {quickCat === "PARKING_TOLL" && (
          <div className="text-xs">
            <Input value={quickMeta.routeOrLocation || ""} onChange={(e) => setQuickMeta({ ...quickMeta, routeOrLocation: e.target.value })} placeholder="Toll plaza / parking route or location *" />
          </div>
        )}
        {quickCat === "OTHER" && (
          <div className="text-xs">
            <Input value={quickMeta.explanation || ""} onChange={(e) => setQuickMeta({ ...quickMeta, explanation: e.target.value })} placeholder="Explanation (at least 10 characters) *" />
          </div>
        )}

        {/* No-receipt option <= Rs 200 */}
        {quickReceipts.length === 0 && computedAmount > 0 && computedAmount <= data.policy.noReceiptLimit && (
          <div className="flex flex-wrap items-center gap-2 rounded bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={quickNoReceipt}
                onChange={(e) => setQuickNoReceipt(e.target.checked)}
              />
              <span>No receipt (&le; {formatINR(data.policy.noReceiptLimit)})</span>
            </label>
            {quickNoReceipt && (
              <Input
                value={quickNoReceiptReason}
                onChange={(e) => setQuickNoReceiptReason(e.target.value)}
                placeholder="Reason why receipt is unavailable *"
                className="h-7 flex-1 min-w-44 bg-white"
              />
            )}
          </div>
        )}

        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0 basis-full sm:flex-1 sm:min-w-52">
            <Label className="text-xs">Description (Optional)</Label>
            <Input
              value={quickDesc}
              onChange={(e) => setQuickDesc(e.target.value)}
              placeholder="Client lunch / highway toll / stationery (optional)..."
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={saving || computedAmount <= 0}
              onClick={() => void submitQuick(false)}
            >
              Save Draft
            </Button>
            <Button
              type="button"
              disabled={saving || !validation.valid}
              onClick={() => void submitQuick(true)}
            >
              {saving ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-3.5 w-3.5" />
              )}
              Submit
            </Button>
          </div>
        </div>

        {(computedAmount > 0 || quickDesc.trim()) && firstBlockingIssue && (
          <p className="text-[11px] text-rose-700 flex items-center gap-1">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {firstBlockingIssue.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
