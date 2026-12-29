"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Car,
  CheckCircle2,
  Eye,
  FileText,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type {
  ExpenseReceiptItem,
  ExpenseWorkspacePayload,
} from "@/components/hrm/expenses/expense-types";
import {
  calculateLodgingBreakdown,
  validateExpenseSubmissionDraft,
  type CategoryPolicyRule,
  type ExpenseLineMeta,
} from "@/modules/hrm/expenses/calculations";
import {
  buildExistingLinesForValidation,
  emptyDraftLine,
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_MODE_OPTIONS,
  uploadReceiptFile,
  type DraftExpenseLine,
} from "@/components/hrm/expenses/expense-form-helpers";

function ReqMark() {
  return <span className="text-rose-600 ml-0.5">*</span>;
}

function SearchableCustomerSelect({
  customers,
  value,
  onChange,
  required,
  label = "CRM Customer",
  helpText,
}: {
  customers: Array<{ id: string; companyName: string; customerCode: string }>;
  value: string;
  onChange: (id: string) => void;
  required?: boolean;
  label?: string;
  helpText?: string;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.companyName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.id === value
    );
  }, [customers, query, value]);

  return (
    <div className="space-y-1">
      <Label className="text-[11px]">
        {label}
        {required && <ReqMark />}
      </Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-2 h-3 w-3 text-slate-400" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search customer..."
          className="h-7 pl-6 text-[11px] bg-white mb-1"
        />
      </div>
      <Select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="bg-white text-xs h-8"
      >
        <option value="">-- Select Customer --</option>
        {filtered.map((cu) => (
          <option key={cu.id} value={cu.id}>
            {cu.companyName} ({cu.customerCode})
          </option>
        ))}
      </Select>
      {helpText && <p className="text-[10px] text-slate-500">{helpText}</p>}
    </div>
  );
}

export function ExpenseClaimFormDialog({
  open,
  onOpenChange,
  data,
  editingClaimId,
  targetEmployeeId,
  title,
  setTitle,
  periodFrom,
  setPeriodFrom,
  periodTo,
  setPeriodTo,
  lines,
  setLines,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: ExpenseWorkspacePayload;
  editingClaimId: string | null;
  targetEmployeeId?: string | null;
  title: string;
  setTitle: (val: string) => void;
  periodFrom: string;
  setPeriodFrom: (val: string) => void;
  periodTo: string;
  setPeriodTo: (val: string) => void;
  lines: DraftExpenseLine[];
  setLines: React.Dispatch<React.SetStateAction<DraftExpenseLine[]>>;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [previewReceipt, setPreviewReceipt] = useState<ExpenseReceiptItem | null>(null);

  const effectiveEmployeeId = targetEmployeeId || data.actorEmployeeId || null;
  const effectiveEmployee = data.masters.employees.find((e) => e.id === effectiveEmployeeId);
  const vehicleRates = data.policy.vehicleRates;

  const employeeAdvances = useMemo(
    () =>
      data.advances.filter(
        (a) =>
          (!effectiveEmployeeId || a.employeeId === effectiveEmployeeId) &&
          (a.status === "PAID" || a.status === "APPROVED") &&
          a.remainingAmount > 0
      ),
    [data.advances, effectiveEmployeeId]
  );

  const fieldVisitsForEmp = useMemo(
    () =>
      data.masters.fieldVisits.filter(
        (fv) => !effectiveEmployeeId || fv.employeeId === effectiveEmployeeId
      ),
    [data.masters.fieldVisits, effectiveEmployeeId]
  );

  const fieldVisitGpsMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const fv of data.masters.fieldVisits) {
      if (fv.gpsRefKm && fv.gpsRefKm > 0) map[fv.id] = fv.gpsRefKm;
    }
    return map;
  }, [data.masters.fieldVisits]);

  const existingLines = useMemo(
    () => buildExistingLinesForValidation(data.claims, effectiveEmployeeId, editingClaimId),
    [data.claims, effectiveEmployeeId, editingClaimId]
  );

  const validation = useMemo(
    () =>
      validateExpenseSubmissionDraft({
        title,
        periodFrom,
        periodTo,
        employeeGrade: effectiveEmployee?.grade || "L3",
        lines: lines.map((l) => ({
          lineDate: l.lineDate,
          category: l.category,
          amount: Number(l.amount || 0),
          gstAmount: Number(l.gstAmount || 0),
          vendorName: l.vendorName || null,
          description: l.description,
          paymentMode: l.paymentMode,
          fieldVisitId: l.fieldVisitId || null,
          customerId: l.customerId || null,
          travelAdvanceId: l.travelAdvanceId || null,
          vehicleType: l.vehicleType,
          odometerStart: l.odometerStart ? Number(l.odometerStart) : null,
          odometerEnd: l.odometerEnd ? Number(l.odometerEnd) : null,
          claimedKm: l.claimedKm ? Number(l.claimedKm) : null,
          noReceipt: l.noReceipt,
          noReceiptReason: l.noReceiptReason,
          receipts: l.receipts,
          meta: l.meta,
        })),
        policy: {
          noReceiptLimit: data.policy.noReceiptLimit,
          claimWindowDays: data.policy.claimWindowDays,
          distanceMismatchPercent: data.policy.distanceMismatchPercent,
          categoryRules: data.policy.categoryRules as unknown as Record<string, CategoryPolicyRule>,
        },
        existingLines,
        fieldVisitGpsMap,
      }),
    [
      title,
      periodFrom,
      periodTo,
      effectiveEmployee?.grade,
      lines,
      data.policy,
      existingLines,
      fieldVisitGpsMap,
    ]
  );

  const updateLine = (idx: number, patch: Partial<DraftExpenseLine>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const merged: DraftExpenseLine = {
          ...l,
          ...patch,
          meta: patch.meta ? { ...l.meta, ...patch.meta } : l.meta,
        };

        // If Field Visit changed, auto-populate date & CRM customer if empty
        if (patch.fieldVisitId !== undefined && patch.fieldVisitId) {
          const fv = data.masters.fieldVisits.find((v) => v.id === patch.fieldVisitId);
          if (fv) {
            merged.lineDate = fv.visitDate;
            if (fv.customerId) merged.customerId = fv.customerId;
          }
        }

        // Auto-calc Fuel mileage when odometer or km or vehicleType changes
        if (
          merged.category === "FUEL" &&
          (patch.odometerStart !== undefined ||
            patch.odometerEnd !== undefined ||
            patch.claimedKm !== undefined ||
            patch.vehicleType !== undefined ||
            patch.category !== undefined)
        ) {
          const oS = Number(merged.odometerStart || 0);
          const oE = Number(merged.odometerEnd || 0);
          const km = oE > oS ? oE - oS : Number(merged.claimedKm || 0);
          if (km > 0) {
            const rate = Number(vehicleRates[merged.vehicleType || "TWO_WHEELER"] ?? 4.5);
            merged.claimedKm = String(Math.round(km * 100) / 100);
            merged.amount = String(Math.round(km * rate));
          }
        }
        return merged;
      })
    );
  };

  const updateLineMeta = (idx: number, patch: Partial<ExpenseLineMeta>) => {
    setLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, meta: { ...l.meta, ...patch } } : l))
    );
  };

  const handleUploadFiles = async (idx: number, files: FileList | null, replaceIndex?: number) => {
    if (!files || files.length === 0) return;
    const key = replaceIndex !== undefined ? `${idx}-r-${replaceIndex}` : `${idx}`;
    setUploadingKey(key);
    try {
      const uploaded: ExpenseReceiptItem[] = [];
      for (const file of Array.from(files)) {
        const receipt = await uploadReceiptFile(file, effectiveEmployeeId || undefined);
        uploaded.push(receipt);
      }
      setLines((prev) =>
        prev.map((l, i) => {
          if (i !== idx) return l;
          if (replaceIndex !== undefined && uploaded[0]) {
            const nextReceipts = [...l.receipts];
            nextReceipts[replaceIndex] = uploaded[0];
            return { ...l, receipts: nextReceipts, noReceipt: false };
          }
          return { ...l, receipts: [...l.receipts, ...uploaded], noReceipt: false };
        })
      );
      toast.success(
        replaceIndex !== undefined
          ? `Replaced receipt with "${uploaded[0]?.fileName}".`
          : `Attached ${uploaded.length} receipt file(s).`
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload error");
    } finally {
      setUploadingKey(null);
    }
  };

  const saveOrSubmit = async (submitNow: boolean) => {
    if (!title.trim()) return toast.error("Claim title is required.");
    if (submitNow && !validation.valid) {
      const firstErr =
        validation.headerErrors[0] ||
        validation.lineIssues.find((i) => i.severity === "ERROR")?.message ||
        "Please fix validation errors before submitting.";
      return toast.error(firstErr);
    }

    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_CLAIM",
          id: editingClaimId || undefined,
          employeeId: effectiveEmployeeId || undefined,
          title: title.trim(),
          periodFrom: periodFrom || null,
          periodTo: periodTo || null,
          submit: submitNow,
          lines: lines.map((l) => ({
            lineDate: l.lineDate,
            category: l.category,
            amount: Number(l.amount || 0),
            gstAmount: Number(l.gstAmount || 0),
            vendorName: l.vendorName || null,
            description: l.description || title.trim(),
            paymentMode: l.paymentMode || "PERSONAL_CARD",
            fieldVisitId: l.fieldVisitId || null,
            customerId: l.customerId || null,
            travelAdvanceId: l.travelAdvanceId || null,
            vehicleType: l.category === "FUEL" ? l.vehicleType : null,
            odometerStart: l.category === "FUEL" && l.odometerStart ? Number(l.odometerStart) : null,
            odometerEnd: l.category === "FUEL" && l.odometerEnd ? Number(l.odometerEnd) : null,
            claimedKm: l.category === "FUEL" && l.claimedKm ? Number(l.claimedKm) : null,
            cityTier: l.category === "LODGING" || l.category === "FOOD" ? l.cityTier : null,
            noReceipt: l.noReceipt,
            noReceiptReason: l.noReceiptReason || null,
            meta: l.meta,
            receipts: l.receipts,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed saving claim");
      toast.success(submitNow ? "Expense claim submitted for approval." : "Saved as Draft.");
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error saving claim");
    } finally {
      setSaving(false);
    }
  };

  const runningTotal = lines.reduce((s, l) => s + Number(l.amount || 0), 0);
  const runningGst = lines.reduce((s, l) => s + Number(l.gstAmount || 0), 0);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingClaimId ? "Edit Expense Claim" : "New Multi-Line Expense Claim"}
            </DialogTitle>
            <DialogDescription>
              No-receipt limit: {formatINR(data.policy.noReceiptLimit)} &bull; Claim window:{" "}
              {data.policy.claimWindowDays} days &bull; Mileage: Bike ₹
              {vehicleRates.TWO_WHEELER ?? 4.5}/km, Car ₹{vehicleRates.CAR ?? 10}/km
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Claim Header */}
            <div className="grid gap-3 sm:grid-cols-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="sm:col-span-2">
                <Label className="text-xs">
                  Claim Title <ReqMark />
                </Label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Surat & Bharuch Dealer Tour (Dec 2026)"
                  className="bg-white mt-1"
                />
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Short summary identifying the trip, client visit, or period.
                </p>
              </div>
              <div>
                <Label className="text-xs">Period From</Label>
                <Input
                  type="date"
                  value={periodFrom}
                  onChange={(e) => setPeriodFrom(e.target.value)}
                  className="bg-white mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Period To</Label>
                <Input
                  type="date"
                  value={periodTo}
                  onChange={(e) => setPeriodTo(e.target.value)}
                  className="bg-white mt-1"
                />
              </div>
            </div>

            {/* Live Validation Summary Banner */}
            {(validation.blockingIssuesCount > 0 || validation.warningCount > 0) ? (
              <div className="space-y-1.5">
                {validation.blockingIssuesCount > 0 && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {validation.blockingIssuesCount} required check(s) must be resolved before submission:
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {validation.headerErrors.map((err, i) => (
                        <li key={`he-${i}`}>{err}</li>
                      ))}
                      {validation.lineIssues
                        .filter((i) => i.severity === "ERROR")
                        .slice(0, 5)
                        .map((err, i) => (
                          <li key={`le-${i}`}>{err.message}</li>
                        ))}
                    </ul>
                  </div>
                )}
                {validation.warningCount > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Policy Warnings (will be flagged for approver review):
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {validation.lineIssues
                        .filter((i) => i.severity === "WARN")
                        .map((w, i) => (
                          <li key={`lw-${i}`}>{w.message}</li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                All required fields, receipt rules, and grade policy limits look clean.
              </div>
            )}

            {/* Line Items */}
            {lines.map((line, idx) => {
              const amtNum = Number(line.amount || 0);
              const lineErrors = validation.lineIssues.filter((i) => i.lineIndex === idx);
              const lodgingCalc =
                line.category === "LODGING"
                  ? calculateLodgingBreakdown({
                      checkInDate: line.meta.checkInDate,
                      checkOutDate: line.meta.checkOutDate,
                      totalAmount: amtNum,
                    })
                  : null;
              const gpsRefKm = line.fieldVisitId ? fieldVisitGpsMap[line.fieldVisitId] : undefined;
              const claimedKmNum = Number(line.claimedKm || 0);
              const gpsExceeded =
                gpsRefKm && claimedKmNum > gpsRefKm * (1 + data.policy.distanceMismatchPercent / 100);

              return (
                <div
                  key={idx}
                  className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">
                        Bill / Line Item #{idx + 1}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {EXPENSE_CATEGORY_LABELS[line.category] || line.category}
                      </Badge>
                      {amtNum > 0 && (
                        <span className="font-semibold text-slate-800">{formatINR(amtNum)}</span>
                      )}
                    </div>
                    {lines.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                  </div>

                  {/* Always Required Common Row */}
                  <div className="grid gap-2.5 sm:grid-cols-4">
                    <div>
                      <Label className="text-[11px]">
                        Date <ReqMark />
                      </Label>
                      <Input
                        type="date"
                        value={line.lineDate}
                        max={new Date(Date.now() + 19800000).toISOString().slice(0, 10)}
                        onChange={(e) => updateLine(idx, { lineDate: e.target.value })}
                        className="bg-white mt-0.5 h-8"
                      />
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        Max {data.policy.claimWindowDays}d back; no future date
                      </p>
                    </div>
                    <div>
                      <Label className="text-[11px]">
                        Category <ReqMark />
                      </Label>
                      <Select
                        value={line.category}
                        onChange={(e) => updateLine(idx, { category: e.target.value })}
                        className="bg-white mt-0.5 h-8"
                      >
                        {Object.keys(data.policy.categoryRules).map((k) => (
                          <option key={k} value={k}>
                            {EXPENSE_CATEGORY_LABELS[k] || k}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label className="text-[11px]">
                        Amount (₹) <ReqMark />
                      </Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.amount}
                        readOnly={line.category === "FUEL" && Number(line.claimedKm || 0) > 0}
                        onChange={(e) => updateLine(idx, { amount: e.target.value })}
                        placeholder="0.00"
                        className="bg-white mt-0.5 h-8"
                      />
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {line.category === "FUEL"
                          ? "Auto-calculated: km × per-km rate"
                          : "Rupees (up to 2 decimals)"}
                      </p>
                    </div>
                    <div>
                      <Label className="text-[11px]">GST Amt (Optional)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.gstAmount}
                        onChange={(e) => updateLine(idx, { gstAmount: e.target.value })}
                        className="bg-white mt-0.5 h-8"
                      />
                    </div>
                  </div>

                  {/* Vendor, Payment Mode, Description */}
                  <div className="grid gap-2.5 sm:grid-cols-4">
                    <div>
                      <Label className="text-[11px]">Vendor / Merchant Name</Label>
                      <Input
                        value={line.vendorName}
                        onChange={(e) => updateLine(idx, { vendorName: e.target.value })}
                        placeholder="HPCL / Hotel / IRCTC..."
                        className="bg-white mt-0.5 h-8"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px]">
                        Payment Mode <ReqMark />
                      </Label>
                      <Select
                        value={line.paymentMode}
                        onChange={(e) => updateLine(idx, { paymentMode: e.target.value })}
                        className="bg-white mt-0.5 h-8"
                      >
                        {PAYMENT_MODE_OPTIONS.map((pm) => (
                          <option key={pm.value} value={pm.value}>
                            {pm.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="sm:col-span-2">
                      <Label className="text-[11px]">
                        Description (One line, optional)
                      </Label>
                      <Input
                        value={line.description}
                        onChange={(e) => updateLine(idx, { description: e.target.value })}
                        placeholder="Brief business purpose for this bill (optional)..."
                        className="bg-white mt-0.5 h-8"
                      />
                    </div>
                  </div>

                  {/* Optional Links Row: Field Visit, CRM Customer, Travel Advance */}
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <div>
                      <Label className="text-[11px]">Linked Field Visit (Optional)</Label>
                      <Select
                        value={line.fieldVisitId}
                        onChange={(e) => updateLine(idx, { fieldVisitId: e.target.value })}
                        className="bg-white mt-0.5 h-8"
                      >
                        <option value="">None</option>
                        {fieldVisitsForEmp.map((fv) => (
                          <option key={fv.id} value={fv.id}>
                            {fv.visitDate} — {fv.customerName}
                            {fv.gpsRefKm ? ` (~${fv.gpsRefKm} km)` : ""}
                          </option>
                        ))}
                      </Select>
                    </div>

                    {line.category !== "CLIENT_MEETING" && line.category !== "SAMPLE_MATERIAL" && (
                      <SearchableCustomerSelect
                        customers={data.masters.customers}
                        value={line.customerId}
                        onChange={(id) => updateLine(idx, { customerId: id })}
                        label="CRM Customer (Optional)"
                      />
                    )}

                    <div>
                      <Label className="text-[11px]">Linked Travel Advance (Optional)</Label>
                      <Select
                        value={line.travelAdvanceId}
                        onChange={(e) => updateLine(idx, { travelAdvanceId: e.target.value })}
                        className="bg-white mt-0.5 h-8"
                      >
                        <option value="">None</option>
                        {employeeAdvances.map((adv) => (
                          <option key={adv.id} value={adv.id}>
                            {adv.advanceNumber} — {formatINR(adv.remainingAmount)} open ({adv.purpose})
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  {/* Category-Conditional Fields */}
                  {line.category === "FUEL" && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-amber-900 flex items-center gap-1.5">
                          <Car className="h-3.5 w-3.5" /> Fuel &amp; Vehicle Travel Details
                        </span>
                        {gpsRefKm && (
                          <span
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                              gpsExceeded
                                ? "bg-amber-200 text-amber-950"
                                : "bg-teal-100 text-teal-800"
                            }`}
                          >
                            <MapPin className="h-3 w-3" />
                            Estimated distance ~{gpsRefKm} km round-trip
                            {gpsExceeded ? " (Claimed >30% higher!)" : ""}
                          </span>
                        )}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <div>
                          <Label className="text-[11px]">
                            Vehicle Type <ReqMark />
                          </Label>
                          <Select
                            value={line.vehicleType}
                            onChange={(e) => updateLine(idx, { vehicleType: e.target.value })}
                            className="bg-white mt-0.5 h-8"
                          >
                            <option value="TWO_WHEELER">
                              Bike (₹{vehicleRates.TWO_WHEELER ?? 4.5}/km)
                            </option>
                            <option value="CAR">Car (₹{vehicleRates.CAR ?? 10}/km)</option>
                          </Select>
                        </div>
                        <div>
                          <Label className="text-[11px]">Start Place</Label>
                          <Input
                            value={line.meta.startPlace || ""}
                            onChange={(e) => updateLineMeta(idx, { startPlace: e.target.value })}
                            placeholder="Plant / Office"
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">End Place</Label>
                          <Input
                            value={line.meta.endPlace || ""}
                            onChange={(e) => updateLineMeta(idx, { endPlace: e.target.value })}
                            placeholder="Client site"
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <div>
                          <Label className="text-[11px]">Start Odometer</Label>
                          <Input
                            type="number"
                            value={line.odometerStart}
                            onChange={(e) => updateLine(idx, { odometerStart: e.target.value })}
                            placeholder="Optional if places given"
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">End Odometer</Label>
                          <Input
                            type="number"
                            value={line.odometerEnd}
                            onChange={(e) => updateLine(idx, { odometerEnd: e.target.value })}
                            placeholder="Must exceed start"
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">
                            Distance (km) <ReqMark />
                          </Label>
                          <Input
                            type="number"
                            step="0.1"
                            value={line.claimedKm}
                            onChange={(e) => updateLine(idx, { claimedKm: e.target.value })}
                            placeholder="e.g., 42"
                            className="bg-white mt-0.5 h-8"
                          />
                          <p className="text-[10px] text-amber-800 mt-0.5">
                            Enter start &amp; end odometer OR start/end place + km.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {line.category === "TRAVEL" && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 grid gap-2 sm:grid-cols-4">
                      <div>
                        <Label className="text-[11px]">Mode</Label>
                        <Select
                          value={line.meta.travelMode || "TRAIN"}
                          onChange={(e) => updateLineMeta(idx, { travelMode: e.target.value })}
                          className="bg-white mt-0.5 h-8"
                        >
                          <option value="BUS">Bus</option>
                          <option value="TRAIN">Train</option>
                          <option value="TAXI">Taxi / Cab</option>
                          <option value="FLIGHT">Flight</option>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-[11px]">
                          From <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.from || ""}
                          onChange={(e) => updateLineMeta(idx, { from: e.target.value })}
                          placeholder="Ahmedabad"
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px]">
                          To <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.to || ""}
                          onChange={(e) => updateLineMeta(idx, { to: e.target.value })}
                          placeholder="Surat"
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px]">
                          Ticket / Booking Ref <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.bookingRef || ""}
                          onChange={(e) => updateLineMeta(idx, { bookingRef: e.target.value })}
                          placeholder="PNR / Booking ID"
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                    </div>
                  )}

                  {line.category === "LODGING" && (
                    <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 space-y-2">
                      <div className="grid gap-2 sm:grid-cols-3">
                        <div>
                          <Label className="text-[11px]">
                            Hotel Name <ReqMark />
                          </Label>
                          <Input
                            value={line.meta.hotelName || ""}
                            onChange={(e) => updateLineMeta(idx, { hotelName: e.target.value })}
                            placeholder="Hotel Grand..."
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">
                            City <ReqMark />
                          </Label>
                          <Input
                            value={line.meta.city || ""}
                            onChange={(e) => updateLineMeta(idx, { city: e.target.value })}
                            placeholder="Mumbai / Surat..."
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">City Tier</Label>
                          <Select
                            value={line.cityTier}
                            onChange={(e) => updateLine(idx, { cityTier: e.target.value })}
                            className="bg-white mt-0.5 h-8"
                          >
                            {Object.entries(data.policy.cityTierRates).map(([k, info]) => (
                              <option key={k} value={k}>
                                {info.label} (Max ₹{info.lodgingMax})
                              </option>
                            ))}
                          </Select>
                        </div>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-4 items-end">
                        <div>
                          <Label className="text-[11px]">
                            Check-in Date <ReqMark />
                          </Label>
                          <Input
                            type="date"
                            value={line.meta.checkInDate || ""}
                            onChange={(e) => updateLineMeta(idx, { checkInDate: e.target.value })}
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">
                            Check-out Date <ReqMark />
                          </Label>
                          <Input
                            type="date"
                            value={line.meta.checkOutDate || ""}
                            onChange={(e) => updateLineMeta(idx, { checkOutDate: e.target.value })}
                            className="bg-white mt-0.5 h-8"
                          />
                        </div>
                        <div className="rounded bg-white border border-indigo-200 px-2.5 py-1.5">
                          <div className="text-[10px] text-slate-500">Nights</div>
                          <div className="font-semibold text-indigo-900">
                            {lodgingCalc?.validDates ? `${lodgingCalc.nights} night(s)` : "—"}
                          </div>
                        </div>
                        <div className="rounded bg-white border border-indigo-200 px-2.5 py-1.5">
                          <div className="text-[10px] text-slate-500">Per-Night Rate (Auto)</div>
                          <div className="font-semibold text-indigo-900">
                            {lodgingCalc?.validDates && lodgingCalc.perNightAmount > 0
                              ? `${formatINR(lodgingCalc.perNightAmount)}/night`
                              : "—"}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {line.category === "FOOD" && (
                    <div className="rounded-lg border border-orange-200 bg-orange-50/70 p-3 grid gap-2 sm:grid-cols-3">
                      <div>
                        <Label className="text-[11px]">
                          Number of People <ReqMark />
                        </Label>
                        <Input
                          type="number"
                          min="1"
                          value={line.meta.peopleCount ?? ""}
                          onChange={(e) =>
                            updateLineMeta(idx, { peopleCount: Number(e.target.value || 0) })
                          }
                          placeholder="e.g., 2"
                          className="bg-white mt-0.5 h-8"
                        />
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          Include all team/client attendees covered on this meal bill.
                        </p>
                      </div>
                    </div>
                  )}

                  {line.category === "CLIENT_MEETING" && (
                    <div className="rounded-lg border border-purple-200 bg-purple-50/70 p-3 grid gap-2 sm:grid-cols-3">
                      <SearchableCustomerSelect
                        customers={data.masters.customers}
                        value={line.customerId}
                        onChange={(id) => updateLine(idx, { customerId: id })}
                        required
                        label="Customer"
                        helpText="Search and select the client met."
                      />
                      <div>
                        <Label className="text-[11px]">
                          Meeting Purpose <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.purpose || ""}
                          onChange={(e) => updateLineMeta(idx, { purpose: e.target.value })}
                          placeholder="Annual rate contract renewal..."
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px]">
                          Attendees <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.attendees || ""}
                          onChange={(e) => updateLineMeta(idx, { attendees: e.target.value })}
                          placeholder="Names & designations"
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                    </div>
                  )}

                  {line.category === "COURIER_POSTAGE" && (
                    <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3 grid gap-2 sm:grid-cols-2">
                      <div>
                        <Label className="text-[11px]">
                          Destination <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.destination || ""}
                          onChange={(e) => updateLineMeta(idx, { destination: e.target.value })}
                          placeholder="City / Client site"
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px]">
                          Consignment / Docket Number <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.consignmentNumber || ""}
                          onChange={(e) =>
                            updateLineMeta(idx, { consignmentNumber: e.target.value })
                          }
                          placeholder="AWB / Tracking #"
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                    </div>
                  )}

                  {line.category === "SAMPLE_MATERIAL" && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 grid gap-2 sm:grid-cols-2">
                      <SearchableCustomerSelect
                        customers={data.masters.customers}
                        value={line.customerId}
                        onChange={(id) => updateLine(idx, { customerId: id })}
                        required
                        label="Customer"
                      />
                      <div>
                        <Label className="text-[11px]">
                          Product / Sample Given <ReqMark />
                        </Label>
                        <Input
                          value={line.meta.product || ""}
                          onChange={(e) => updateLineMeta(idx, { product: e.target.value })}
                          placeholder="e.g., Tile Adhesive 20kg Demo Kit"
                          className="bg-white mt-0.5 h-8"
                        />
                      </div>
                    </div>
                  )}

                  {line.category === "PARKING_TOLL" && (
                    <div className="rounded-lg border border-slate-200 bg-white p-3">
                      <Label className="text-[11px]">
                        Route or Location <ReqMark />
                      </Label>
                      <Input
                        value={line.meta.routeOrLocation || ""}
                        onChange={(e) => updateLineMeta(idx, { routeOrLocation: e.target.value })}
                        placeholder="e.g., Ahmedabad – Vadodara NE1 Toll Plaza"
                        className="mt-0.5 h-8"
                      />
                    </div>
                  )}

                  {line.category === "OTHER" && (
                    <div className="rounded-lg border border-slate-300 bg-white p-3 space-y-1">
                      <Label className="text-[11px]">
                        Detailed Explanation (min 10 characters) <ReqMark />
                      </Label>
                      <Input
                        value={line.meta.explanation || ""}
                        onChange={(e) => updateLineMeta(idx, { explanation: e.target.value })}
                        placeholder="Explain business necessity for this miscellaneous expense..."
                        className="h-8"
                      />
                      <p className="text-[10px] text-slate-500">
                        {(line.meta.explanation || "").trim().length}/10 minimum characters
                      </p>
                    </div>
                  )}

                  {/* Receipts Section */}
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <Label className="text-[11px]">
                          Receipts (JPG, PNG, PDF &bull; Max 5 MB)
                          {amtNum > data.policy.noReceiptLimit && <ReqMark />}
                        </Label>
                        <p className="text-[10px] text-slate-500">
                          Mandatory above {formatINR(data.policy.noReceiptLimit)}. Duplicate receipts
                          across claims are blocked. Large photos auto-compress before upload.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs hover:bg-slate-50">
                          <Upload className="h-3.5 w-3.5" />
                          <span>
                            {uploadingKey === `${idx}` ? "Uploading..." : "Upload File(s)"}
                          </span>
                          <input
                            type="file"
                            multiple
                            accept="image/*,.pdf"
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadFiles(idx, e.target.files);
                              e.currentTarget.value = "";
                            }}
                          />
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100">
                          <Camera className="h-3.5 w-3.5" />
                          <span>Take Photo</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadFiles(idx, e.target.files);
                              e.currentTarget.value = "";
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    {line.receipts.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {line.receipts.map((r, ri) => (
                          <div
                            key={`${r.fileHash}-${ri}`}
                            className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]"
                          >
                            <FileText className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                            <span className="truncate max-w-36 font-medium text-slate-800">
                              {r.fileName}
                            </span>
                            <button
                              type="button"
                              onClick={() => setPreviewReceipt(r)}
                              className="text-blue-600 hover:underline inline-flex items-center gap-0.5"
                              title="Preview"
                            >
                              <Eye className="h-3 w-3" /> Preview
                            </button>
                            <label
                              className="cursor-pointer text-slate-600 hover:text-slate-900 inline-flex items-center gap-0.5"
                              title="Replace file"
                            >
                              <RefreshCw className="h-3 w-3" /> Replace
                              <input
                                type="file"
                                accept="image/*,.pdf"
                                className="hidden"
                                onChange={(e) => {
                                  void handleUploadFiles(idx, e.target.files, ri);
                                  e.currentTarget.value = "";
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                updateLine(idx, {
                                  receipts: line.receipts.filter((_, rIdx) => rIdx !== ri),
                                })
                              }
                              className="text-rose-600 hover:text-rose-800"
                              title="Remove"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Below no-receipt limit toggle */}
                    {line.receipts.length === 0 && amtNum <= data.policy.noReceiptLimit && (
                      <div className="rounded bg-slate-50 border border-slate-200 p-2 space-y-1.5">
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={line.noReceipt}
                            onChange={(e) => updateLine(idx, { noReceipt: e.target.checked })}
                            className="rounded border-slate-300"
                          />
                          No receipt available (permitted up to{" "}
                          {formatINR(data.policy.noReceiptLimit)})
                        </label>
                        {line.noReceipt && (
                          <div>
                            <Label className="text-[11px]">
                              Reason for No Receipt <ReqMark />
                            </Label>
                            <Input
                              value={line.noReceiptReason}
                              onChange={(e) =>
                                updateLine(idx, { noReceiptReason: e.target.value })
                              }
                              placeholder="e.g., Auto rickshaw / roadside tea stall — no printed bill"
                              className="bg-white mt-0.5 h-8"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Per-Line Inline Validation Messages */}
                  {lineErrors.length > 0 && (
                    <div className="space-y-1">
                      {lineErrors.map((err, ei) => (
                        <div
                          key={ei}
                          className={`text-[11px] flex items-center gap-1.5 ${
                            err.severity === "ERROR" ? "text-rose-700" : "text-amber-700"
                          }`}
                        >
                          {err.severity === "ERROR" ? (
                            <AlertCircle className="h-3 w-3 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                          )}
                          <span>{err.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setLines([...lines, emptyDraftLine()])}
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Another Bill / Line
              </Button>
              <div className="text-right">
                <div className="text-sm font-bold text-slate-900">
                  Claim Total: {formatINR(runningTotal)}
                </div>
                {runningGst > 0 && (
                  <div className="text-[11px] text-slate-500">
                    Includes GST: {formatINR(runningGst)}
                  </div>
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={() => void saveOrSubmit(false)}
              disabled={saving || !title.trim()}
            >
              Save Draft
            </Button>
            <Button
              onClick={() => void saveOrSubmit(true)}
              disabled={saving || !validation.valid}
            >
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Submit for Approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receipt Preview Modal */}
      <Dialog open={Boolean(previewReceipt)} onOpenChange={(o) => !o && setPreviewReceipt(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-sm truncate">{previewReceipt?.fileName}</DialogTitle>
          </DialogHeader>
          {previewReceipt && (
            <div className="space-y-3">
              {previewReceipt.mimeType?.includes("pdf") ||
              previewReceipt.fileName.toLowerCase().endsWith(".pdf") ? (
                <iframe
                  src={previewReceipt.url}
                  title={previewReceipt.fileName}
                  className="w-full h-[65vh] rounded border border-slate-200"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewReceipt.url}
                  alt={previewReceipt.fileName}
                  className="max-h-[65vh] w-auto mx-auto rounded border border-slate-200 object-contain"
                />
              )}
              <div className="flex justify-end">
                <a
                  href={previewReceipt.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-medium text-blue-600 hover:underline"
                >
                  Open in new tab
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
