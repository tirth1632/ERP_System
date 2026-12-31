"use client";

import { useMemo, useRef, useState } from "react";
import { ActivityType, CustomerType, FollowUpStatus } from "@prisma/client";
import { toast } from "sonner";
import {
  Building2,
  CalendarPlus,
  CheckCircle2,
  FileText,
  LayoutList,
  Loader2,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
  Table2,
  Trash2,
} from "lucide-react";
import { INDIAN_STATES, extractStateCodeFromGstin } from "@/lib/states";
import { buildWhatsAppUrl } from "@/lib/phone";
import { formatDateTimeIN, formatINR } from "@/lib/utils";
import {
  ACTIVITY_TYPE_LABELS,
  CUSTOMER_TYPE_LABELS,
  FOLLOW_UP_STATUS_META,
  QUOTATION_STATUS_META,
} from "@/modules/crm/calculations";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  CustomerDetailDTO,
  CustomerRowDTO,
  QuotePrefillTarget,
} from "@/components/crm/crm-types";

function defaultCustomerForm(masters: CrmMastersDTO) {
  return {
    companyName: "",
    customerType: CustomerType.DEALER as CustomerType,
    gstin: "",
    pan: "",
    billingLine1: "",
    billingCity: "",
    billingStateCode: "24",
    billingPincode: "",
    creditLimit: "",
    creditDays: "30",
    assignedToId: masters.assignees[0]?.id ?? "",
    contactName: "",
    contactDesignation: "Proprietor",
    contactPhone: "",
    contactEmail: "",
  };
}

export function CustomersTab({
  customers,
  masters,
  permissions,
  onCustomersChange,
  onSyncAll,
  onCreateQuote,
}: {
  customers: CustomerRowDTO[];
  masters: CrmMastersDTO;
  permissions: CrmPermissions;
  onCustomersChange: (next: CustomerRowDTO[]) => void;
  onSyncAll: () => Promise<void>;
  onCreateQuote: (target: QuotePrefillTarget) => void;
}) {
  const [viewMode, setViewMode] = useState<"bar" | "table">("bar");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState(() => defaultCustomerForm(masters));
  const [creating, setCreating] = useState(false);

  const [detailOpen, setDetailOpen] = useState(false);
  const detailRequest = useRef(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<CustomerDetailDTO | null>(null);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(() => defaultCustomerForm(masters));
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [actForm, setActForm] = useState<{
    type: ActivityType;
    subject: string;
    outcome: string;
  }>({
    type: ActivityType.CALL,
    subject: "",
    outcome: "",
  });
  const [savingAct, setSavingAct] = useState(false);

  const [fuForm, setFuForm] = useState({ title: "", dueAt: "" });
  const [savingFu, setSavingFu] = useState(false);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (typeFilter !== "ALL" && c.customerType !== typeFilter) return false;
      if (!q) return true;
      return (
        c.companyName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        (c.gstin ?? "").toLowerCase().includes(q) ||
        (c.billingCity ?? "").toLowerCase().includes(q) ||
        (c.primaryContact?.name ?? "").toLowerCase().includes(q) ||
        (c.primaryContact?.phone ?? "").includes(q)
      );
    });
  }, [customers, search, typeFilter]);

  function handleGstinInput(
    gstinInput: string,
    setter: (updater: (prev: ReturnType<typeof defaultCustomerForm>) => ReturnType<typeof defaultCustomerForm>) => void
  ) {
    const gstin = gstinInput.toUpperCase();
    const sc = extractStateCodeFromGstin(gstin);
    setter((prev) => ({
      ...prev,
      gstin,
      billingStateCode: sc ?? prev.billingStateCode,
      pan: sc && gstin.length >= 12 ? gstin.slice(2, 12) : prev.pan,
    }));
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const stateObj = INDIAN_STATES.find((s) => s.code === addForm.billingStateCode);
      const res = await fetch("/api/crm/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...addForm,
          billingState: stateObj?.name ?? "Gujarat",
          creditLimit: addForm.creditLimit ? Number(addForm.creditLimit) : null,
          creditDays: addForm.creditDays ? Number(addForm.creditDays) : null,
          assignedToId: addForm.assignedToId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to add customer");
        return;
      }
      onCustomersChange([data.customer, ...customers]);
      setAddForm(defaultCustomerForm(masters));
      setAddOpen(false);
      toast.success(`Customer ${data.customer.customerCode} added`);
      void onSyncAll();
    } finally {
      setCreating(false);
    }
  }

  async function openCustomerDetail(id: string) {
    setDetailOpen(true);
    const request = ++detailRequest.current;
    setDetail(null);
    setDetailLoading(true);
    setEditing(false);
    setConfirmDelete(false);
    try {
      const res = await fetch(`/api/crm/customers/${id}`, { cache: "no-store" });
      const data = await res.json();
      if (request !== detailRequest.current) return;
      if (!res.ok) {
        toast.error(data.error || "Failed to load customer");
        setDetailOpen(false);
        return;
      }
      const c = data.customer as CustomerDetailDTO;
      setDetail(c);
      setEditForm({
        companyName: c.companyName,
        customerType: c.customerType as CustomerType,
        gstin: c.gstin ?? "",
        pan: c.pan ?? "",
        billingLine1: c.billingLine1 ?? "",
        billingCity: c.billingCity ?? "",
        billingStateCode: c.billingStateCode ?? "24",
        billingPincode: c.billingPincode ?? "",
        creditLimit: c.creditLimit !== null ? String(c.creditLimit) : "",
        creditDays: c.creditDays !== null ? String(c.creditDays) : "",
        assignedToId: c.assignedTo?.id ?? "",
        contactName: c.primaryContact?.name ?? "",
        contactDesignation: c.primaryContact?.designation ?? "",
        contactPhone: c.primaryContact?.phone ?? "",
        contactEmail: c.primaryContact?.email ?? "",
      });
      const defaultDue = new Date(Date.now() + 24 * 60 * 60 * 1000);
      defaultDue.setTime(defaultDue.getTime() + 330 * 60000);
      defaultDue.setUTCHours(11, 0, 0, 0);
      setFuForm({
        title: `Follow up with ${c.companyName}`,
        dueAt: defaultDue
          .toISOString()
          .slice(0, 16),
      });
    } catch {
      if (request === detailRequest.current) {
        toast.error("Could not load this record. Try again.");
        setDetailOpen(false);
      }
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSavingEdit(true);
    try {
      const stateObj = INDIAN_STATES.find((s) => s.code === editForm.billingStateCode);
      const res = await fetch(`/api/crm/customers/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: editForm.companyName,
          customerType: editForm.customerType,
          gstin: editForm.gstin || null,
          pan: editForm.pan || null,
          billingLine1: editForm.billingLine1 || null,
          billingCity: editForm.billingCity || null,
          billingState: stateObj?.name ?? null,
          billingStateCode: editForm.billingStateCode || null,
          billingPincode: editForm.billingPincode || null,
          creditLimit: editForm.creditLimit ? Number(editForm.creditLimit) : null,
          creditDays: editForm.creditDays ? Number(editForm.creditDays) : null,
          assignedToId: editForm.assignedToId || null,
          contactId: detail.primaryContact?.id,
          contactName: editForm.contactName,
          contactDesignation: editForm.contactDesignation || null,
          contactPhone: editForm.contactPhone,
          contactEmail: editForm.contactEmail || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Update failed");
        return;
      }
      onCustomersChange(customers.map((x) => (x.id === detail.id ? data.customer : x)));
      setEditing(false);
      toast.success("Customer updated");
      await openCustomerDetail(detail.id);
      void onSyncAll();
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDeleteCustomer() {
    if (!detail) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/crm/customers/${detail.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Delete failed");
        return;
      }
      onCustomersChange(customers.filter((x) => x.id !== detail.id));
      setDetailOpen(false);
      toast.success("Customer removed");
      void onSyncAll();
    } finally {
      setDeleting(false);
    }
  }

  async function handleAddActivity(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSavingAct(true);
    try {
      const res = await fetch("/api/crm/activities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...actForm, customerId: detail.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to log activity");
        return;
      }
      setActForm({ type: ActivityType.CALL, subject: "", outcome: "" });
      toast.success("Activity logged");
      await openCustomerDetail(detail.id);
      void onSyncAll();
    } finally {
      setSavingAct(false);
    }
  }

  async function handleScheduleFollowUp(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSavingFu(true);
    try {
      const res = await fetch("/api/crm/follow-ups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: fuForm.title,
          dueAt: new Date(fuForm.dueAt + "+05:30").toISOString(),
          customerId: detail.id,
          assignedToId: detail.assignedTo?.id ?? null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to schedule follow-up");
        return;
      }
      toast.success("Follow-up scheduled");
      await openCustomerDetail(detail.id);
      void onSyncAll();
    } finally {
      setSavingFu(false);
    }
  }

  async function handleCompleteFollowUp(fuId: string) {
    const res = await fetch("/api/crm/follow-ups", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: fuId, status: FollowUpStatus.COMPLETED, logActivity: true }),
    });
    if (!res.ok) {
      toast.error("Failed to complete follow-up");
      return;
    }
    toast.success("Follow-up completed");
    if (detail) await openCustomerDetail(detail.id);
    void onSyncAll();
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
              placeholder="Search company, code, GSTIN, city, contact..."
              className="pl-9"
            />
          </div>
          <Select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="w-44"
          >
            <option value="ALL">All Types ({customers.length})</option>
            {(Object.keys(CUSTOMER_TYPE_LABELS) as CustomerType[]).map((ct) => (
              <option key={ct} value={ct}>
                {CUSTOMER_TYPE_LABELS[ct]}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("bar")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                viewMode === "bar" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" /> Cards
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                viewMode === "table" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
              }`}
            >
              <Table2 className="h-3.5 w-3.5" /> Table
            </button>
          </div>

          {permissions.canWriteCustomers && (
            <Button variant="accent" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" /> Add Customer
            </Button>
          )}
        </div>
      </div>

      {/* Results */}
      {filteredCustomers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No customers match the current filters.
        </div>
      ) : viewMode === "bar" ? (
        <div className="space-y-2.5">
          {filteredCustomers.map((c) => (
            <div
              key={c.id}
              onClick={() => void openCustomerDetail(c.id)}
              className="group flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs transition-all hover:border-amber-400 hover:shadow-md cursor-pointer"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                    {c.customerCode}
                  </span>
                  <span className="font-semibold text-slate-900 group-hover:text-amber-700">
                    {c.companyName}
                  </span>
                  <Badge variant="outline">
                    {CUSTOMER_TYPE_LABELS[c.customerType as CustomerType] ?? c.customerType}
                  </Badge>
                  {c.gstin ? (
                    <Badge variant="info">{c.gstin}</Badge>
                  ) : (
                    <Badge variant="secondary">Unregistered</Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  {c.primaryContact && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5" />
                      {c.primaryContact.name} ({c.primaryContact.phone})
                    </span>
                  )}
                  {(c.billingCity || c.billingState) && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {[c.billingCity, c.billingState].filter(Boolean).join(", ")}
                    </span>
                  )}
                  {c.assignedTo && <span>Owner: {c.assignedTo.name}</span>}
                </div>
              </div>

              <div
                className="flex flex-wrap items-center gap-3 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="text-right">
                  <p className="text-sm font-semibold text-slate-900">
                    {c.creditLimit != null ? formatINR(c.creditLimit) : "—"}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {c.creditDays != null ? `${c.creditDays} days credit` : permissions.canReadQuotes ? `${c.counts.quotations} quotes` : ""}
                  </p>
                </div>
                {c.primaryContact?.phone && (
                  <a
                    href={buildWhatsAppUrl(c.primaryContact.whatsappNumber || c.primaryContact.phone)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    title="WhatsApp"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </a>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void openCustomerDetail(c.id)}
                >
                  Open
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>GSTIN</TableHead>
                <TableHead>Primary Contact</TableHead>
                <TableHead>Location</TableHead>
                <TableHead className="text-right">Credit Limit</TableHead>
                <TableHead>Owner</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredCustomers.map((c) => (
                <TableRow
                  key={c.id}
                  onClick={() => void openCustomerDetail(c.id)}
                  className="cursor-pointer"
                >
                  <TableCell className="font-mono text-xs font-semibold text-amber-700">
                    {c.customerCode}
                  </TableCell>
                  <TableCell className="font-medium text-slate-900">{c.companyName}</TableCell>
                  <TableCell className="text-xs">
                    {CUSTOMER_TYPE_LABELS[c.customerType as CustomerType] ?? c.customerType}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{c.gstin || "—"}</TableCell>
                  <TableCell className="text-xs">
                    {c.primaryContact
                      ? `${c.primaryContact.name} (${c.primaryContact.phone})`
                      : "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    {[c.billingCity, c.billingState].filter(Boolean).join(", ") || "—"}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {c.creditLimit != null ? formatINR(c.creditLimit) : "—"}
                  </TableCell>
                  <TableCell className="text-xs">{c.assignedTo?.name ?? "Unassigned"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Add Customer Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add Customer Account</DialogTitle>
            <DialogDescription>
              Create a dealer, distributor, contractor, or builder account with GST details.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCustomer} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <Label>Company Name *</Label>
                <Input
                  required
                  value={addForm.companyName}
                  onChange={(e) => setAddForm({ ...addForm, companyName: e.target.value })}
                  placeholder="e.g. Shreeji Ceramica"
                />
              </div>
              <div className="space-y-1">
                <Label>Customer Type</Label>
                <Select
                  value={addForm.customerType}
                  onChange={(e) =>
                    setAddForm({ ...addForm, customerType: e.target.value as CustomerType })
                  }
                >
                  {(Object.keys(CUSTOMER_TYPE_LABELS) as CustomerType[]).map((ct) => (
                    <option key={ct} value={ct}>
                      {CUSTOMER_TYPE_LABELS[ct]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>GSTIN</Label>
                <Input
                  value={addForm.gstin}
                  onChange={(e) => handleGstinInput(e.target.value, setAddForm)}
                  placeholder="24AABCS1429B1ZS"
                />
              </div>
              <div className="space-y-1">
                <Label>PAN</Label>
                <Input
                  value={addForm.pan}
                  onChange={(e) => setAddForm({ ...addForm, pan: e.target.value.toUpperCase() })}
                  placeholder="AABCS1429B"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Billing Address</Label>
                <Input
                  value={addForm.billingLine1}
                  onChange={(e) => setAddForm({ ...addForm, billingLine1: e.target.value })}
                  placeholder="Plot / Building / Road"
                />
              </div>
              <div className="space-y-1">
                <Label>City</Label>
                <Input
                  value={addForm.billingCity}
                  onChange={(e) => setAddForm({ ...addForm, billingCity: e.target.value })}
                  placeholder="Ahmedabad"
                />
              </div>
              <div className="space-y-1">
                <Label>State</Label>
                <Select
                  value={addForm.billingStateCode}
                  onChange={(e) => setAddForm({ ...addForm, billingStateCode: e.target.value })}
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} - {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Credit Limit (₹)</Label>
                <Input
                  type="number"
                  min={0}
                  value={addForm.creditLimit}
                  onChange={(e) => setAddForm({ ...addForm, creditLimit: e.target.value })}
                  placeholder="500000"
                />
              </div>
              <div className="space-y-1">
                <Label>Credit Days</Label>
                <Input
                  type="number"
                  min={0}
                  value={addForm.creditDays}
                  onChange={(e) => setAddForm({ ...addForm, creditDays: e.target.value })}
                  placeholder="30"
                />
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2.5">
                Primary Contact
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <Label>Contact Name *</Label>
                  <Input
                    required
                    value={addForm.contactName}
                    onChange={(e) => setAddForm({ ...addForm, contactName: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Phone *</Label>
                  <Input
                    required
                    value={addForm.contactPhone}
                    onChange={(e) => setAddForm({ ...addForm, contactPhone: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Email</Label>
                  <Input
                    type="email"
                    value={addForm.contactEmail}
                    onChange={(e) => setAddForm({ ...addForm, contactEmail: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Billing PIN code</Label>
                  <Input maxLength={12} value={addForm.billingPincode}
                    onChange={(e) => setAddForm({ ...addForm, billingPincode: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label>Contact designation</Label>
                  <Input maxLength={100} value={addForm.contactDesignation}
                    onChange={(e) => setAddForm({ ...addForm, contactDesignation: e.target.value })} />
                </div>
                {permissions.canAssignOwner && (
                  <div className="space-y-1">
                    <Label>Account Owner</Label>
                    <Select
                      value={addForm.assignedToId}
                      onChange={(e) => setAddForm({ ...addForm, assignedToId: e.target.value })}
                    >
                      <option value="">Unassigned</option>
                      {masters.assignees.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Customer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Customer Detail Dialog */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-3xl">
          {detailLoading || !detail ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-amber-600" />
            </div>
          ) : (
            <div className="space-y-4">
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                    {detail.customerCode}
                  </span>
                  <DialogTitle>{detail.companyName}</DialogTitle>
                  <Badge variant="outline">
                    {CUSTOMER_TYPE_LABELS[detail.customerType as CustomerType] ??
                      detail.customerType}
                  </Badge>
                </div>
                <DialogDescription>
                  {[
                    detail.gstin ? `GSTIN: ${detail.gstin}` : "Unregistered",
                    [detail.billingCity, detail.billingState].filter(Boolean).join(", "),
                  ]
                    .filter(Boolean)
                    .join(" • ")}
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {detail.primaryContact?.phone && (
                    <a
                      href={buildWhatsAppUrl(
                        detail.primaryContact.whatsappNumber || detail.primaryContact.phone
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                    </a>
                  )}
                  {permissions.canWriteQuotes && (
                    <Button
                      size="sm"
                      variant="accent"
                      onClick={() => {
                        setDetailOpen(false);
                        onCreateQuote({
                          customerId: detail.id,
                          partyName: detail.companyName,
                          partyGstin: detail.gstin,
                          partyState: detail.billingState,
                          partyStateCode: detail.billingStateCode,
                          billingAddress: [
                            detail.billingLine1,
                            detail.billingLine2,
                            detail.billingCity,
                            detail.billingState,
                            detail.billingPincode,
                          ]
                            .filter(Boolean)
                            .join(", "),
                        });
                      }}
                    >
                      <FileText className="h-3.5 w-3.5" /> Create Quotation
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {permissions.canWriteCustomers && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing((v) => !v)}
                    >
                      <Pencil className="h-3.5 w-3.5" /> {editing ? "View" : "Edit"}
                    </Button>
                  )}
                  {permissions.canDeleteCustomers &&
                    (confirmDelete ? (
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={deleting}
                        onClick={handleDeleteCustomer}
                      >
                        Confirm Delete
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600 hover:bg-red-50"
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    ))}
                </div>
              </div>

              {editing ? (
                <form onSubmit={handleSaveEdit} className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Company Name *</Label>
                      <Input
                        required
                        value={editForm.companyName}
                        onChange={(e) => setEditForm({ ...editForm, companyName: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Customer Type</Label>
                      <Select
                        value={editForm.customerType}
                        onChange={(e) =>
                          setEditForm({ ...editForm, customerType: e.target.value as CustomerType })
                        }
                      >
                        {(Object.keys(CUSTOMER_TYPE_LABELS) as CustomerType[]).map((ct) => (
                          <option key={ct} value={ct}>
                            {CUSTOMER_TYPE_LABELS[ct]}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>GSTIN</Label>
                      <Input
                        value={editForm.gstin}
                        onChange={(e) => handleGstinInput(e.target.value, setEditForm)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>State</Label>
                      <Select
                        value={editForm.billingStateCode}
                        onChange={(e) =>
                          setEditForm({ ...editForm, billingStateCode: e.target.value })
                        }
                      >
                        {INDIAN_STATES.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.code} - {s.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>City</Label>
                      <Input
                        value={editForm.billingCity}
                        onChange={(e) => setEditForm({ ...editForm, billingCity: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Credit Limit (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={editForm.creditLimit}
                        onChange={(e) => setEditForm({ ...editForm, creditLimit: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Primary Contact Name *</Label>
                      <Input
                        required
                        value={editForm.contactName}
                        onChange={(e) => setEditForm({ ...editForm, contactName: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Primary Contact Phone *</Label>
                      <Input
                        required
                        value={editForm.contactPhone}
                        onChange={(e) =>
                          setEditForm({ ...editForm, contactPhone: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Billing PIN code</Label>
                      <Input maxLength={12} value={editForm.billingPincode}
                        onChange={(e) => setEditForm({ ...editForm, billingPincode: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>Contact designation</Label>
                      <Input maxLength={100} value={editForm.contactDesignation}
                        onChange={(e) => setEditForm({ ...editForm, contactDesignation: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>PAN</Label>
                      <Input maxLength={10} value={editForm.pan}
                        onChange={(e) => setEditForm({ ...editForm, pan: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>Billing address</Label>
                      <Input maxLength={200} value={editForm.billingLine1}
                        onChange={(e) => setEditForm({ ...editForm, billingLine1: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>Credit days</Label>
                      <Input type="number" min={0} max={365} value={editForm.creditDays}
                        onChange={(e) => setEditForm({ ...editForm, creditDays: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>Contact email</Label>
                      <Input type="email" value={editForm.contactEmail}
                        onChange={(e) => setEditForm({ ...editForm, contactEmail: e.target.value })} />
                    </div>
                    {permissions.canAssignOwner && (
                      <div className="space-y-1">
                        <Label>Account Owner</Label>
                        <Select
                          value={editForm.assignedToId}
                          onChange={(e) => setEditForm({ ...editForm, assignedToId: e.target.value })}
                        >
                          <option value="">Unassigned</option>
                          {masters.assignees.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="accent" disabled={savingEdit}>
                      {savingEdit && <Loader2 className="h-4 w-4 animate-spin" />}
                      Save Changes
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-200 p-3 text-xs">
                    <div>
                      <p className="text-slate-400">Primary Contact</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.primaryContact?.name || "—"}
                      </p>
                      <p className="text-slate-500">{detail.primaryContact?.phone}</p>
                    </div>
                    <div>
                      <p className="text-slate-400">Credit Limit</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.creditLimit != null ? formatINR(detail.creditLimit) : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Credit Terms</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.creditDays != null ? `${detail.creditDays} days` : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Owner</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.assignedTo?.name || "Unassigned"}
                      </p>
                    </div>
                  </div>

                  <Tabs defaultValue="activities">
                    <TabsList>
                      <TabsTrigger value="activities">
                        Activities ({detail.activities.length})
                      </TabsTrigger>
                      <TabsTrigger value="followups">
                        Follow-ups ({detail.followUps.length})
                      </TabsTrigger>
                      {permissions.canReadQuotes && <TabsTrigger value="quotes">
                        Quotations ({detail.quotations.length})
                      </TabsTrigger>}
                    </TabsList>

                    <TabsContent value="activities" className="space-y-3">
                      {permissions.canWriteActivities && (
                        <form
                          onSubmit={handleAddActivity}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row gap-2"
                        >
                          <Select
                            value={actForm.type}
                            onChange={(e) =>
                              setActForm({ ...actForm, type: e.target.value as ActivityType })
                            }
                            className="sm:w-40"
                          >
                            {(Object.keys(ACTIVITY_TYPE_LABELS) as ActivityType[]).map((t) => (
                              <option key={t} value={t}>
                                {ACTIVITY_TYPE_LABELS[t]}
                              </option>
                            ))}
                          </Select>
                          <Input
                            required
                            value={actForm.subject}
                            onChange={(e) => setActForm({ ...actForm, subject: e.target.value })}
                            placeholder="Activity note or call summary..."
                            className="flex-1"
                          />
                          <Button type="submit" size="sm" variant="accent" disabled={savingAct}>
                            {savingAct && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            Log
                          </Button>
                        </form>
                      )}

                      <div className="space-y-2 max-h-52 overflow-y-auto">
                        {detail.activities.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">
                            No activities recorded yet.
                          </p>
                        ) : (
                          detail.activities.map((a) => (
                            <div
                              key={a.id}
                              className="rounded-lg border border-slate-200 p-2.5 text-xs"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-slate-900">
                                  {ACTIVITY_TYPE_LABELS[a.type]}: {a.subject}
                                </span>
                                <span className="text-slate-400">
                                  {formatDateTimeIN(a.activityDate)}
                                </span>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </TabsContent>

                    <TabsContent value="followups" className="space-y-3">
                      {permissions.canWriteActivities && (
                        <form
                          onSubmit={handleScheduleFollowUp}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row gap-2"
                        >
                          <Input
                            required
                            value={fuForm.title}
                            onChange={(e) => setFuForm({ ...fuForm, title: e.target.value })}
                            placeholder="Follow-up title"
                            className="flex-1"
                          />
                          <Input
                            aria-label="Due date and time (IST)" type="datetime-local"
                            required
                            value={fuForm.dueAt}
                            onChange={(e) => setFuForm({ ...fuForm, dueAt: e.target.value })}
                            className="sm:w-48"
                          />
                          <Button type="submit" size="sm" variant="accent" disabled={savingFu}>
                            <CalendarPlus className="h-3.5 w-3.5" /> Add
                          </Button>
                        </form>
                      )}

                      <div className="space-y-2 max-h-52 overflow-y-auto">
                        {detail.followUps.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">
                            No follow-ups scheduled.
                          </p>
                        ) : (
                          detail.followUps.map((f) => (
                            <div
                              key={f.id}
                              className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 text-xs"
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-slate-900">{f.title}</span>
                                  <Badge variant={FOLLOW_UP_STATUS_META[f.status].variant}>
                                    {FOLLOW_UP_STATUS_META[f.status].label}
                                  </Badge>
                                </div>
                                <p className="text-slate-500 mt-0.5">
                                  Due: {formatDateTimeIN(f.dueAt)}
                                </p>
                              </div>
                              {f.status === FollowUpStatus.PENDING &&
                                permissions.canWriteActivities && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void handleCompleteFollowUp(f.id)}
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Done
                                  </Button>
                                )}
                            </div>
                          ))
                        )}
                      </div>
                    </TabsContent>

                    <TabsContent value="quotes" className="space-y-2">
                      {detail.quotations.length === 0 ? (
                        <div className="flex flex-col items-center py-6 text-xs text-slate-500 gap-2">
                          <Building2 className="h-5 w-5 text-slate-300" />
                          <span>No quotations created for this customer yet.</span>
                        </div>
                      ) : (
                        detail.quotations.map((q) => (
                          <div
                            key={q.id}
                            className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                          >
                            <div>
                              <span className="font-mono font-semibold text-amber-700">
                                {q.quoteNumber}
                              </span>
                              <p className="text-slate-400">
                                {formatDateTimeIN(q.quoteDate)}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge variant={QUOTATION_STATUS_META[q.status].variant}>
                                {QUOTATION_STATUS_META[q.status].label}
                              </Badge>
                              <span className="font-semibold text-slate-900">
                                {formatINR(q.grandTotal)}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </TabsContent>
                  </Tabs>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
