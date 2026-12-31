"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { QuotationStatus } from "@prisma/client";
import { toast } from "sonner";
import {
  CheckCircle2,
  Eye,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  Search,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import { INDIAN_STATES, extractStateCodeFromGstin } from "@/lib/states";
import { buildWhatsAppUrl, renderWhatsAppTemplate } from "@/lib/phone";
import { formatDateIN, formatINR } from "@/lib/utils";
import {
  calculateQuotationTotals,
  QUOTATION_STATUS_META,
} from "@/modules/crm/calculations";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  CrmMastersDTO,
  CrmPermissions,
  CustomerRowDTO,
  LeadRowDTO,
  QuotationDetailDTO,
  QuotationRowDTO,
  QuotePrefillTarget,
} from "@/components/crm/crm-types";

interface DraftItemRow {
  productVariantId: string;
  description: string;
  quantity: number;
  rate: number;
  discountPercent: number;
}

function escapeHtml(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function printQuotationDocument(q: QuotationDetailDTO, company: CrmMastersDTO["company"]) {
  const isIntra = q.supplyType === "INTRA_STATE";
  const rowsHtml = q.items
    .map(
      (item, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(item.description)}</strong><br/><span style="color:#64748b;font-size:11px">SKU: ${escapeHtml(item.sku)} • HSN: ${escapeHtml(item.hsnCode)}</span></td>
        <td style="text-align:right">${item.quantity} ${escapeHtml(item.unit)}</td>
        <td style="text-align:right">${formatINR(item.rate)}</td>
        <td style="text-align:right">${item.discountPercent}%</td>
        <td style="text-align:right">${formatINR(item.taxableAmount)}</td>
        <td style="text-align:right">${item.gstRate}%</td>
        <td style="text-align:right"><strong>${formatINR(item.lineTotal)}</strong></td>
      </tr>`
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(q.quoteNumber)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 28px; font-size: 13px; }
  .top { display: flex; justify-content: space-between; border-bottom: 2px solid #d97706; padding-bottom: 14px; margin-bottom: 16px; }
  h1 { margin: 0 0 4px; font-size: 20px; }
  .muted { color: #475569; font-size: 12px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
  .box { border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th { background: #f8fafc; border-bottom: 1px solid #cbd5e1; padding: 8px 6px; text-align: left; font-size: 11px; text-transform: uppercase; color: #475569; }
  td { border-bottom: 1px solid #e2e8f0; padding: 8px 6px; vertical-align: top; }
  .totals { width: 300px; margin-left: auto; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
  .totals-row { display: flex; justify-content: space-between; padding: 3px 0; }
  .grand { border-top: 1px solid #cbd5e1; margin-top: 6px; padding-top: 6px; font-weight: 700; font-size: 15px; }
  .terms { margin-top: 18px; border-top: 1px solid #e2e8f0; padding-top: 10px; white-space: pre-line; font-size: 11.5px; color: #334155; }
</style>
</head>
<body>
  <div class="top">
    <div>
      <h1>${escapeHtml(company.companyName)}</h1>
      <div class="muted">${escapeHtml(company.tagline)}</div>
      <div class="muted">${escapeHtml([company.addressLine1, company.addressLine2, company.city, company.state, company.pincode].filter(Boolean).join(", "))}</div>
      <div class="muted">GSTIN: ${escapeHtml(company.gstin || "—")} • Phone: ${escapeHtml(company.phone || "—")}</div>
    </div>
    <div style="text-align:right">
      <div style="font-size:18px;font-weight:700;color:#b45309">QUOTATION</div>
      <div><strong>${escapeHtml(q.quoteNumber)}</strong></div>
      <div class="muted">Date: ${formatDateIN(q.quoteDate)}</div>
      <div class="muted">Valid Until: ${formatDateIN(q.validUntil)}</div>
    </div>
  </div>
  <div class="grid">
    <div class="box">
      <div style="font-size:11px;font-weight:700;color:#64748b;margin-bottom:4px">BILL TO</div>
      <div style="font-weight:700">${escapeHtml(q.partyName)}</div>
      <div class="muted">${escapeHtml(q.billingAddress || "")}</div>
      <div class="muted">State: ${escapeHtml(q.partyState)} (${escapeHtml(q.partyStateCode)})</div>
      <div class="muted">GSTIN: ${escapeHtml(q.partyGstin || "Unregistered")}</div>
    </div>
    <div class="box">
      <div style="font-size:11px;font-weight:700;color:#64748b;margin-bottom:4px">TAX &amp; SUPPLY DETAILS</div>
      <div>Supply Type: <strong>${isIntra ? "Intra-State (CGST + SGST)" : "Inter-State (IGST)"}</strong></div>
      <div class="muted">Place of Supply: ${escapeHtml(q.partyState)} (${escapeHtml(q.partyStateCode)})</div>
      <div class="muted">Prepared By: ${escapeHtml(q.assignedTo?.name || "Sales Team")}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th><th>Item Description</th><th style="text-align:right">Qty</th>
        <th style="text-align:right">Rate</th><th style="text-align:right">Disc</th>
        <th style="text-align:right">Taxable</th><th style="text-align:right">GST</th>
        <th style="text-align:right">Total</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="totals">
    <div class="totals-row"><span>Subtotal</span><span>${formatINR(q.subtotal)}</span></div>
    ${q.discountTotal > 0 ? `<div class="totals-row"><span>Discount</span><span>-${formatINR(q.discountTotal)}</span></div>` : ""}
    <div class="totals-row"><span>Taxable Amount</span><span>${formatINR(q.taxableAmount)}</span></div>
    ${
      isIntra
        ? `<div class="totals-row"><span>CGST</span><span>${formatINR(q.cgstTotal)}</span></div>
           <div class="totals-row"><span>SGST</span><span>${formatINR(q.sgstTotal)}</span></div>`
        : `<div class="totals-row"><span>IGST</span><span>${formatINR(q.igstTotal)}</span></div>`
    }
    <div class="totals-row grand"><span>Grand Total</span><span>${formatINR(q.grandTotal)}</span></div>
  </div>
  ${q.termsAndConditions ? `<div class="terms"><strong>Terms &amp; Conditions</strong><br/>${escapeHtml(q.termsAndConditions)}</div>` : ""}
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    iframe.remove();
    toast.error("Unable to open print preview");
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  iframe.contentWindow.focus();
  iframe.contentWindow.print();
  setTimeout(() => iframe.remove(), 1500);
}

export function QuotationsTab({
  quotations,
  leads,
  customers,
  masters,
  permissions,
  prefillRequest,
  onQuotationsChange,
  onSyncAll,
}: {
  quotations: QuotationRowDTO[];
  leads: LeadRowDTO[];
  customers: CustomerRowDTO[];
  masters: CrmMastersDTO;
  permissions: CrmPermissions;
  prefillRequest: (QuotePrefillTarget & { seq: number }) | null;
  onQuotationsChange: (next: QuotationRowDTO[]) => void;
  onSyncAll: () => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  const defaultValidDate = () => {
    const d = new Date(Date.now() + 330 * 60_000);
    d.setUTCDate(d.getUTCDate() + 15);
    return d.toISOString().slice(0, 10);
  };

  const firstVariant = masters.variants[0];

  const [form, setForm] = useState({
    linkTarget: "",
    leadId: "",
    customerId: "",
    partyName: "",
    partyGstin: "",
    partyStateCode: masters.company.stateCode || "24",
    billingAddress: "",
    validUntil: defaultValidDate(),
    status: "SENT" as "DRAFT" | "SENT",
    termsAndConditions: masters.company.quoteDefaultTerms,
    notes: "",
    assignedToId: masters.assignees[0]?.id ?? "",
  });

  const [items, setItems] = useState<DraftItemRow[]>(() =>
    firstVariant
      ? [
          {
            productVariantId: firstVariant.id,
            description: firstVariant.displayLabel,
            quantity: 10,
            rate: firstVariant.basePrice,
            discountPercent: 0,
          },
        ]
      : []
  );

  // Preview dialog
  const previewRequest = useRef(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState<QuotationDetailDTO | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  useEffect(() => {
    if (!prefillRequest) return;
    const stateObj =
      INDIAN_STATES.find((s) => s.code === prefillRequest.partyStateCode) ??
      INDIAN_STATES.find(
        (s) => s.name.toLowerCase() === (prefillRequest.partyState ?? "").toLowerCase()
      );
    setForm((prev) => ({
      ...prev,
      linkTarget: prefillRequest.customerId
        ? `cust:${prefillRequest.customerId}`
        : prefillRequest.leadId
        ? `lead:${prefillRequest.leadId}`
        : "",
      leadId: prefillRequest.leadId ?? "",
      customerId: prefillRequest.customerId ?? "",
      partyName: prefillRequest.partyName,
      partyGstin: prefillRequest.partyGstin ?? "",
      partyStateCode: stateObj?.code ?? masters.company.stateCode ?? "24",
      billingAddress: prefillRequest.billingAddress ?? "",
      validUntil: defaultValidDate(),
      status: "SENT",
      termsAndConditions: masters.company.quoteDefaultTerms,
      notes: "",
    }));
    if (firstVariant) {
      setItems([
        {
          productVariantId: firstVariant.id,
          description: firstVariant.displayLabel,
          quantity: 10,
          rate: firstVariant.basePrice,
          discountPercent: 0,
        },
      ]);
    }
    setCreateOpen(true);
  }, [prefillRequest, masters.company.stateCode, masters.company.quoteDefaultTerms, firstVariant]);

  const variantMap = useMemo(
    () => new Map(masters.variants.map((v) => [v.id, v])),
    [masters.variants]
  );

  const liveTotals = useMemo(() => {
    return calculateQuotationTotals({
      companyStateCode: masters.company.stateCode || "24",
      partyStateCode: form.partyStateCode || "24",
      items: items.map((item) => {
        const v = variantMap.get(item.productVariantId);
        return {
          quantity: item.quantity,
          rate: item.rate,
          discountPercent: item.discountPercent,
          gstRate: v?.gstRate ?? 18,
        };
      }),
    });
  }, [form.partyStateCode, items, masters.company.stateCode, variantMap]);

  const filteredQuotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return quotations.filter((row) => {
      if (statusFilter !== "ALL" && row.status !== statusFilter) return false;
      if (!q) return true;
      return (
        row.quoteNumber.toLowerCase().includes(q) ||
        row.partyName.toLowerCase().includes(q) ||
        (row.partyGstin ?? "").toLowerCase().includes(q) ||
        row.partyState.toLowerCase().includes(q)
      );
    });
  }, [quotations, search, statusFilter]);

  function handleSelectParty(target: string) {
    if (!target) {
      setForm((prev) => ({
        ...prev, linkTarget: "", leadId: "", customerId: "", partyName: "",
        partyGstin: "", partyStateCode: masters.company.stateCode || "24", billingAddress: "",
      }));
      return;
    }
    if (target.startsWith("cust:")) {
      const cust = customers.find((c) => c.id === target.slice(5));
      if (cust) {
        setForm((prev) => ({
          ...prev,
          linkTarget: target,
          customerId: cust.id,
          leadId: "",
          partyName: cust.companyName,
          partyGstin: cust.gstin ?? "",
          partyStateCode: cust.billingStateCode || masters.company.stateCode || "24",
          billingAddress: [
            cust.billingLine1,
            cust.billingLine2,
            cust.billingCity,
            cust.billingState,
            cust.billingPincode,
          ]
            .filter(Boolean)
            .join(", "),
        }));
      }
    } else if (target.startsWith("lead:")) {
      const lead = leads.find((l) => l.id === target.slice(5));
      if (lead) {
        setForm((prev) => ({
          ...prev,
          linkTarget: target,
          leadId: lead.id,
          customerId: lead.convertedCustomerId ?? "",
          partyName: lead.company || lead.name,
          partyGstin: "",
          partyStateCode: lead.stateCode || masters.company.stateCode || "24",
          billingAddress: [lead.city, lead.state].filter(Boolean).join(", "),
        }));
      }
    }
  }

  function addItemRow() {
    if (!firstVariant) return;
    setItems((prev) => [
      ...prev,
      {
        productVariantId: firstVariant.id,
        description: firstVariant.displayLabel,
        quantity: 10,
        rate: firstVariant.basePrice,
        discountPercent: 0,
      },
    ]);
  }

  function updateItemRow(idx: number, patch: Partial<DraftItemRow>) {
    setItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        if (patch.productVariantId && patch.productVariantId !== row.productVariantId) {
          const v = variantMap.get(patch.productVariantId);
          if (v) {
            return {
              ...row,
              productVariantId: v.id,
              description: v.displayLabel,
              rate: v.basePrice,
            };
          }
        }
        return { ...row, ...patch };
      })
    );
  }

  async function handleCreateQuote(e: React.FormEvent) {
    e.preventDefault();
    if (items.length === 0) {
      toast.error("Add at least one product item");
      return;
    }
    setCreating(true);
    try {
      const stateObj = INDIAN_STATES.find((s) => s.code === form.partyStateCode);
      const res = await fetch("/api/crm/quotations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadId: form.leadId || null,
          customerId: form.customerId || null,
          partyName: form.partyName,
          partyGstin: form.partyGstin || null,
          partyState: stateObj?.name ?? "Gujarat",
          partyStateCode: form.partyStateCode,
          billingAddress: form.billingAddress || null,
          validUntil: new Date(form.validUntil).toISOString(),
          status: form.status,
          termsAndConditions: form.termsAndConditions || null,
          notes: form.notes || null,
          assignedToId: form.assignedToId || null,
          items,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to create quotation");
        return;
      }
      onQuotationsChange([data.quotation, ...quotations]);
      setCreateOpen(false);
      toast.success(`Quotation ${data.quotation.quoteNumber} created`);
      await onSyncAll();
    } finally {
      setCreating(false);
    }
  }

  async function openPreview(id: string) {
    const request = ++previewRequest.current;
    setPreview(null);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/crm/quotations/${id}`, { cache: "no-store" });
      const data = await res.json();
      if (request !== previewRequest.current) return;
      if (!res.ok) {
        toast.error(data.error || "Failed to load quotation");
        setPreviewOpen(false);
        return;
      }
      setPreview(data.quotation);
    } catch {
      if (request === previewRequest.current) {
        toast.error("Could not load quotation. Try again.");
        setPreviewOpen(false);
      }
    } finally {
      if (request === previewRequest.current) setPreviewLoading(false);
    }
  }

  async function handleStatusUpdate(id: string, status: QuotationStatus) {
    setUpdatingStatus(true);
    try {
      const res = await fetch(`/api/crm/quotations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to update quotation");
        return;
      }
      onQuotationsChange(
        quotations.map((q) => (q.id === id ? { ...q, status } : q))
      );
      setPreview(current => current?.id === id ? { ...current, status } : current);
      toast.success(`Quotation marked ${QUOTATION_STATUS_META[status].label}`);
      void onSyncAll();
    } finally {
      setUpdatingStatus(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search quote #, party name, GSTIN, state..."
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["ALL", "DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"] as const).map((st) => {
              const active = statusFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                    active
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {st === "ALL" ? "All" : QUOTATION_STATUS_META[st].label}
                </button>
              );
            })}
          </div>
        </div>

        {permissions.canWriteQuotes && (
          <Button
            variant="accent"
            onClick={() => {
              setForm((prev) => ({
                ...prev,
                linkTarget: "",
                assignedToId: masters.assignees[0]?.id ?? "",
                leadId: "",
                customerId: "",
                partyName: "",
                partyGstin: "",
                partyStateCode: masters.company.stateCode || "24",
                billingAddress: "",
                validUntil: defaultValidDate(),
                status: "SENT",
                termsAndConditions: masters.company.quoteDefaultTerms,
                notes: "",
              }));
              if (firstVariant) {
                setItems([
                  {
                    productVariantId: firstVariant.id,
                    description: firstVariant.displayLabel,
                    quantity: 10,
                    rate: firstVariant.basePrice,
                    discountPercent: 0,
                  },
                ]);
              }
              setCreateOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> New Quotation
          </Button>
        )}
      </div>

      {/* Table */}
      {filteredQuotes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No quotations match the current filters.
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <Table className="phone-records">
            <TableHeader>
              <TableRow>
                <TableHead>Quote #</TableHead>
                <TableHead>Party</TableHead>
                <TableHead>Supply / Tax</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Date / Valid Until</TableHead>
                <TableHead className="text-right">Grand Total</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredQuotes.map((q) => {
                const st = QUOTATION_STATUS_META[q.status];
                return (
                  <TableRow key={q.id}>
                    <TableCell data-label="Quote #" className="font-mono text-xs font-semibold text-amber-700">
                      {q.quoteNumber}
                    </TableCell>
                    <TableCell data-label="Party">
                      <p className="font-medium text-slate-900">{q.partyName}</p>
                      <p className="text-xs text-slate-500">
                        {q.partyState} ({q.partyStateCode})
                        {q.partyGstin ? ` • ${q.partyGstin}` : ""}
                      </p>
                    </TableCell>
                    <TableCell data-label="Supply / Tax" className="text-xs">
                      <Badge variant="outline">
                        {q.supplyType === "INTRA_STATE" ? "CGST + SGST" : "IGST"}
                      </Badge>
                      <span className="ml-1.5 text-slate-500">{q.itemCount} items</span>
                    </TableCell>
                    <TableCell data-label="Status">
                      <Badge variant={st.variant}>{st.label}</Badge>
                    </TableCell>
                    <TableCell data-label="Quote date" className="text-xs text-slate-600">
                      <p>{formatDateIN(q.quoteDate)}</p>
                      <p className="text-slate-400">Valid: {formatDateIN(q.validUntil)}</p>
                    </TableCell>
                    <TableCell data-label="Grand Total" className="text-right font-semibold text-slate-900">
                      {formatINR(q.grandTotal)}
                    </TableCell>
                    <TableCell data-label="Actions" className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void openPreview(q.id)}
                        >
                          <Eye className="h-3.5 w-3.5" /> View
                        </Button>
                        {permissions.canWriteQuotes && q.status === "DRAFT" && (
                          <Button
                            size="sm"
                            variant="accent"
                            disabled={updatingStatus}
                            onClick={() => void handleStatusUpdate(q.id, "SENT")}
                          >
                            <Send className="h-3.5 w-3.5" /> Send
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create Quotation Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>Create GST Quotation</DialogTitle>
            <DialogDescription>
              Auto-computes Intra-State (CGST + SGST) or Inter-State (IGST) based on party state.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateQuote} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="space-y-1 sm:col-span-2 lg:col-span-1">
                <Label>Pick Customer / Lead (Optional)</Label>
                <Select
                  value={form.linkTarget}
                  onChange={(e) => handleSelectParty(e.target.value)}
                >
                  <option value="">Manual party entry...</option>
                  {customers.length > 0 && (
                    <optgroup label="Customers">
                      {customers.map((c) => (
                        <option key={c.id} value={`cust:${c.id}`}>
                          {c.customerCode} — {c.companyName}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {leads.length > 0 && (
                    <optgroup label="Leads">
                      {leads.map((l) => (
                        <option key={l.id} value={`lead:${l.id}`}>
                          {l.leadNumber} — {l.company || l.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Party Name *</Label>
                <Input
                  required
                  value={form.partyName}
                  onChange={(e) => setForm({ ...form, partyName: e.target.value })}
                  placeholder="Company / Buyer name"
                />
              </div>
              <div className="space-y-1">
                <Label>Party GSTIN</Label>
                <Input
                  value={form.partyGstin}
                  onChange={(e) => {
                    const gstin = e.target.value.toUpperCase();
                    const sc = extractStateCodeFromGstin(gstin);
                    setForm({
                      ...form,
                      partyGstin: gstin,
                      partyStateCode: sc ?? form.partyStateCode,
                    });
                  }}
                  placeholder="24AABCS1429B1ZS"
                />
              </div>
              <div className="space-y-1">
                <Label>Place of Supply (State) *</Label>
                <Select
                  value={form.partyStateCode}
                  onChange={(e) => setForm({ ...form, partyStateCode: e.target.value })}
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} - {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              {permissions.canAssignOwner && (
                <div className="space-y-1">
                  <Label>Quotation owner</Label>
                  <Select value={form.assignedToId}
                    onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}>
                    {masters.assignees.map(owner => (
                      <option key={owner.id} value={owner.id}>{owner.name}</option>
                    ))}
                  </Select>
                </div>
              )}
              <div className="space-y-1">
                <Label>Valid Until *</Label>
                <Input
                  type="date"
                  required
                  value={form.validUntil}
                  onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Initial Status</Label>
                <Select
                  value={form.status}
                  onChange={(e) =>
                    setForm({ ...form, status: e.target.value as "DRAFT" | "SENT" })
                  }
                >
                  <option value="SENT">Send / Issue</option>
                  <option value="DRAFT">Save as Draft</option>
                </Select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="quote-billing">Billing address</Label>
                <Textarea id="quote-billing" rows={2} maxLength={500} value={form.billingAddress}
                  onChange={(e) => setForm({ ...form, billingAddress: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="quote-notes">Internal notes</Label>
                <Textarea id="quote-notes" rows={2} maxLength={2000} value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
            </div>

            {/* Line Items */}
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between">
                <Label>Product Line Items</Label>
                <Button type="button" size="sm" variant="outline" onClick={addItemRow}>
                  <Plus className="h-3.5 w-3.5" /> Add Product
                </Button>
              </div>

              <div className="space-y-2">
                {items.map((row, idx) => {
                  const lineCalc = liveTotals.lines[idx];
                  const v = variantMap.get(row.productVariantId);
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-12 gap-2 items-end rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
                    >
                      <div className="col-span-12 md:col-span-5 space-y-1">
                        <span className="text-[11px] font-medium text-slate-500">Product Variant</span>
                        <Select
                          value={row.productVariantId}
                          onChange={(e) =>
                            updateItemRow(idx, { productVariantId: e.target.value })
                          }
                        >
                          {masters.variants.map((variant) => (
                            <option key={variant.id} value={variant.id}>
                              {variant.displayLabel} (₹{variant.basePrice}/{variant.unit})
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="col-span-4 md:col-span-2 space-y-1">
                        <span className="text-[11px] font-medium text-slate-500">
                          Qty ({v?.unit ?? "UNIT"})
                        </span>
                        <Input
                          type="number"
                          min={0.01}
                          step="any"
                          required
                          value={row.quantity}
                          onChange={(e) =>
                            updateItemRow(idx, { quantity: Number(e.target.value) || 0 })
                          }
                        />
                      </div>
                      <div className="col-span-4 md:col-span-2 space-y-1">
                        <span className="text-[11px] font-medium text-slate-500">Rate (₹)</span>
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          required
                          value={row.rate}
                          onChange={(e) =>
                            updateItemRow(idx, { rate: Number(e.target.value) || 0 })
                          }
                        />
                      </div>
                      <div className="col-span-3 md:col-span-1 space-y-1">
                        <span className="text-[11px] font-medium text-slate-500">Disc %</span>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          step="any"
                          value={row.discountPercent}
                          onChange={(e) =>
                            updateItemRow(idx, {
                              discountPercent: Number(e.target.value) || 0,
                            })
                          }
                        />
                      </div>
                      <div className="col-span-8 md:col-span-1 text-right">
                        <span className="text-[11px] text-slate-500 block">Total</span>
                        <span className="text-xs font-semibold text-slate-900">
                          {formatINR(lineCalc?.lineTotal ?? 0)}
                        </span>
                      </div>
                      <div className="col-span-4 md:col-span-1 flex justify-end">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={items.length <= 1}
                          className="text-red-600 hover:bg-red-50"
                          onClick={() =>
                            setItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Tax Summary & Terms */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-slate-100 pt-3">
              <div className="space-y-1">
                <Label>Terms &amp; Conditions</Label>
                <Textarea
                  rows={4}
                  value={form.termsAndConditions}
                  onChange={(e) => setForm({ ...form, termsAndConditions: e.target.value })}
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5 text-sm">
                <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                  <span className="text-xs font-semibold text-slate-600">Tax Breakdown</span>
                  <Badge variant="info">
                    {liveTotals.supplyType === "INTRA_STATE"
                      ? "Intra-State (CGST + SGST)"
                      : "Inter-State (IGST)"}
                  </Badge>
                </div>
                <div className="flex justify-between text-xs text-slate-600">
                  <span>Subtotal</span>
                  <span>{formatINR(liveTotals.subtotal)}</span>
                </div>
                {liveTotals.discountTotal > 0 && (
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Discount</span>
                    <span>-{formatINR(liveTotals.discountTotal)}</span>
                  </div>
                )}
                <div className="flex justify-between text-xs text-slate-600">
                  <span>Taxable Value</span>
                  <span>{formatINR(liveTotals.taxableAmount)}</span>
                </div>
                {liveTotals.supplyType === "INTRA_STATE" ? (
                  <>
                    <div className="flex justify-between text-xs text-slate-600">
                      <span>CGST</span>
                      <span>{formatINR(liveTotals.cgstTotal)}</span>
                    </div>
                    <div className="flex justify-between text-xs text-slate-600">
                      <span>SGST</span>
                      <span>{formatINR(liveTotals.sgstTotal)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>IGST</span>
                    <span>{formatINR(liveTotals.igstTotal)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-2 font-bold text-slate-900">
                  <span>Grand Total</span>
                  <span>{formatINR(liveTotals.grandTotal)}</span>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                Create Quotation
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Preview / Print Quotation Dialog */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-3xl">
          {previewLoading || !preview ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-amber-600" />
            </div>
          ) : (
            <div className="space-y-4">
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <DialogTitle className="font-mono text-sm font-bold text-amber-700">
                    {preview.quoteNumber}
                  </DialogTitle>
                  <Badge variant={QUOTATION_STATUS_META[preview.status].variant}>
                    {QUOTATION_STATUS_META[preview.status].label}
                  </Badge>
                  <Badge variant="outline">
                    {preview.supplyType === "INTRA_STATE" ? "CGST + SGST" : "IGST"}
                  </Badge>
                </div>
                <DialogDescription>
                  {preview.partyName} &bull; {preview.partyState} ({preview.partyStateCode}) &bull;{" "}
                  Valid until {formatDateIN(preview.validUntil)}
                </DialogDescription>
                {preview.billingAddress && <p className="whitespace-pre-wrap text-sm">{preview.billingAddress}</p>}
                {preview.notes && <p className="whitespace-pre-wrap text-sm">Internal notes: {preview.notes}</p>}
              </DialogHeader>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => printQuotationDocument(preview, masters.company)}
                  >
                    <Printer className="h-3.5 w-3.5" /> Print / Save PDF
                  </Button>
                  {(preview.customer?.phone || preview.lead?.phone) && (
                    <a
                      href={buildWhatsAppUrl(
                        (preview.customer?.phone || preview.lead?.phone)!,
                        renderWhatsAppTemplate(masters.company.whatsappTemplates.quoteShare, {
                          name: preview.partyName,
                          quoteNumber: preview.quoteNumber,
                          grandTotal: formatINR(preview.grandTotal),
                          validUntil: formatDateIN(preview.validUntil),
                        })
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> Share WhatsApp
                    </a>
                  )}
                </div>

                {permissions.canWriteQuotes && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {preview.status === "DRAFT" && (
                      <Button
                        size="sm"
                        variant="accent"
                        disabled={updatingStatus}
                        onClick={() => void handleStatusUpdate(preview.id, "SENT")}
                      >
                        <Send className="h-3.5 w-3.5" /> Mark Sent
                      </Button>
                    )}
                    {preview.status === "SENT" && (
                      <>
                        <Button
                          size="sm"
                          variant="accent"
                          disabled={updatingStatus}
                          onClick={() => void handleStatusUpdate(preview.id, "ACCEPTED")}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Accepted
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={updatingStatus}
                          onClick={() => void handleStatusUpdate(preview.id, "REJECTED")}
                        >
                          <XCircle className="h-3.5 w-3.5" /> Rejected
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <Table className="phone-records">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Rate</TableHead>
                      <TableHead className="text-right">GST</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell data-label="Product">
                          <p className="font-medium text-slate-900 text-xs">{item.description}</p>
                          <p className="text-[11px] text-slate-400">HSN: {item.hsnCode}</p>
                        </TableCell>
                        <TableCell data-label="Qty" className="text-right text-xs">
                          {item.quantity} {item.unit}
                        </TableCell>
                        <TableCell data-label="Rate" className="text-right text-xs">
                          {formatINR(item.rate)}
                        </TableCell>
                        <TableCell data-label="GST" className="text-right text-xs">{item.gstRate}%</TableCell>
                        <TableCell data-label="Total" className="text-right font-semibold text-xs">
                          {formatINR(item.lineTotal)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-col sm:flex-row justify-between gap-4 text-xs">
                <div className="flex-1 whitespace-pre-line rounded-lg border border-slate-100 bg-slate-50 p-3 text-slate-600">
                  <p className="font-semibold text-slate-800 mb-1">Terms &amp; Conditions</p>
                  {preview.termsAndConditions || "—"}
                </div>
                <div className="w-full sm:w-64 rounded-lg border border-slate-200 p-3 space-y-1">
                  <div className="flex justify-between text-slate-600">
                    <span>Taxable</span>
                    <span>{formatINR(preview.taxableAmount)}</span>
                  </div>
                  {preview.supplyType === "INTRA_STATE" ? (
                    <>
                      <div className="flex justify-between text-slate-600">
                        <span>CGST</span>
                        <span>{formatINR(preview.cgstTotal)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>SGST</span>
                        <span>{formatINR(preview.sgstTotal)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between text-slate-600">
                      <span>IGST</span>
                      <span>{formatINR(preview.igstTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
                    <span>Grand Total</span>
                    <span>{formatINR(preview.grandTotal)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
