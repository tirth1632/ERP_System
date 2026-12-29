"use client";

import { useEffect, useMemo, useState } from "react";
import { FollowUpStatus } from "@prisma/client";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  Loader2,
  MessageCircle,
  Plus,
  Trash2,
  XCircle,
} from "lucide-react";
import { buildWhatsAppUrl, renderWhatsAppTemplate } from "@/lib/phone";
import { formatDateTimeIN } from "@/lib/utils";
import {
  FOLLOW_UP_STATUS_META,
  isFollowUpDueTodayOrOverdue,
  isFollowUpOverdue,
} from "@/modules/crm/calculations";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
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
  FollowUpRowDTO,
  LeadRowDTO,
} from "@/components/crm/crm-types";

export function FollowUpsTab({
  followUps,
  leads,
  customers,
  masters,
  permissions,
  onFollowUpsChange,
  onSyncAll,
}: {
  followUps: FollowUpRowDTO[];
  leads: LeadRowDTO[];
  customers: CustomerRowDTO[];
  masters: CrmMastersDTO;
  permissions: CrmPermissions;
  onFollowUpsChange: (next: FollowUpRowDTO[]) => void;
  onSyncAll: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<"DUE" | "PENDING" | "COMPLETED" | "ALL">("PENDING");
  const [addOpen, setAddOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const defaultDue = () => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    d.setTime(d.getTime() + 330 * 60000);
    d.setUTCMinutes(0, 0, 0);
    return d.toISOString().slice(0, 16);
  };

  const [form, setForm] = useState({
    title: "",
    dueAt: defaultDue(),
    linkTarget: "",
    assignedToId: masters.assignees[0]?.id ?? "",
    notes: "",
  });

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const counts = useMemo(() => {
    let due = 0;
    let pending = 0;
    let completed = 0;
    for (const f of followUps) {
      if (f.status === FollowUpStatus.PENDING) {
        pending++;
        if (isFollowUpDueTodayOrOverdue(f.dueAt, f.status, now)) due++;
      } else if (f.status === FollowUpStatus.COMPLETED) {
        completed++;
      }
    }
    return { DUE: due, PENDING: pending, COMPLETED: completed, ALL: followUps.length };
  }, [followUps, now]);

  const visible = useMemo(() => {
    return followUps.filter((f) => {
      if (filter === "DUE") return isFollowUpDueTodayOrOverdue(f.dueAt, f.status, now);
      if (filter === "PENDING") return f.status === FollowUpStatus.PENDING;
      if (filter === "COMPLETED") return f.status === FollowUpStatus.COMPLETED;
      return true;
    });
  }, [followUps, filter, now]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      let leadId: string | null = null;
      let customerId: string | null = null;
      if (form.linkTarget.startsWith("lead:")) leadId = form.linkTarget.slice(5);
      if (form.linkTarget.startsWith("cust:")) customerId = form.linkTarget.slice(5);

      const res = await fetch("/api/crm/follow-ups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title,
          dueAt: new Date(form.dueAt + "+05:30").toISOString(),
          notes: form.notes || null,
          leadId,
          customerId,
          assignedToId: form.assignedToId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to add follow-up");
        return;
      }
      onFollowUpsChange([data.followUp, ...followUps]);
      setForm({
        title: "",
        dueAt: defaultDue(),
        linkTarget: "",
        assignedToId: masters.assignees[0]?.id ?? "",
        notes: "",
      });
      setAddOpen(false);
      toast.success("Follow-up scheduled");
      void onSyncAll();
    } finally {
      setCreating(false);
    }
  }

  async function handleStatusChange(id: string, status: FollowUpStatus) {
    setBusyId(id);
    try {
      const res = await fetch("/api/crm/follow-ups", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          status,
          logActivity: status === FollowUpStatus.COMPLETED,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to update follow-up");
        return;
      }
      onFollowUpsChange(followUps.map((f) => (f.id === id ? data.followUp : f)));
      toast.success(
        status === FollowUpStatus.COMPLETED
          ? "Follow-up completed"
          : status === FollowUpStatus.CANCELLED
          ? "Follow-up cancelled"
          : "Follow-up reopened"
      );
      void onSyncAll();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/crm/follow-ups?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error("Failed to delete follow-up");
        return;
      }
      onFollowUpsChange(followUps.filter((f) => f.id !== id));
      toast.success("Follow-up deleted");
      void onSyncAll();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: "DUE", label: "Due Today & Overdue" },
              { key: "PENDING", label: "All Pending" },
              { key: "COMPLETED", label: "Completed" },
              { key: "ALL", label: "All" },
            ] as const
          ).map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`rounded-full px-1.5 text-[10px] ${
                    active ? "bg-amber-600 text-white" : "bg-white text-slate-700"
                  }`}
                >
                  {counts[item.key]}
                </span>
              </button>
            );
          })}
        </div>

        {permissions.canWriteActivities && (
          <Button variant="accent" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" /> New Follow-up
          </Button>
        )}
      </div>

      {/* List */}
      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No follow-ups in this view.
        </div>
      ) : (
        <div className="space-y-2.5">
          {visible.map((fu) => {
            const overdue = isFollowUpOverdue(fu.dueAt, fu.status);
            const meta = FOLLOW_UP_STATUS_META[fu.status];
            const contactPhone = fu.lead?.phone || fu.customer?.phone;
            const contactName = fu.lead?.name || fu.customer?.companyName || "";
            const isBusy = busyId === fu.id;

            return (
              <div
                key={fu.id}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3.5 shadow-2xs ${
                  overdue ? "border-red-200 bg-red-50/20" : "border-slate-200"
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{fu.title}</span>
                    {overdue ? (
                      <Badge variant="destructive">Overdue</Badge>
                    ) : (
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                    )}
                    {fu.lead && (
                      <Badge variant="outline">
                        Lead: {fu.lead.leadNumber} • {fu.lead.name}
                      </Badge>
                    )}
                    {fu.customer && (
                      <Badge variant="info">
                        Customer: {fu.customer.customerCode} • {fu.customer.companyName}
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="h-3.5 w-3.5" />
                      Due: {formatDateTimeIN(fu.dueAt)}
                    </span>
                    <span>Owner: {fu.assignedTo.name}</span>
                    {fu.completedAt && (
                      <span>Completed: {formatDateTimeIN(fu.completedAt)}</span>
                    )}
                  </div>
                  {fu.notes && <p className="text-xs text-slate-600">{fu.notes}</p>}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {contactPhone && (
                    <a
                      href={buildWhatsAppUrl(
                        contactPhone,
                        renderWhatsAppTemplate(masters.company.whatsappTemplates.followUp, {
                          name: contactName,
                        })
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      title="Send WhatsApp Follow-up"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </a>
                  )}
                  {permissions.canWriteActivities && fu.status === FollowUpStatus.PENDING && (
                    <>
                      <Button
                        size="sm"
                        variant="accent"
                        disabled={isBusy}
                        onClick={() => void handleStatusChange(fu.id, FollowUpStatus.COMPLETED)}
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        Done
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleStatusChange(fu.id, FollowUpStatus.CANCELLED)}
                        title="Cancel follow-up"
                      >
                        <XCircle className="h-3.5 w-3.5 text-slate-500" />
                      </Button>
                    </>
                  )}
                  {permissions.canWriteActivities && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      className="text-red-600 hover:bg-red-50"
                      onClick={() => void handleDelete(fu.id)}
                      title="Delete follow-up"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* New Follow-up Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Schedule Follow-up</DialogTitle>
            <DialogDescription>
              Set a call, site visit, or quote reminder linked to a lead or customer.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div className="space-y-1">
              <Label>Task / Reminder Title *</Label>
              <Input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Call regarding quotation approval"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Due date &amp; time (IST) *</Label>
                <Input
                  type="datetime-local"
                  required
                  value={form.dueAt}
                  onChange={(e) => setForm({ ...form, dueAt: e.target.value })}
                />
              </div>
              {permissions.canAssignOwner && (
                <div className="space-y-1">
                  <Label>Assigned To</Label>
                  <Select
                    value={form.assignedToId}
                    onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}
                  >
                    {masters.assignees.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label>Link to Lead / Customer</Label>
              <Select
                value={form.linkTarget}
                onChange={(e) => setForm({ ...form, linkTarget: e.target.value })}
              >
                <option value="">General reminder (unlinked)</option>
                {leads.length > 0 && (
                  <optgroup label="Leads">
                    {leads.map((l) => (
                      <option key={l.id} value={`lead:${l.id}`}>
                        {l.leadNumber} — {l.name}
                        {l.company ? ` (${l.company})` : ""}
                      </option>
                    ))}
                  </optgroup>
                )}
                {customers.length > 0 && (
                  <optgroup label="Customers">
                    {customers.map((c) => (
                      <option key={c.id} value={`cust:${c.id}`}>
                        {c.customerCode} — {c.companyName}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            </div>

            <div className="space-y-1">
              <Label>Notes</Label>
              <Textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Agenda or context..."
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Follow-up
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
