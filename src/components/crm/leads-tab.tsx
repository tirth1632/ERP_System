"use client";

import { useMemo, useRef, useState } from "react";
import { LeadStage, Priority, CustomerType, ActivityType, FollowUpStatus } from "@prisma/client";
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
  UserCheck,
} from "lucide-react";
import { INDIAN_STATES } from "@/lib/states";
import { buildWhatsAppUrl, renderWhatsAppTemplate } from "@/lib/phone";
import { formatDateIN, formatDateTimeIN, formatINR } from "@/lib/utils";
import {
  ACTIVITY_TYPE_LABELS,
  CUSTOMER_TYPE_LABELS,
  FOLLOW_UP_STATUS_META,
  LEAD_STAGE_META,
  PRIORITY_META,
  QUOTATION_STATUS_META,
} from "@/modules/crm/calculations";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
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
  LeadDetailDTO,
  LeadRowDTO,
  QuotePrefillTarget,
} from "@/components/crm/crm-types";

const STAGE_ORDER: LeadStage[] = [
  "NEW",
  "CONTACTED",
  "SAMPLE_SITE_VISIT",
  "QUOTATION_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
];

function defaultLeadForm(masters: CrmMastersDTO) {
  return {
    name: "",
    company: "",
    phone: "",
    whatsappNumber: "",
    email: "",
    city: "",
    stateCode: "24",
    sourceId: masters.leadSources[0]?.id ?? "",
    customerType: CustomerType.DEALER as CustomerType,
    stage: LeadStage.NEW as LeadStage,
    priority: Priority.MEDIUM as Priority,
    estimatedQty: "",
    estimatedValue: "",
    assignedToId: masters.assignees[0]?.id ?? "",
    productIds: [] as string[],
    notes: "",
  };
}

export function LeadsTab({
  leads,
  masters,
  permissions,
  onLeadsChange,
  onSyncAll,
  onCreateQuote,
}: {
  leads: LeadRowDTO[];
  masters: CrmMastersDTO;
  permissions: CrmPermissions;
  onLeadsChange: (next: LeadRowDTO[]) => void;
  onSyncAll: () => Promise<void>;
  onCreateQuote: (target: QuotePrefillTarget) => void;
}) {
  const [viewMode, setViewMode] = useState<"bar" | "table">("bar");
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("ACTIVE");
  const [priorityFilter, setPriorityFilter] = useState<string>("ALL");
  const [websiteOnly, setWebsiteOnly] = useState(false);

  // Create Lead modal
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState(() => defaultLeadForm(masters));
  const [creating, setCreating] = useState(false);

  // Detail modal
  const [detailOpen, setDetailOpen] = useState(false);
  const detailRequest = useRef(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<LeadDetailDTO | null>(null);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(() => defaultLeadForm(masters));
  const [savingEdit, setSavingEdit] = useState(false);
  const [converting, setConverting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Stage transition / lost reason modal state inside detail
  const [pendingStage, setPendingStage] = useState<LeadStage | "">("");
  const [lostReasonId, setLostReasonId] = useState(masters.lostReasons[0]?.id ?? "");
  const [lostReasonNote, setLostReasonNote] = useState("");
  const [updatingStage, setUpdatingStage] = useState(false);

  // Quick activity & follow-up inside lead detail
  const [actForm, setActForm] = useState<{
    type: ActivityType;
    subject: string;
    outcome: string;
    description: string;
  }>({
    type: ActivityType.CALL,
    subject: "",
    outcome: "",
    description: "",
  });
  const [savingAct, setSavingAct] = useState(false);

  const [fuForm, setFuForm] = useState({
    title: "",
    dueAt: "",
    notes: "",
  });
  const [savingFu, setSavingFu] = useState(false);

  const bySource = useMemo(() => websiteOnly
    ? leads.filter(lead => lead.source?.label === "Website") : leads, [leads, websiteOnly]);
  const stageCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: bySource.length, ACTIVE: 0 };
    for (const st of STAGE_ORDER) counts[st] = 0;
    for (const l of bySource) {
      counts[l.stage] = (counts[l.stage] ?? 0) + 1;
      if (l.stage !== "WON" && l.stage !== "LOST") counts.ACTIVE++;
    }
    return counts;
  }, [bySource]);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bySource.filter((l) => {
      if (stageFilter === "ACTIVE") {
        if (l.stage === "WON" || l.stage === "LOST") return false;
      } else if (stageFilter !== "ALL" && l.stage !== stageFilter) {
        return false;
      }
      if (priorityFilter !== "ALL" && l.priority !== priorityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        (l.company ?? "").toLowerCase().includes(q) ||
        l.leadNumber.toLowerCase().includes(q) ||
        l.phone.includes(q) ||
        l.email?.toLowerCase().includes(q) ||
        l.notes?.toLowerCase().includes(q) ||
        (l.city ?? "").toLowerCase().includes(q)
      );
    });
  }, [bySource, search, stageFilter, priorityFilter]);

  function toggleProduct(
    current: string[],
    id: string,
    setter: (next: string[]) => void
  ) {
    setter(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
  }

  async function handleCreateLead(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const stateObj = INDIAN_STATES.find((s) => s.code === addForm.stateCode);
      const res = await fetch("/api/crm/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...addForm,
          state: stateObj?.name ?? "Gujarat",
          estimatedValue: addForm.estimatedValue ? Number(addForm.estimatedValue) : null,
          sourceId: addForm.sourceId || null,
          assignedToId: addForm.assignedToId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to create lead");
        return;
      }
      onLeadsChange([data.lead, ...leads]);
      setAddForm(defaultLeadForm(masters));
      setAddOpen(false);
      toast.success(`Lead ${data.lead.leadNumber} added`);
      void onSyncAll();
    } finally {
      setCreating(false);
    }
  }

  async function openLeadDetail(id: string) {
    setDetailOpen(true);
    const request = ++detailRequest.current;
    setDetail(null);
    setDetailLoading(true);
    setEditing(false);
    setConfirmDelete(false);
    setPendingStage("");
    setLostReasonNote("");
    try {
      const res = await fetch(`/api/crm/leads/${id}`, { cache: "no-store" });
      const data = await res.json();
      if (request !== detailRequest.current) return;
      if (!res.ok) {
        toast.error(data.error || "Failed to load lead");
        setDetailOpen(false);
        return;
      }
      const l = data.lead as LeadDetailDTO;
      setDetail(l);
      setEditForm({
        name: l.name,
        company: l.company ?? "",
        phone: l.phone,
        whatsappNumber: l.whatsappNumber ?? "",
        email: l.email ?? "",
        city: l.city ?? "",
        stateCode: l.stateCode ?? "24",
        sourceId: l.source?.id ?? "",
        customerType: l.customerType as CustomerType,
        stage: l.stage,
        priority: l.priority as Priority,
        estimatedQty: l.estimatedQty ?? "",
        estimatedValue: l.estimatedValue !== null ? String(l.estimatedValue) : "",
        assignedToId: l.assignedTo?.id ?? "",
        productIds: l.products.map((p) => p.id),
        notes: l.notes ?? "",
      });
      const defaultDue = new Date(Date.now() + 24 * 60 * 60 * 1000);
      defaultDue.setTime(defaultDue.getTime() + 330 * 60000);
      defaultDue.setUTCHours(11, 0, 0, 0);
      setFuForm({
        title: `Follow up with ${l.name}`,
        dueAt: defaultDue
          .toISOString()
          .slice(0, 16),
        notes: "",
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
      const stateObj = INDIAN_STATES.find((s) => s.code === editForm.stateCode);
      const res = await fetch(`/api/crm/leads/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editForm.name,
          company: editForm.company || null,
          phone: editForm.phone,
          whatsappNumber: editForm.whatsappNumber || null,
          email: editForm.email || null,
          city: editForm.city || null,
          state: stateObj?.name ?? null,
          stateCode: editForm.stateCode || null,
          sourceId: editForm.sourceId || null,
          customerType: editForm.customerType,
          priority: editForm.priority,
          estimatedQty: editForm.estimatedQty || null,
          estimatedValue: editForm.estimatedValue ? Number(editForm.estimatedValue) : null,
          assignedToId: editForm.assignedToId || null,
          productIds: editForm.productIds,
          notes: editForm.notes || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Update failed");
        return;
      }
      onLeadsChange(leads.map((x) => (x.id === detail.id ? data.lead : x)));
      setEditing(false);
      toast.success("Lead updated");
      await openLeadDetail(detail.id);
      void onSyncAll();
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleStageChange(targetStage: LeadStage) {
    if (!detail) return;
    if (targetStage === LeadStage.LOST) {
      setPendingStage(LeadStage.LOST);
      return;
    }
    await submitStageChange(targetStage);
  }

  async function submitStageChange(targetStage: LeadStage) {
    if (!detail) return;
    setUpdatingStage(true);
    try {
      const res = await fetch(`/api/crm/leads/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: targetStage,
          lostReasonId: targetStage === LeadStage.LOST ? lostReasonId || null : null,
          lostReasonNote: targetStage === LeadStage.LOST ? lostReasonNote || null : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to update stage");
        return;
      }
      setPendingStage("");
      onLeadsChange(leads.map((x) => (x.id === detail.id ? data.lead : x)));
      toast.success(`Stage moved to ${LEAD_STAGE_META[targetStage].label}`);
      await openLeadDetail(detail.id);
      void onSyncAll();
    } finally {
      setUpdatingStage(false);
    }
  }

  async function handleConvertToCustomer() {
    if (!detail) return;
    setConverting(true);
    try {
      const res = await fetch(`/api/crm/leads/${detail.id}/convert`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Conversion failed");
        return;
      }
      toast.success(`Converted to Customer (${data.customerCode})`);
      await openLeadDetail(detail.id);
      await onSyncAll();
    } finally {
      setConverting(false);
    }
  }

  async function handleDeleteLead() {
    if (!detail) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/crm/leads/${detail.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Delete failed");
        return;
      }
      onLeadsChange(leads.filter((x) => x.id !== detail.id));
      setDetailOpen(false);
      toast.success("Lead deleted");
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
        body: JSON.stringify({
          ...actForm,
          leadId: detail.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to log activity");
        return;
      }
      setActForm({ type: ActivityType.CALL, subject: "", outcome: "", description: "" });
      toast.success("Activity logged");
      await openLeadDetail(detail.id);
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
          notes: fuForm.notes || null,
          leadId: detail.id,
          assignedToId: detail.assignedTo?.id ?? null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to schedule follow-up");
        return;
      }
      toast.success("Follow-up scheduled");
      await openLeadDetail(detail.id);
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
      toast.error("Failed to update follow-up");
      return;
    }
    toast.success("Follow-up completed");
    if (detail) await openLeadDetail(detail.id);
    void onSyncAll();
  }

  function getLeadWhatsAppHref(l: Pick<LeadRowDTO, "name" | "phone" | "whatsappNumber" | "products">) {
    const msg = renderWhatsAppTemplate(masters.company.whatsappTemplates.leadIntro, {
      name: l.name,
      products: l.products.map((p) => p.name).join(", ") || "Joyous construction chemicals",
    });
    return buildWhatsAppUrl(l.whatsappNumber || l.phone, msg);
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search leads, email, inquiry text…"
                className="pl-9"
              />
            </div>
            <Button type="button" variant={websiteOnly ? "default" : "outline"}
              aria-pressed={websiteOnly} onClick={() => setWebsiteOnly(value => !value)}>
              Website inquiries
            </Button>
            <Select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="w-36"
            >
              <option value="ALL">All Priorities</option>
              {(Object.keys(PRIORITY_META) as Priority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_META[p].label}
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

            {permissions.canWriteLeads && (
              <Button variant="accent" onClick={() => setAddOpen(true)}>
                <Plus className="h-4 w-4" /> Add Lead
              </Button>
            )}
          </div>
        </div>

        {/* Stage Pills */}
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
          {[
            { key: "ACTIVE", label: "Active" },
            { key: "ALL", label: "All" },
            ...STAGE_ORDER.map((s) => ({ key: s, label: LEAD_STAGE_META[s].label })),
          ].map((item) => {
            const active = stageFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setStageFilter(item.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                    active ? "bg-amber-600 text-white" : "bg-white text-slate-700"
                  }`}
                >
                  {stageCounts[item.key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Results */}
      {filteredLeads.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No leads match the current filters.
        </div>
      ) : viewMode === "bar" ? (
        <div className="space-y-2.5">
          {filteredLeads.map((lead) => {
            const st = LEAD_STAGE_META[lead.stage];
            const pr = PRIORITY_META[lead.priority as Priority] ?? PRIORITY_META.MEDIUM;
            return (
              <div
                key={lead.id}
                onClick={() => void openLeadDetail(lead.id)}
                className="group flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs transition-all hover:border-amber-400 hover:shadow-md cursor-pointer"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                      {lead.leadNumber}
                    </span>
                    <span className="font-semibold text-slate-900 group-hover:text-amber-700">
                      {lead.name}
                    </span>
                    {lead.company && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                        <Building2 className="h-3.5 w-3.5 text-slate-400" />
                        {lead.company}
                      </span>
                    )}
                    <Badge variant={st.variant}>{st.label}</Badge>
                    <Badge variant={pr.variant}>{pr.label}</Badge>
                    {lead.convertedCustomerId && (
                      <Badge variant="success">Converted</Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5" /> {lead.phone}
                    </span>
                    {(lead.city || lead.state) && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {[lead.city, lead.state].filter(Boolean).join(", ")}
                      </span>
                    )}
                    <span>
                      {CUSTOMER_TYPE_LABELS[lead.customerType as CustomerType] ?? lead.customerType}
                    </span>
                    {lead.source && <span>Source: {lead.source.label}</span>}
                    {lead.assignedTo && <span>Owner: {lead.assignedTo.name}</span>}
                  </div>
                </div>

                <div
                  className="flex flex-wrap items-center gap-3 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="text-right">
                    <p className="text-sm font-semibold text-slate-900">
                      {lead.estimatedValue != null ? formatINR(lead.estimatedValue) : "—"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {lead.estimatedQty || formatDateIN(lead.updatedAt)}
                    </p>
                  </div>
                  <a
                    href={getLeadWhatsAppHref(lead)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    title="WhatsApp"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </a>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void openLeadDetail(lead.id)}
                  >
                    Open
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Lead #</TableHead>
                <TableHead>Contact / Company</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>City / State</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead className="text-right">Est. Value</TableHead>
                <TableHead>Owner</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredLeads.map((lead) => {
                const st = LEAD_STAGE_META[lead.stage];
                const pr = PRIORITY_META[lead.priority as Priority] ?? PRIORITY_META.MEDIUM;
                return (
                  <TableRow
                    key={lead.id}
                    onClick={() => void openLeadDetail(lead.id)}
                    className="cursor-pointer"
                  >
                    <TableCell className="font-mono text-xs font-semibold text-amber-700">
                      {lead.leadNumber}
                    </TableCell>
                    <TableCell>
                      <p className="font-medium text-slate-900">{lead.name}</p>
                      {lead.source?.label === "Website" && <p className="text-xs text-blue-700">Website</p>}
                      {lead.company && <p className="text-xs text-slate-500">{lead.company}</p>}
                    </TableCell>
                    <TableCell className="text-xs">{lead.phone}</TableCell>
                    <TableCell className="text-xs">
                      {[lead.city, lead.state].filter(Boolean).join(", ") || "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={st.variant}>{st.label}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={pr.variant}>{pr.label}</Badge>
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {lead.estimatedValue != null ? formatINR(lead.estimatedValue) : "—"}
                    </TableCell>
                    <TableCell className="text-xs">{lead.assignedTo?.name ?? "Unassigned"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Add Lead Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add New Lead</DialogTitle>
            <DialogDescription>
              Capture inquiry details and assign to a sales owner.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateLead} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <Label>Contact Name *</Label>
                <Input
                  required
                  value={addForm.name}
                  onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                  placeholder="e.g. Bhavesh Trivedi"
                />
              </div>
              <div className="space-y-1">
                <Label>Company / Firm</Label>
                <Input
                  value={addForm.company}
                  onChange={(e) => setAddForm({ ...addForm, company: e.target.value })}
                  placeholder="e.g. Trivedi Tiles & Bath"
                />
              </div>
              <div className="space-y-1">
                <Label>Phone *</Label>
                <Input
                  required
                  value={addForm.phone}
                  onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                  placeholder="+91-9825000000"
                />
              </div>
              <div className="space-y-1">
                <Label>Email</Label>
                <Input
                  type="email"
                  value={addForm.email}
                  onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  placeholder="contact@firm.in"
                />
              </div>
              <div className="space-y-1">
                <Label>City</Label>
                <Input
                  value={addForm.city}
                  onChange={(e) => setAddForm({ ...addForm, city: e.target.value })}
                  placeholder="Ahmedabad"
                />
              </div>
              <div className="space-y-1">
                <Label>State</Label>
                <Select
                  value={addForm.stateCode}
                  onChange={(e) => setAddForm({ ...addForm, stateCode: e.target.value })}
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} - {s.name}
                    </option>
                  ))}
                </Select>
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
                <Label>Lead Source</Label>
                <Select
                  value={addForm.sourceId}
                  onChange={(e) => setAddForm({ ...addForm, sourceId: e.target.value })}
                >
                  <option value="">Select source...</option>
                  {masters.leadSources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Priority</Label>
                <Select
                  value={addForm.priority}
                  onChange={(e) => setAddForm({ ...addForm, priority: e.target.value as Priority })}
                >
                  {(Object.keys(PRIORITY_META) as Priority[]).map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_META[p].label}
                    </option>
                  ))}
                </Select>
              </div>
              {permissions.canAssignOwner && (
                <div className="space-y-1">
                  <Label>Assigned To</Label>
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
              <div className="space-y-1">
                <Label>Estimated Qty</Label>
                <Input
                  value={addForm.estimatedQty}
                  onChange={(e) => setAddForm({ ...addForm, estimatedQty: e.target.value })}
                  placeholder="e.g. 500 bags"
                />
              </div>
              <div className="space-y-1">
                <Label>Estimated Value (₹)</Label>
                <Input
                  type="number"
                  min={0}
                  value={addForm.estimatedValue}
                  onChange={(e) => setAddForm({ ...addForm, estimatedValue: e.target.value })}
                  placeholder="250000"
                />
              </div>
              <div className="space-y-1">
                <Label>WhatsApp number</Label>
                <Input type="tel" value={addForm.whatsappNumber}
                  onChange={(e) => setAddForm({ ...addForm, whatsappNumber: e.target.value })} />
              </div>
            </div>

            {masters.products.length > 0 && (
              <div className="space-y-1.5">
                <Label>Interested Products</Label>
                <div className="flex flex-wrap gap-1.5">
                  {masters.products.map((p) => {
                    const selected = addForm.productIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          toggleProduct(addForm.productIds, p.id, (next) =>
                            setAddForm({ ...addForm, productIds: next })
                          )
                        }
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                          selected
                            ? "border-amber-600 bg-amber-50 text-amber-800"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label>Requirement Notes</Label>
              <Textarea
                rows={2}
                value={addForm.notes}
                onChange={(e) => setAddForm({ ...addForm, notes: e.target.value })}
                placeholder="Project requirement, delivery location, or discussion notes..."
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Lead
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Lead Detail Dialog */}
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
                    {detail.leadNumber}
                  </span>
                  <DialogTitle>{detail.name}</DialogTitle>
                  <Badge variant={LEAD_STAGE_META[detail.stage].variant}>
                    {LEAD_STAGE_META[detail.stage].label}
                  </Badge>
                </div>
                <DialogDescription>
                  {[
                    detail.company,
                    [detail.city, detail.state].filter(Boolean).join(", "),
                    detail.phone,
                  ]
                    .filter(Boolean)
                    .join(" • ")}
                </DialogDescription>
              </DialogHeader>

              {/* Action Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {permissions.canWriteLeads && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-slate-600">Stage:</span>
                      <Select
                        value={pendingStage || detail.stage}
                        disabled={updatingStage}
                        onChange={(e) => void handleStageChange(e.target.value as LeadStage)}
                        className="h-8 w-44 text-xs"
                      >
                        {STAGE_ORDER.map((s) => (
                          <option key={s} value={s}>
                            {LEAD_STAGE_META[s].label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                  <a
                    href={getLeadWhatsAppHref(detail)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                  </a>
                  {permissions.canWriteQuotes && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDetailOpen(false);
                        onCreateQuote({
                          leadId: detail.id,
                          customerId: detail.convertedCustomerId ?? undefined,
                          partyName: detail.company || detail.name,
                          partyState: detail.state,
                          partyStateCode: detail.stateCode,
                        });
                      }}
                    >
                      <FileText className="h-3.5 w-3.5" /> New Quote
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {permissions.canWriteCustomers && !detail.convertedCustomerId && (
                    <Button
                      size="sm"
                      variant="accent"
                      disabled={converting}
                      onClick={handleConvertToCustomer}
                    >
                      {converting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserCheck className="h-3.5 w-3.5" />
                      )}
                      Convert to Customer
                    </Button>
                  )}
                  {detail.convertedCustomer && (
                    <Badge variant="success">
                      Customer: {detail.convertedCustomer.customerCode}
                    </Badge>
                  )}
                  {permissions.canWriteLeads && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing((v) => !v)}
                    >
                      <Pencil className="h-3.5 w-3.5" /> {editing ? "View" : "Edit"}
                    </Button>
                  )}
                  {permissions.canDeleteLeads &&
                    (confirmDelete ? (
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={deleting}
                        onClick={handleDeleteLead}
                      >
                        {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Confirm Delete
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    ))}
                </div>
              </div>

              {/* Lost Reason confirmation prompt */}
              {pendingStage === LeadStage.LOST && (
                <div className="rounded-lg border border-red-200 bg-red-50/70 p-3 space-y-2.5">
                  <p className="text-xs font-semibold text-red-800">
                    Select Lost Reason before closing this lead
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <Select
                      value={lostReasonId}
                      onChange={(e) => setLostReasonId(e.target.value)}
                    >
                      {masters.lostReasons.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </Select>
                    <Input
                      value={lostReasonNote}
                      onChange={(e) => setLostReasonNote(e.target.value)}
                      placeholder="Optional note..."
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPendingStage("")}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={updatingStage}
                      onClick={() => void submitStageChange(LeadStage.LOST)}
                    >
                      Confirm Lost
                    </Button>
                  </div>
                </div>
              )}

              {editing ? (
                <form onSubmit={handleSaveEdit} className="space-y-3 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Name *</Label>
                      <Input
                        required
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Company</Label>
                      <Input
                        value={editForm.company}
                        onChange={(e) => setEditForm({ ...editForm, company: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Phone *</Label>
                      <Input
                        required
                        value={editForm.phone}
                        onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Email</Label>
                      <Input
                        type="email"
                        value={editForm.email}
                        onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>City</Label>
                      <Input
                        value={editForm.city}
                        onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>State</Label>
                      <Select
                        value={editForm.stateCode}
                        onChange={(e) => setEditForm({ ...editForm, stateCode: e.target.value })}
                      >
                        {INDIAN_STATES.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.code} - {s.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Priority</Label>
                      <Select
                        value={editForm.priority}
                        onChange={(e) =>
                          setEditForm({ ...editForm, priority: e.target.value as Priority })
                        }
                      >
                        {(Object.keys(PRIORITY_META) as Priority[]).map((p) => (
                          <option key={p} value={p}>
                            {PRIORITY_META[p].label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Estimated Value (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={editForm.estimatedValue}
                        onChange={(e) =>
                          setEditForm({ ...editForm, estimatedValue: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Estimated Qty</Label>
                      <Input
                        value={editForm.estimatedQty}
                        onChange={(e) =>
                          setEditForm({ ...editForm, estimatedQty: e.target.value })
                        }
                      />
                    </div>
                    {permissions.canAssignOwner && (
                      <div className="space-y-1">
                        <Label>Assigned To</Label>
                        <Select
                          value={editForm.assignedToId}
                          onChange={(e) =>
                            setEditForm({ ...editForm, assignedToId: e.target.value })
                          }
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
                    <div className="space-y-1">
                      <Label>WhatsApp number</Label>
                      <Input type="tel" value={editForm.whatsappNumber}
                        onChange={(e) => setEditForm({ ...editForm, whatsappNumber: e.target.value })} />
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
                      <Label>Lead Source</Label>
                      <Select
                        value={editForm.sourceId}
                        onChange={(e) => setEditForm({ ...editForm, sourceId: e.target.value })}
                      >
                        <option value="">Select source...</option>
                        {masters.leadSources.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                  {masters.products.length > 0 && (
                    <div className="space-y-1.5">
                      <Label>Interested Products</Label>
                      <div className="flex flex-wrap gap-1.5">
                        {masters.products.map((p) => {
                          const selected = editForm.productIds.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() =>
                                toggleProduct(editForm.productIds, p.id, (next) =>
                                  setEditForm({ ...editForm, productIds: next })
                                )
                              }
                              className={`rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                                selected
                                  ? "border-amber-600 bg-amber-50 text-amber-800"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              {p.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label>Notes</Label>
                    <Textarea
                      rows={2}
                      value={editForm.notes}
                      onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                    />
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
                  {/* Summary info strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-200 p-3 text-xs">
                    <div>
                      <p className="text-slate-400">Est. Value</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.estimatedValue != null ? formatINR(detail.estimatedValue) : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Est. Quantity</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.estimatedQty || "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Source</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.source?.label || "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Owner</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {detail.assignedTo?.name || "Unassigned"}
                      </p>
                    </div>
                    {detail.notes && (
                        <div className="col-span-2 sm:col-span-4 whitespace-pre-wrap [overflow-wrap:anywhere] border-t border-slate-100 pt-2 text-slate-600">
                        {detail.notes}
                      </div>
                    )}
                  </div>

                  {/* Detail Tabs */}
                  <Tabs defaultValue="activities">
                    <TabsList>
                      <TabsTrigger value="activities">
                        Activities ({detail.activities.length})
                      </TabsTrigger>
                      <TabsTrigger value="followups">
                        Follow-ups ({detail.followUps.length})
                      </TabsTrigger>
                      <TabsTrigger value="history">
                        {permissions.canReadQuotes ? `Quotes (${detail.quotations.length}) & History` : "History"}
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="activities" className="space-y-3">
                      {permissions.canWriteActivities && (
                        <form
                          onSubmit={handleAddActivity}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <Select
                              value={actForm.type}
                              onChange={(e) =>
                                setActForm({ ...actForm, type: e.target.value as ActivityType })
                              }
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
                              placeholder="Subject (e.g. Discussed rate)"
                              className="sm:col-span-2"
                            />
                          </div>
                          <div className="flex gap-2">
                            <Input
                              value={actForm.outcome}
                              onChange={(e) => setActForm({ ...actForm, outcome: e.target.value })}
                              placeholder="Outcome (optional)"
                            />
                            <Button type="submit" size="sm" variant="accent" disabled={savingAct}>
                              {savingAct && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              Log
                            </Button>
                          </div>
                        </form>
                      )}

                      <div className="space-y-2 max-h-56 overflow-y-auto">
                        {detail.activities.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">
                            No activities logged yet.
                          </p>
                        ) : (
                          detail.activities.map((a) => (
                            <div
                              key={a.id}
                              className="rounded-lg border border-slate-200 p-2.5 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900">
                                  {ACTIVITY_TYPE_LABELS[a.type]}: {a.subject}
                                </span>
                                <span className="text-slate-400">
                                  {formatDateTimeIN(a.activityDate)}
                                </span>
                              </div>
                              {a.outcome && (
                                <p className="text-slate-600">Outcome: {a.outcome}</p>
                              )}
                              {a.description && <p className="text-slate-500">{a.description}</p>}
                            </div>
                          ))
                        )}
                      </div>
                    </TabsContent>

                    <TabsContent value="followups" className="space-y-3">
                      {permissions.canWriteActivities && (
                        <form
                          onSubmit={handleScheduleFollowUp}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <Input
                              required
                              value={fuForm.title}
                              onChange={(e) => setFuForm({ ...fuForm, title: e.target.value })}
                              placeholder="Follow-up title"
                              className="sm:col-span-2"
                            />
                            <Input
                              aria-label="Due date and time (IST)" type="datetime-local"
                              required
                              value={fuForm.dueAt}
                              onChange={(e) => setFuForm({ ...fuForm, dueAt: e.target.value })}
                            />
                          </div>
                          <div className="flex justify-end">
                            <Button type="submit" size="sm" variant="accent" disabled={savingFu}>
                              <CalendarPlus className="h-3.5 w-3.5" /> Schedule Follow-up
                            </Button>
                          </div>
                        </form>
                      )}

                      <div className="space-y-2 max-h-56 overflow-y-auto">
                        {detail.followUps.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">
                            No follow-ups scheduled.
                          </p>
                        ) : (
                          detail.followUps.map((f) => {
                            const meta = FOLLOW_UP_STATUS_META[f.status];
                            return (
                              <div
                                key={f.id}
                                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 text-xs"
                              >
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-slate-900">{f.title}</span>
                                    <Badge variant={meta.variant}>{meta.label}</Badge>
                                  </div>
                                  <p className="text-slate-500 mt-0.5">
                                    Due: {formatDateTimeIN(f.dueAt)} &bull; {f.assignedTo.name}
                                  </p>
                                </div>
                                {f.status === FollowUpStatus.PENDING && permissions.canWriteActivities && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void handleCompleteFollowUp(f.id)}
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Done
                                  </Button>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </TabsContent>

                    <TabsContent value="history" className="space-y-3">
                      {detail.quotations.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-xs font-semibold text-slate-700">Quotations</p>
                          {detail.quotations.map((q) => (
                            <div
                              key={q.id}
                              className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                            >
                              <span className="font-mono font-semibold text-amber-700">
                                {q.quoteNumber}
                              </span>
                              <div className="flex items-center gap-2">
                                <Badge variant={QUOTATION_STATUS_META[q.status].variant}>
                                  {QUOTATION_STATUS_META[q.status].label}
                                </Badge>
                                <span className="font-semibold text-slate-900">
                                  {formatINR(q.grandTotal)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-slate-700">Stage History</p>
                        {detail.stageHistory.map((h) => (
                          <div
                            key={h.id}
                            className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                          >
                            <span>
                              {h.fromStage ? `${LEAD_STAGE_META[h.fromStage].label} → ` : ""}
                              <strong>{LEAD_STAGE_META[h.toStage].label}</strong>
                              {h.note ? ` (${h.note})` : ""}
                            </span>
                            <span className="text-slate-400">
                              {h.changedBy} &bull; {formatDateTimeIN(h.createdAt)}
                            </span>
                          </div>
                        ))}
                      </div>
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
