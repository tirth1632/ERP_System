"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Download,
  Edit2,
  MapPin,
  Send,
  XCircle,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  ExpenseWorkspacePayload,
} from "@/components/hrm/expenses/expense-types";
import {
  emptyDraftLine,
  mapClaimToDraftLines,
  type DraftExpenseLine,
} from "@/components/hrm/expenses/expense-form-helpers";
import { ExpenseClaimFormDialog } from "@/components/hrm/expenses/expense-claim-form-dialog";
import { QuickAddExpenseCard } from "@/components/hrm/expenses/quick-add-expense-card";

export const CLAIM_STATUS_BADGE: Record<
  string,
  "secondary" | "warning" | "info" | "success" | "destructive"
> = {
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
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingClaimId, setEditingClaimId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [periodFrom, setPeriodFrom] = useState(today);
  const [periodTo, setPeriodTo] = useState(today);
  const [lines, setLines] = useState<DraftExpenseLine[]>([emptyDraftLine()]);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedVisitId && !data.readOnly) {
      const fv = data.masters.fieldVisits.find((v) => v.id === preselectedVisitId);
      const visitDate = fv?.visitDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      setEditingClaimId(null);
      setTitle(fv ? `Field Visit Expense — ${fv.customerName}` : "Field Visit Expense");
      setPeriodFrom(visitDate);
      setPeriodTo(visitDate);
      setLines([
        emptyDraftLine({
          lineDate: visitDate,
          category: "FUEL",
          fieldVisitId: preselectedVisitId,
          customerId: fv?.customerId || "",
          claimedKm: fv?.gpsRefKm ? String(fv.gpsRefKm) : "",
          description: fv ? `Travel / fuel for visit to ${fv.customerName}` : "Field visit fuel",
          meta: {
            startPlace: "Office / Base",
            endPlace: fv?.customerName || "",
          },
        }),
      ]);
      setBuilderOpen(true);
    }
  }, [preselectedVisitId, data.masters.fieldVisits, data.readOnly]);

  const openNewClaim = () => {
    const d = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    setEditingClaimId(null);
    setTitle("");
    setPeriodFrom(d);
    setPeriodTo(d);
    setLines([emptyDraftLine({ lineDate: d })]);
    setBuilderOpen(true);
  };

  const openEditClaim = (c: ExpenseClaimItem) => {
    setEditingClaimId(c.id);
    setTitle(c.title);
    setPeriodFrom(c.periodFrom || c.expenseDate);
    setPeriodTo(c.periodTo || c.expenseDate);
    setLines(mapClaimToDraftLines(c));
    setBuilderOpen(true);
  };

  const submitDraftDirect = async (c: ExpenseClaimItem) => {
    setSubmittingId(c.id);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SUBMIT_DRAFT", claimId: c.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed submitting claim");
      toast.success(`${c.claimNumber} submitted for approval.`);
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not submit draft");
    } finally {
      setSubmittingId(null);
    }
  };

  const withdrawClaim = async (c: ExpenseClaimItem) => {
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REVIEW_CLAIM",
          claimId: c.id,
          decision: "WITHDRAW",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Cannot withdraw");
      toast.success(`${c.claimNumber} withdrawn. You can now edit and re-submit.`);
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    }
  };

  return (
    <div className="space-y-4">
      {!data.readOnly && <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <QuickAddExpenseCard
          data={data}
          onOpenFullBuilder={openNewClaim}
          onSaved={onReload}
        />

        {/* Field Visits Direct Trigger */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-teal-600" /> Add Expense to Field Visit
            </CardTitle>
            <CardDescription>
              Auto-links visit date, CRM customer &amp; estimated travel distance.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5 max-h-44 overflow-y-auto text-xs">
            {data.masters.fieldVisits.length === 0 ? (
              <p className="text-slate-500">No recent field visits logged.</p>
            ) : (
              data.masters.fieldVisits.slice(0, 6).map((fv) => (
                <div key={fv.id} className="flex items-center justify-between border-b pb-1.5">
                  <div className="truncate pr-2">
                    <div className="font-medium truncate">
                      {fv.visitDate} &bull; {fv.customerName}
                    </div>
                    {fv.gpsRefKm && (
                      <div className="text-[10px] text-teal-700">
                        GPS Ref: ~{fv.gpsRefKm} km round-trip
                      </div>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px] shrink-0"
                    onClick={() => {
                      setEditingClaimId(null);
                      setTitle(`Visit Expense — ${fv.customerName}`);
                      setPeriodFrom(fv.visitDate);
                      setPeriodTo(fv.visitDate);
                      setLines([
                        emptyDraftLine({
                          lineDate: fv.visitDate,
                          category: "FUEL",
                          fieldVisitId: fv.id,
                          customerId: fv.customerId || "",
                          description: `Fuel / visit expenses for ${fv.customerName}`,
                          meta: {
                            startPlace: "Office / Base",
                            endPlace: fv.customerName,
                          },
                        }),
                      ]);
                      setBuilderOpen(true);
                    }}
                  >
                    + Add expense
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Expense Claims ({data.claims.length})</CardTitle>
          <CardDescription>
            Outstanding Advance Balance:{" "}
            <strong>{formatINR(data.myAdvanceOutstanding)}</strong>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table className="joy-list">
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
              {!data.claims.length && <TableRow><TableCell colSpan={7} className="text-center text-slate-500">No claims to show</TableCell></TableRow>}
              {data.claims.map((c) => {
                const isOwner = !data.readOnly && c.employeeId === data.actorEmployeeId;
                const canEdit =
                  isOwner &&
                  (c.status === "DRAFT" || c.status === "SENT_BACK" || c.status === "WITHDRAWN");
                const canOneClickSubmit = isOwner && c.status === "DRAFT";
                const canWithdraw = isOwner && c.status === "PENDING_MANAGER";

                return (
                  <TableRow key={c.id}>
                    <TableCell className="text-xs">
                      <div className="font-mono font-semibold">{c.claimNumber}</div>
                      <div className="text-slate-500">
                        {c.periodFrom && c.periodTo && c.periodFrom !== c.periodTo
                          ? `${c.periodFrom} – ${c.periodTo}`
                          : c.expenseDate}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="font-medium">{c.employeeName}</div>
                      <div className="text-slate-500">
                        {c.departmentName} (Grade {c.employeeGrade})
                      </div>
                    </TableCell>
                    <TableCell className="text-xs max-w-xs">
                      <div className="font-medium text-sm">{c.title}</div>
                      {c.customer && <p className="text-xs text-slate-500">{c.customer.companyName}</p>}
                      <div className="text-slate-500">
                        {c.lines.length} item(s) &bull; {c.category}
                      </div>
                      {c.fieldVisit && (
                        <Badge variant="info" className="mt-0.5 text-[10px]">
                          Visit: {c.fieldVisit.customerName}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell data-label="Claimed / approved" className="text-right text-xs">
                      <div className="font-semibold">{formatINR(c.amount)}</div>
                      {c.approvedAmount !== c.amount && (
                        <div className="text-amber-700 font-medium">
                          App: {formatINR(c.approvedAmount)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {c.policyFlags.length === 0 ? (
                        <Badge variant="success">Clean</Badge>
                      ) : (
                        <div className="space-y-0.5">
                          {c.policyFlags.slice(0, 2).map((f, fi) => (
                            <Badge
                              key={fi}
                              variant={
                                f.severity === "BLOCK"
                                  ? "destructive"
                                  : f.severity === "WARN"
                                  ? "warning"
                                  : "secondary"
                              }
                              className="mr-1"
                            >
                              {f.code}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs space-y-0.5">
                      <Badge variant={CLAIM_STATUS_BADGE[c.status] || "secondary"}>
                        {c.status.replaceAll("_", " ").toLowerCase()}
                      </Badge>
                      {c.payoutRef && (
                        <div className="text-[10px] text-slate-500">Ref: {c.payoutRef}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right space-x-1 whitespace-nowrap">
                      {canOneClickSubmit && (
                        <Button
                          size="sm"
                          disabled={submittingId === c.id}
                          onClick={() => void submitDraftDirect(c)}
                          title="Submit Draft"
                        >
                          <Send className="mr-1 h-3 w-3" />
                          {submittingId === c.id ? "Submitting..." : "Submit"}
                        </Button>
                      )}
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEditClaim(c)}
                          title="Edit Claim"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canWithdraw && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void withdrawClaim(c)}
                          title="Withdraw to edit & resubmit"
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5 text-rose-600" />
                          Withdraw
                        </Button>
                      )}
                      {(c.status === "APPROVED" || c.status === "PAID") && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            window.open(
                              `/api/hrm/expenses/export?type=PAYOUT_STATEMENT_PDF&format=PDF&claimId=${c.id}`,
                              "_blank"
                            )
                          }
                        >
                          <Download className="mr-1 h-3.5 w-3.5" /> Statement
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <ExpenseClaimFormDialog
        open={builderOpen}
        onOpenChange={(o) => {
          setBuilderOpen(o);
          if (!o) onClearPreselectedVisit?.();
        }}
        data={data}
        editingClaimId={editingClaimId}
        title={title}
        setTitle={setTitle}
        periodFrom={periodFrom}
        setPeriodFrom={setPeriodFrom}
        periodTo={periodTo}
        setPeriodTo={setPeriodTo}
        lines={lines}
        setLines={setLines}
        onSaved={() => {
          setEditingClaimId(null);
          onClearPreselectedVisit?.();
          onReload();
        }}
      />
    </div>
  );
}
