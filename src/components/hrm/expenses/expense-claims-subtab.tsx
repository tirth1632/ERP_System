"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Camera,
  Car,
  Download,
  Edit2,
  Loader2,
  MapPin,
  Plus,
  Send,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  ExpenseClaimItem,
  ExpenseReceiptItem,
  ExpenseWorkspacePayload,
} from "@/components/hrm/expenses/expense-types";

interface DraftLine {
  lineDate: string;
  category: string;
  amount: string;
  gstAmount: string;
  vendorName: string;
  description: string;
  paymentMode: string;
  fieldVisitId: string;
  customerId: string;
  vehicleType: string;
  odometerStart: string;
  odometerEnd: string;
  claimedKm: string;
  cityTier: string;
  receipts: ExpenseReceiptItem[];
}

const emptyLine = (overrides?: Partial<DraftLine>): DraftLine => ({
  lineDate: new Date().toISOString().slice(0, 10),
  category: "TRAVEL",
  amount: "",
  gstAmount: "0",
  vendorName: "",
  description: "",
  paymentMode: "PERSONAL_CARD",
  fieldVisitId: "",
  customerId: "",
  vehicleType: "CAR",
  odometerStart: "",
  odometerEnd: "",
  claimedKm: "",
  cityTier: "TIER_2",
  receipts: [],
  ...overrides,
});

export const CLAIM_STATUS_BADGE: Record<string, "secondary" | "warning" | "info" | "success" | "destructive"> = {
  DRAFT: "secondary",
  PENDING_MANAGER: "warning",
  PENDING_ACCOUNTS: "info",
  PENDING_HR: "info",
  SENT_BACK: "warning",
  APPROVED: "success",
  PAID: "success",
  REJECTED: "destructive",
  WITHDRAWN: "secondary",
};

export function ClaimsSubtab({
  data,
  preselectedVisitId,
  onClearPreselectedVisit,
  onReload,
}: {
  data: ExpenseWorkspacePayload;
  preselectedVisitId?: string;
  onClearPreselectedVisit?: () => void;
  onReload: () => void;
}) {
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingClaimId, setEditingClaimId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);
  const [saving, setSaving] = useState(false);
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);

  // Mobile Quick Add state
  const [quickDate, setQuickDate] = useState(new Date().toISOString().slice(0, 10));
  const [quickCat, setQuickCat] = useState("FOOD");
  const [quickAmt, setQuickAmt] = useState("");
  const [quickVendor, setQuickVendor] = useState("");
  const [quickDesc, setQuickDesc] = useState("");

  useEffect(() => {
    if (preselectedVisitId) {
      const fv = data.masters.fieldVisits.find((v) => v.id === preselectedVisitId);
      setEditingClaimId(null);
      setTitle(fv ? `Field Visit Expense — ${fv.customerName}` : "Field Visit Expense");
      setLines([
        emptyLine({
          lineDate: fv?.visitDate || new Date().toISOString().slice(0, 10),
          category: "FUEL",
          fieldVisitId: preselectedVisitId,
          customerId: fv?.customerId || "",
          description: fv ? `Travel / fuel for visit to ${fv.customerName}` : "Field visit fuel",
        }),
      ]);
      setBuilderOpen(true);
    }
  }, [preselectedVisitId, data.masters.fieldVisits]);

  const vehicleRates = data.policy.vehicleRates;

  const updateLine = (idx: number, patch: Partial<DraftLine>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const merged = { ...l, ...patch };
        // Auto-calc Fuel/Travel mileage when vehicleType + odometer/km entered
        if ((merged.category === "FUEL" || merged.category === "TRAVEL") && (patch.odometerStart !== undefined || patch.odometerEnd !== undefined || patch.claimedKm !== undefined || patch.vehicleType !== undefined)) {
          const oS = Number(merged.odometerStart || 0);
          const oE = Number(merged.odometerEnd || 0);
          const km = oE > oS ? oE - oS : Number(merged.claimedKm || 0);
          if (km > 0) {
            const rate = Number(vehicleRates[merged.vehicleType || "CAR"] ?? 10);
            merged.claimedKm = String(km);
            merged.amount = String(Math.round(km * rate));
          }
        }
        return merged;
      })
    );
  };

  const uploadReceipt = async (idx: number, file: File | null) => {
    if (!file) return;
    setUploadingIdx(idx);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/hrm/expenses/upload", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Upload failed");
      updateLine(idx, { receipts: [...lines[idx].receipts, json.receipt] });
      toast.success(`Receipt "${file.name}" attached.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload error");
    } finally {
      setUploadingIdx(null);
    }
  };

  const submitClaim = async (submitNow: boolean) => {
    if (!title.trim()) return toast.error("Enter a claim title.");
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_CLAIM",
          id: editingClaimId || undefined,
          title,
          submit: submitNow,
          lines: lines.map((l) => ({
            lineDate: l.lineDate,
            category: l.category,
            amount: Number(l.amount || 0),
            gstAmount: Number(l.gstAmount || 0),
            vendorName: l.vendorName || null,
            description: l.description || title,
            paymentMode: l.paymentMode,
            fieldVisitId: l.fieldVisitId || null,
            customerId: l.customerId || null,
            vehicleType: l.category === "FUEL" || l.category === "TRAVEL" ? l.vehicleType : null,
            odometerStart: l.odometerStart ? Number(l.odometerStart) : null,
            odometerEnd: l.odometerEnd ? Number(l.odometerEnd) : null,
            claimedKm: l.claimedKm ? Number(l.claimedKm) : null,
            cityTier: l.category === "LODGING" || l.category === "FOOD" ? l.cityTier : null,
            receipts: l.receipts,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed saving claim");
      toast.success(submitNow ? "Expense claim submitted for approval." : "Saved as Draft.");
      setBuilderOpen(false);
      setEditingClaimId(null);
      onClearPreselectedVisit?.();
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const quickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAmt || !quickDesc.trim()) return toast.error("Amount and description required.");
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_CLAIM",
          title: quickDesc.trim(),
          submit: true,
          lines: [
            {
              lineDate: quickDate,
              category: quickCat,
              amount: Number(quickAmt),
              vendorName: quickVendor || null,
              description: quickDesc.trim(),
              paymentMode: "UPI",
              receipts: [],
            },
          ],
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Quick submit failed");
      toast.success("Quick expense submitted!");
      setQuickAmt("");
      setQuickVendor("");
      setQuickDesc("");
      onReload();
    } catch (e2) {
      toast.error(e2 instanceof Error ? e2.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const withdrawClaim = async (c: ExpenseClaimItem) => {
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REVIEW_CLAIM", claimId: c.id, decision: "WITHDRAW" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Cannot withdraw");
      toast.success("Claim withdrawn.");
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    }
  };

  const openEditClaim = (c: ExpenseClaimItem) => {
    setEditingClaimId(c.id);
    setTitle(c.title);
    setLines(
      c.lines.length > 0
        ? c.lines.map((l) => ({
            lineDate: l.lineDate,
            category: l.category,
            amount: String(l.amount),
            gstAmount: String(l.gstAmount),
            vendorName: l.vendorName || "",
            description: l.description,
            paymentMode: l.paymentMode,
            fieldVisitId: l.fieldVisitId || "",
            customerId: l.customerId || "",
            vehicleType: l.vehicleType || "CAR",
            odometerStart: l.odometerStart !== null ? String(l.odometerStart) : "",
            odometerEnd: l.odometerEnd !== null ? String(l.odometerEnd) : "",
            claimedKm: l.claimedKm !== null ? String(l.claimedKm) : "",
            cityTier: l.cityTier || "TIER_2",
            receipts: l.receipts,
          }))
        : [emptyLine({ lineDate: c.expenseDate, category: c.category, amount: String(c.amount), description: c.description })]
    );
    setBuilderOpen(true);
  };

  const totalDraft = lines.reduce((s, l) => s + Number(l.amount || 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Quick Add Mobile-First Card */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="text-base">Quick Add Expense (Mobile &amp; Field Ready)</CardTitle>
              <CardDescription>Fast single-item submission, or launch full Multi-Line Claim Builder with receipts &amp; mileage.</CardDescription>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setEditingClaimId(null);
                setTitle("");
                setLines([emptyLine()]);
                setBuilderOpen(true);
              }}
            >
              <Plus className="mr-1.5 h-4 w-4" /> Full Multi-Line Claim
            </Button>
          </CardHeader>
          <CardContent>
            <form onSubmit={quickAddSubmit} className="grid gap-2.5 sm:grid-cols-5 items-end">
              <div><Label className="text-xs">Date</Label><Input type="date" value={quickDate} onChange={(e) => setQuickDate(e.target.value)} /></div>
              <div>
                <Label className="text-xs">Category</Label>
                <Select value={quickCat} onChange={(e) => setQuickCat(e.target.value)}>
                  {Object.keys(data.policy.categoryRules).map((k) => <option key={k} value={k}>{k}</option>)}
                </Select>
              </div>
              <div><Label className="text-xs">Amount (INR)</Label><Input type="number" value={quickAmt} onChange={(e) => setQuickAmt(e.target.value)} placeholder="450" /></div>
              <div><Label className="text-xs">Vendor / Note</Label><Input value={quickDesc} onChange={(e) => setQuickDesc(e.target.value)} placeholder="Client lunch / toll..." /></div>
              <Button type="submit" disabled={saving}><Send className="mr-1.5 h-3.5 w-3.5" /> Submit</Button>
            </form>
          </CardContent>
        </Card>

        {/* Field Visits Direct Trigger */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5"><MapPin className="h-4 w-4 text-teal-600" /> Add Expense to Field Visit</CardTitle>
            <CardDescription>Auto-links visit date, CRM customer &amp; GPS reference km.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5 max-h-32 overflow-y-auto text-xs">
            {data.masters.fieldVisits.length === 0 ? (
              <p className="text-slate-500">No recent field visits logged.</p>
            ) : data.masters.fieldVisits.slice(0, 5).map((fv) => (
              <div key={fv.id} className="flex items-center justify-between border-b pb-1">
                <span className="truncate pr-2">{fv.visitDate} &bull; {fv.customerName}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 text-[11px]"
                  onClick={() => {
                    setEditingClaimId(null);
                    setTitle(`Visit Expense — ${fv.customerName}`);
                    setLines([emptyLine({ lineDate: fv.visitDate, category: "FUEL", fieldVisitId: fv.id, customerId: fv.customerId || "", description: `Fuel / visit expenses for ${fv.customerName}` })]);
                    setBuilderOpen(true);
                  }}
                >
                  + Claim
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Expense Claims ({data.claims.length})</CardTitle>
          <CardDescription>Outstanding Advance Balance: <strong>{formatINR(data.myAdvanceOutstanding)}</strong></CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Claim # &amp; Date</TableHead>
                <TableHead>Claimant</TableHead>
                <TableHead>Title &amp; Lines</TableHead>
                <TableHead className="text-right">Claimed / Approved</TableHead>
                <TableHead>Policy Flags</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.claims.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="text-xs">
                    <div className="font-mono font-semibold">{c.claimNumber}</div>
                    <div className="text-slate-500">{c.expenseDate}</div>
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="font-medium">{c.employeeName}</div>
                    <div className="text-slate-500">{c.departmentName} (Grade {c.employeeGrade})</div>
                  </TableCell>
                  <TableCell className="text-xs max-w-xs">
                    <div className="font-medium text-sm">{c.title}</div>
                    <div className="text-slate-500">{c.lines.length} item(s) &bull; {c.category}</div>
                    {c.fieldVisit && <Badge variant="info" className="mt-0.5 text-[10px]">Visit: {c.fieldVisit.customerName}</Badge>}
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    <div className="font-semibold">{formatINR(c.amount)}</div>
                    {c.approvedAmount !== c.amount && <div className="text-amber-700 font-medium">App: {formatINR(c.approvedAmount)}</div>}
                  </TableCell>
                  <TableCell className="text-xs">
                    {c.policyFlags.length === 0 ? (
                      <Badge variant="success">Clean</Badge>
                    ) : (
                      <div className="space-y-0.5">
                        {c.policyFlags.slice(0, 2).map((f, fi) => (
                          <Badge key={fi} variant={f.severity === "BLOCK" ? "destructive" : f.severity === "WARN" ? "warning" : "secondary"} className="mr-1">
                            {f.code}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs space-y-0.5">
                    <Badge variant={CLAIM_STATUS_BADGE[c.status] || "secondary"}>{c.status}</Badge>
                    {c.payoutRef && <div className="text-[10px] text-slate-500">Ref: {c.payoutRef}</div>}
                  </TableCell>
                  <TableCell className="text-right space-x-1 whitespace-nowrap">
                    {(c.status === "DRAFT" || c.status === "PENDING_MANAGER" || c.status === "SENT_BACK") && c.employeeId === data.actorEmployeeId && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => openEditClaim(c)}><Edit2 className="h-3.5 w-3.5" /></Button>
                        <Button size="sm" variant="outline" onClick={() => withdrawClaim(c)}><XCircle className="h-3.5 w-3.5 text-rose-600" /></Button>
                      </>
                    )}
                    {(c.status === "APPROVED" || c.status === "PAID") && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => window.open(`/api/hrm/expenses/export?type=PAYOUT_STATEMENT_PDF&format=PDF&claimId=${c.id}`, "_blank")}
                      >
                        <Download className="mr-1 h-3.5 w-3.5" /> Statement
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Multi-Line Claim Builder Dialog */}
      <Dialog open={builderOpen} onOpenChange={(o) => { setBuilderOpen(o); if (!o) onClearPreselectedVisit?.(); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingClaimId ? "Edit Expense Claim" : "New Multi-Line Expense Claim"}</DialogTitle>
            <DialogDescription>
              No-receipt limit: {formatINR(data.policy.noReceiptLimit)} &bull; Claim window: {data.policy.claimWindowDays} days &bull; Vehicle rates: Two-Wheeler ₹{vehicleRates.TWO_WHEELER ?? 4.5}/km, Car ₹{vehicleRates.CAR ?? 10}/km
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div><Label>Claim Title</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g., Surat & Bharuch Dealer Tour (Dec 2026)" /></div>

            {lines.map((line, idx) => (
              <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Line Item #{idx + 1}</span>
                  {lines.length > 1 && (
                    <Button size="sm" variant="ghost" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    </Button>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-4">
                  <div><Label className="text-[11px]">Date</Label><Input type="date" value={line.lineDate} onChange={(e) => updateLine(idx, { lineDate: e.target.value })} /></div>
                  <div>
                    <Label className="text-[11px]">Category</Label>
                    <Select value={line.category} onChange={(e) => updateLine(idx, { category: e.target.value })}>
                      {Object.keys(data.policy.categoryRules).map((k) => <option key={k} value={k}>{k}</option>)}
                    </Select>
                  </div>
                  <div><Label className="text-[11px]">Vendor / Merchant</Label><Input value={line.vendorName} onChange={(e) => updateLine(idx, { vendorName: e.target.value })} placeholder="HPCL / Hotel..." /></div>
                  <div><Label className="text-[11px]">Amount (INR)</Label><Input type="number" value={line.amount} onChange={(e) => updateLine(idx, { amount: e.target.value })} /></div>
                </div>

                {(line.category === "FUEL" || line.category === "TRAVEL") && (
                  <div className="grid gap-2 sm:grid-cols-4 rounded bg-amber-50/70 p-2 border border-amber-200">
                    <div>
                      <Label className="text-[11px] flex items-center gap-1"><Car className="h-3 w-3" /> Vehicle</Label>
                      <Select value={line.vehicleType} onChange={(e) => updateLine(idx, { vehicleType: e.target.value })}>
                        <option value="TWO_WHEELER">Two-Wheeler (₹{vehicleRates.TWO_WHEELER ?? 4.5}/km)</option>
                        <option value="CAR">Car (₹{vehicleRates.CAR ?? 10}/km)</option>
                        <option value="COMMERCIAL">Commercial (₹{vehicleRates.COMMERCIAL ?? 14}/km)</option>
                      </Select>
                    </div>
                    <div><Label className="text-[11px]">Odometer Start</Label><Input type="number" value={line.odometerStart} onChange={(e) => updateLine(idx, { odometerStart: e.target.value })} /></div>
                    <div><Label className="text-[11px]">Odometer End</Label><Input type="number" value={line.odometerEnd} onChange={(e) => updateLine(idx, { odometerEnd: e.target.value })} /></div>
                    <div><Label className="text-[11px]">Distance (km)</Label><Input type="number" value={line.claimedKm} onChange={(e) => updateLine(idx, { claimedKm: e.target.value })} /></div>
                  </div>
                )}

                <div className="grid gap-2 sm:grid-cols-3">
                  <div>
                    <Label className="text-[11px]">Field Visit Link (Optional)</Label>
                    <Select value={line.fieldVisitId} onChange={(e) => updateLine(idx, { fieldVisitId: e.target.value })}>
                      <option value="">None</option>
                      {data.masters.fieldVisits.map((fv) => <option key={fv.id} value={fv.id}>{fv.visitDate} — {fv.customerName}</option>)}
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[11px]">CRM Customer (Optional)</Label>
                    <Select value={line.customerId} onChange={(e) => updateLine(idx, { customerId: e.target.value })}>
                      <option value="">None</option>
                      {data.masters.customers.map((cu) => <option key={cu.id} value={cu.id}>{cu.companyName}</option>)}
                    </Select>
                  </div>
                  <div><Label className="text-[11px]">GST Amt (Optional)</Label><Input type="number" value={line.gstAmount} onChange={(e) => updateLine(idx, { gstAmount: e.target.value })} /></div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 items-end">
                  <div><Label className="text-[11px]">Description</Label><Input value={line.description} onChange={(e) => updateLine(idx, { description: e.target.value })} placeholder="Expense purpose..." /></div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs hover:bg-slate-50">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{uploadingIdx === idx ? "Uploading..." : "Upload Bill"}</span>
                      <input type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => void uploadReceipt(idx, e.target.files?.[0] ?? null)} />
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs hover:bg-slate-50">
                      <Camera className="h-3.5 w-3.5" />
                      <span>Camera</span>
                      <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void uploadReceipt(idx, e.target.files?.[0] ?? null)} />
                    </label>
                    {line.receipts.map((r, ri) => (
                      <a key={ri} href={r.url} target="_blank" rel="noreferrer" className="text-[11px] text-blue-600 underline truncate max-w-28">{r.fileName}</a>
                    ))}
                  </div>
                </div>
              </div>
            ))}

            <div className="flex items-center justify-between">
              <Button type="button" size="sm" variant="outline" onClick={() => setLines([...lines, emptyLine()])}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Another Line
              </Button>
              <div className="text-sm font-bold text-slate-900">Claim Total: {formatINR(totalDraft)}</div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBuilderOpen(false)}>Cancel</Button>
            <Button variant="outline" onClick={() => submitClaim(false)} disabled={saving}>Save Draft</Button>
            <Button onClick={() => submitClaim(true)} disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Submit for Approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
