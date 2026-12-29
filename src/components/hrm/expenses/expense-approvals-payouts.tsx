"use client";

import { previewPayments } from "@/modules/hrm/expenses/payment-preview";

import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Download,
  Eye,
  Loader2,
  Plus,
  RotateCcw,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";
import { CLAIM_STATUS_BADGE } from "@/components/hrm/expenses/expense-claims-subtab";
import type {
  ExpenseClaimItem,
  ExpenseWorkspacePayload,
} from "@/components/hrm/expenses/expense-types";

function canReview(data: ExpenseWorkspacePayload, item: { employeeId: string; status: string }) {
  if (item.employeeId === data.actorEmployeeId) return false;
  if (item.status === "PENDING_MANAGER") return data.canApproveManager;
  if (item.status === "PENDING_ACCOUNTS") return data.canApproveAccounts;
  return item.status === "PENDING_HR" && data.actorHrmRole === "HR_ADMIN";
}

export function ApprovalsSubtab({
  data,
  onReload,
}: {
  data: ExpenseWorkspacePayload;
  onReload: () => void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectClaim, setInspectClaim] = useState<ExpenseClaimItem | null>(null);
  const [lineEdits, setLineEdits] = useState<Record<string, { status: "APPROVED" | "REDUCED" | "REJECTED"; amount: string; reason: string }>>({});
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);

  const pendingQueue = data.claims.filter(
    (c) => canReview(data, c)
  );

  const openInspector = (c: ExpenseClaimItem) => {
    const map: Record<string, { status: "APPROVED" | "REDUCED" | "REJECTED"; amount: string; reason: string }> = {};
    c.lines.forEach((l) => {
      if (l.id) {
        map[l.id] = {
          status: (l.status === "REDUCED" || l.status === "REJECTED" ? l.status : "APPROVED") as "APPROVED" | "REDUCED" | "REJECTED",
          amount: String(l.approvedAmount),
          reason: l.decisionReason || "",
        };
      }
    });
    setLineEdits(map);
    setComment("");
    setInspectClaim(c);
  };

  const submitDecision = async (decision: "APPROVE" | "REJECT" | "SEND_BACK") => {
    if (!inspectClaim) return;
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REVIEW_CLAIM",
          claimId: inspectClaim.id,
          decision,
          comment,
          lineDecisions: Object.entries(lineEdits).map(([lineId, v]) => ({
            lineId,
            status: v.status,
            approvedAmount: Number(v.amount),
            reason: v.reason,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Decision failed");
      toast.success(`Claim ${inspectClaim.claimNumber}: ${decision} saved.`);
      setInspectClaim(null);
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const bulkApprove = async () => {
    if (selectedIds.length === 0) return;
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "BULK_APPROVE", claimIds: selectedIds }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Bulk approve failed");
      toast.success(`Bulk-approved ${json.approvedCount} clean claim(s).`);
      setSelectedIds([]);
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Waiting for review ({pendingQueue.length})</h3>
          <p className="text-xs text-slate-500">Managers review first, then Accounts. Claims over {formatINR(data.policy.stage3ApprovalLimit)} also need HR approval.</p>
        </div>
        {selectedIds.length > 0 && (
          <Button size="sm" onClick={bulkApprove} disabled={saving}>
            <CheckCircle2 className="mr-1.5 h-4 w-4" /> Bulk Approve Clean ({selectedIds.length})
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="pt-4">
          <Table className="joy-list">
            <TableHeader>
              <TableRow>
                <TableHead className="w-8"></TableHead>
                <TableHead>Claim # &amp; Employee</TableHead>
                <TableHead>Submitted / Field Visit</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Policy Check</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="text-right">Review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pendingQueue.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-8">No pending claims in queue.</TableCell></TableRow>
              ) : pendingQueue.map((c) => {
                const isClean = !data.readOnly && c.policyFlags.length === 0 && c.employeeId !== data.actorEmployeeId;
                return (
                  <TableRow key={c.id}>
                    <TableCell>
                      {isClean && (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(c.id)}
                          onChange={(e) =>
                            setSelectedIds(
                              e.target.checked ? [...selectedIds, c.id] : selectedIds.filter((id) => id !== c.id)
                            )
                          }
                        />
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="font-mono font-semibold">{c.claimNumber}</div>
                      <div className="font-medium text-sm">{c.employeeName}</div>
                      <div className="text-slate-500">{c.departmentName}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div>{c.title}</div>
                      <div className="text-slate-500">Submitted: {c.submittedAt} {c.escalatedAt && <Badge variant="destructive" className="ml-1">Escalated</Badge>}</div>
                      {c.fieldVisit && <div className="text-teal-700">Visit: {c.fieldVisit.customerName} ({c.fieldVisit.visitDate})</div>}
                    </TableCell>
                    <TableCell data-label="Amount" className="text-right font-semibold">{formatINR(c.amount)}</TableCell>
                    <TableCell className="text-xs">
                      {c.policyFlags.length === 0 ? <Badge variant="success">Clean</Badge> : (
                        <Badge variant="warning">{c.policyFlags.length} Flag(s)</Badge>
                      )}
                    </TableCell>
                    <TableCell><Badge variant={CLAIM_STATUS_BADGE[c.status] || "secondary"}>{c.status.replaceAll("_", " ").toLowerCase()}</Badge></TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => openInspector(c)}>
                        <Eye className="mr-1 h-3.5 w-3.5" /> Review
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Claim Detail & Line-Level Reduction Modal */}
      <Dialog open={Boolean(inspectClaim)} onOpenChange={(o) => !o && setInspectClaim(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{inspectClaim?.claimNumber} — {inspectClaim?.employeeName}</DialogTitle>
            <DialogDescription>
              {inspectClaim?.title} &bull; Claimed: {formatINR(inspectClaim?.amount ?? 0)} &bull; {inspectClaim?.settlementPreview.balanceLabel}
            </DialogDescription>
          </DialogHeader>
          {inspectClaim && (
            <div className="space-y-4 text-xs">
              {inspectClaim.policyFlags.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1 text-amber-950">
                  <div className="font-semibold flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 text-amber-600" /> Automated Policy Flags</div>
                  {inspectClaim.policyFlags.map((f, i) => (
                    <div key={i}><strong>[{f.severity}] {f.code}:</strong> {f.message}</div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <div className="font-semibold text-sm">Line Items &amp; Receipt Checks</div>
                {inspectClaim.lines.map((l) => (
                  <div key={l.id || l.lineDate} className="rounded border p-2.5 space-y-2">
                    <div className="flex flex-wrap justify-between gap-2">
                      <div>
                        <strong>{l.lineDate} &bull; {l.category}</strong> ({l.vendorName || "No Vendor"}) — {l.description}
                        {l.claimedKm && (
                          <div className="text-slate-600">
                            Distance claimed: <strong>{l.claimedKm} km</strong>{l.gpsRefKm ? ` vs GPS Ref: ${l.gpsRefKm} km` : ""}
                          </div>
                        )}
                      </div>
                      <div className="flex gap-2 items-center">
                        <span className="font-semibold">{formatINR(l.amount)}</span>
                        {l.receipts.map((r, ri) => (
                          <a key={ri} href={r.url} target="_blank" rel="noreferrer" className="text-blue-600 underline">Receipt {ri + 1}</a>
                        ))}
                      </div>
                    </div>
                    {l.id && lineEdits[l.id] && (
                      <div className="grid gap-2 sm:grid-cols-3 bg-slate-50 p-2 rounded">
                        <Select
                          value={lineEdits[l.id].status}
                          onChange={(e) => setLineEdits({ ...lineEdits, [l.id!]: { ...lineEdits[l.id!], status: e.target.value as "APPROVED" | "REDUCED" | "REJECTED" } })}
                        >
                          <option value="APPROVED">Approve Line</option>
                          <option value="REDUCED">Reduce Amount</option>
                          <option value="REJECTED">Reject Line</option>
                        </Select>
                        <Input
                          type="number"
                          disabled={lineEdits[l.id].status !== "REDUCED"}
                          value={lineEdits[l.id].amount}
                          onChange={(e) => setLineEdits({ ...lineEdits, [l.id!]: { ...lineEdits[l.id!], amount: e.target.value } })}
                        />
                        <Input
                          placeholder="Reason if reduced/rejected..."
                          value={lineEdits[l.id].reason}
                          onChange={(e) => setLineEdits({ ...lineEdits, [l.id!]: { ...lineEdits[l.id!], reason: e.target.value } })}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {inspectClaim.comments.length > 0 && (
                <div className="rounded border bg-slate-50 p-2.5 space-y-1">
                  <div className="font-semibold">Timeline &amp; Comments</div>
                  {inspectClaim.comments.map((cm) => (
                    <div key={cm.id}>{cm.actorName} ({cm.role}): {cm.text}</div>
                  ))}
                </div>
              )}

              <div>
                <Label>Approver Comment / Rejection or Send-Back Reason</Label>
                <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="Required for Send Back / Reject..." />
              </div>
            </div>
          )}
          {!data.readOnly && <DialogFooter className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => submitDecision("SEND_BACK")} disabled={saving}>Send Back</Button>
            <Button variant="destructive" onClick={() => submitDecision("REJECT")} disabled={saving}>Reject Claim</Button>
            <Button onClick={() => submitDecision("APPROVE")} disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Approve Stage
            </Button>
          </DialogFooter>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function AdvancesSubtab({
  data,
  onReload,
}: {
  data: ExpenseWorkspacePayload;
  onReload: () => void;
}) {
  const [reqOpen, setReqOpen] = useState(false);
  const [amount, setAmount] = useState("5000");
  const [purpose, setPurpose] = useState("");
  const [fromDate, setFromDate] = useState(new Date(Date.now() + 19800000).toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  const requestAdv = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "TRAVEL_ADVANCE",
          subAction: "REQUEST",
          amount: Number(amount),
          purpose,
          expectedFromDate: fromDate,
          expectedToDate: toDate,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Request failed");
      toast.success("Travel advance requested.");
      setReqOpen(false);
      setPurpose("");
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const reviewAdv = async (advanceId: string, subAction: "APPROVE" | "REJECT") => {
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "TRAVEL_ADVANCE", subAction, advanceId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed");
      toast.success(`Advance ${subAction === "APPROVE" ? "approved" : "rejected"}.`);
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Travel &amp; Tour Advances ({data.advances.length})</h3>
          <p className="text-xs text-slate-500">Claims submitted adjust against open advances. Unsettled balances beyond {data.policy.advanceSettlementDays} days flag for Payroll recovery.</p>
        </div>
        <Button size="sm" disabled={data.readOnly} onClick={() => setReqOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Request Travel Advance</Button>
      </div>

      <Card>
        <CardContent className="pt-4">
          <Table className="joy-list">
            <TableHeader><TableRow><TableHead>Adv #</TableHead><TableHead>Employee</TableHead><TableHead>Purpose &amp; Tour Dates</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Settled / Recovered</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {data.advances.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-mono text-xs">{a.advanceNumber}</TableCell>
                  <TableCell className="text-xs font-medium">{a.employeeName} ({a.empCode})</TableCell>
                  <TableCell className="text-xs"><div>{a.purpose}</div><div className="text-slate-500">{a.expectedFromDate} to {a.expectedToDate}</div></TableCell>
                  <TableCell data-label="Requested" className="text-right font-semibold">{formatINR(a.amount)}</TableCell>
                  <TableCell data-label="Settled" className="text-right text-xs">{formatINR(a.settledAmount + a.recoveredAmount)}</TableCell>
                  <TableCell data-label="Outstanding" className="text-right font-bold text-amber-800">{formatINR(a.remainingAmount)}</TableCell>
                  <TableCell><Badge variant={CLAIM_STATUS_BADGE[a.status] || "secondary"}>{a.status.replaceAll("_", " ").toLowerCase()}</Badge></TableCell>
                  <TableCell className="text-right space-x-1">
                    {!data.readOnly && canReview(data, a) && (
                      <>
                        <Button size="sm" onClick={() => reviewAdv(a.id, "APPROVE")}>Approve</Button>
                        <Button size="sm" variant="outline" onClick={() => reviewAdv(a.id, "REJECT")}>Reject</Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={reqOpen} onOpenChange={setReqOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Request Travel / Tour Advance</DialogTitle><DialogDescription>Separate from Payroll salary loans. Paid via Payouts batch and settled against future claims.</DialogDescription></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label>Advance Amount (INR)</Label><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
            <div><Label>Tour Purpose</Label><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g., Rajkot & Morbi Dealer Visit" /></div>
            <div><Label>From Date</Label><Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></div>
            <div><Label>To Date</Label><Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReqOpen(false)}>Cancel</Button>
            <Button onClick={requestAdv} disabled={saving}>Submit Request</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function PayoutsSubtab({
  data,
  onReload,
}: {
  data: ExpenseWorkspacePayload;
  onReload: () => void;
}) {
  const [selectedClaims, setSelectedClaims] = useState<string[]>([]);
  const [selectedAdvs, setSelectedAdvs] = useState<string[]>([]);
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payDate, setPayDate] = useState(new Date(Date.now() + 19800000).toISOString().slice(0, 10));
  const [payRef, setPayRef] = useState("");
  const [payMode, setPayMode] = useState<"BANK_BATCH" | "UPI" | "NEFT">("BANK_BATCH");
  const [revClaim, setRevClaim] = useState<ExpenseClaimItem | null>(null);
  const [revReason, setRevReason] = useState("");
  const [saving, setSaving] = useState(false);

  const queuedClaims = data.claims.filter((c) => c.status === "APPROVED" && !c.paidAt && !c.payrollItemId && !c.reversalOfClaimId && c.approvedAmount >= 0);
  const queuedAdvs = data.advances.filter((a) => a.status === "APPROVED" && !a.paidAt);

  const picked = queuedClaims.filter(c => selectedClaims.includes(c.id));
  const added = queuedAdvs.filter(a => selectedAdvs.includes(a.id));
  const stale = picked.length !== selectedClaims.length || added.length !== selectedAdvs.length;
  const preview = previewPayments(picked, data.advances, added);
  const reversed = new Set(data.claims.map(c => c.reversalOfClaimId));
  const reversible = data.claims.filter(c => c.status === "PAID" && !c.reversalOfClaimId && !reversed.has(c.id));
  const today = new Date(Date.now() + 19800000).toISOString().slice(0,10);

  const executeBatch = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_PAYOUT_BATCH",
          expectedTotal: preview.total,
          claimIds: selectedClaims,
          advanceIds: selectedAdvs,
          payoutDate: payDate,
          paymentRef: payRef,
          paymentMode: payMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Payout batch failed");
      toast.success(`Batch ${json.batch.batchNumber} created & claims marked PAID!`);
      setPayoutOpen(false);
      setPayRef("");
      setSelectedClaims([]);
      setSelectedAdvs([]);
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const executeReversal = async () => {
    if (!revClaim) return;
    setSaving(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REVERSAL", claimId: revClaim.id, reason: revReason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Reversal failed");
      toast.success("Post-payment reversal entry created.");
      setRevClaim(null);
      setRevReason("");
      onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Ready to pay ({queuedClaims.length} claims, {queuedAdvs.length} advances)</h3>
          <p className="text-xs text-slate-500">Select items to see how much is due after travel advances. Claims already in payroll are excluded.</p>
        </div>
        {!data.readOnly && data.canApproveAccounts && (selectedClaims.length > 0 || selectedAdvs.length > 0) && (
          stale ? <Button onClick={()=>{setSelectedClaims([]);setSelectedAdvs([])}}>Queue changed • Clear selection</Button> : <Button size="sm" onClick={() => setPayoutOpen(true)}>
            <Banknote className="mr-1.5 h-4 w-4" /> Review payment · {formatINR(preview.total)}
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="pt-4">
          <Table className="joy-list">
            <TableHeader><TableRow><TableHead className="w-8"></TableHead><TableHead>Ref #</TableHead><TableHead>Employee</TableHead><TableHead className="text-right">Approved Amt</TableHead><TableHead className="text-right">Adv Adjusted</TableHead><TableHead className="text-right">Net Payable</TableHead><TableHead>Payroll Month Routing</TableHead></TableRow></TableHeader>
            <TableBody>
              {queuedClaims.length === 0 && queuedAdvs.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center text-slate-500 py-8">No approved claims awaiting payout.</TableCell></TableRow>
              ) : (
                <>
                  {queuedClaims.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <input
                          type="checkbox"
                          aria-label={"Select " + c.claimNumber}
                          checked={selectedClaims.includes(c.id)}
                          onChange={(e) => setSelectedClaims(e.target.checked ? [...selectedClaims, c.id] : selectedClaims.filter((x) => x !== c.id))}
                        />
                      </TableCell>
                      <TableCell className="font-mono text-xs">{c.claimNumber}</TableCell>
                      <TableCell className="text-xs font-medium">{c.employeeName}</TableCell>
                      <TableCell data-label="Approved" className="text-right">{formatINR(c.approvedAmount)}</TableCell>
                      <TableCell data-label="Advance used" className="text-right text-xs">{preview.rows.has(c.id) ? formatINR(preview.rows.get(c.id)?.deduction) : "—"}</TableCell>
                      <TableCell data-label="Net payable" className="text-right font-bold text-emerald-700">{preview.rows.has(c.id) ? formatINR(preview.rows.get(c.id)?.net) : "—"}</TableCell>
                      <TableCell className="text-xs">
                        {c.payrollRouting?.deferredDueToLock ? (
                          <Badge variant="warning">Locked Month &rarr; Next Month {String(c.payrollRouting.month).padStart(2, "0")}/{c.payrollRouting.year}</Badge>
                        ) : (
                          <Badge variant="info">Eligible for Current Payroll / Batch</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {queuedAdvs.map((a) => (
                    <TableRow key={a.id} className="bg-amber-50/30">
                      <TableCell>
                        <input
                          type="checkbox"
                          aria-label={"Select " + a.advanceNumber}
                          checked={selectedAdvs.includes(a.id)}
                          onChange={(e) => setSelectedAdvs(e.target.checked ? [...selectedAdvs, a.id] : selectedAdvs.filter((x) => x !== a.id))}
                        />
                      </TableCell>
                      <TableCell className="font-mono text-xs">{a.advanceNumber} (Advance)</TableCell>
                      <TableCell className="text-xs font-medium">{a.employeeName}</TableCell>
                      <TableCell data-label="Advance amount" className="text-right">{formatINR(a.amount)}</TableCell>
                      <TableCell className="text-right">-</TableCell>
                      <TableCell data-label="Net payable" className="text-right font-bold text-amber-800">{formatINR(a.amount)}</TableCell>
                      <TableCell className="text-xs"><Badge variant="secondary">Bank/UPI Batch</Badge></TableCell>
                    </TableRow>
                  ))}
                </>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {data.payoutBatches.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Completed Payout Batches ({data.payoutBatches.length})</CardTitle></CardHeader>
          <CardContent>
            <Table className="joy-list">
              <TableHeader><TableRow><TableHead>Batch #</TableHead><TableHead>Date</TableHead><TableHead>Mode &amp; Ref</TableHead><TableHead className="text-right">Total Paid</TableHead><TableHead className="text-right">Bank CSV</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.payoutBatches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-mono text-xs font-semibold">{b.batchNumber}</TableCell>
                    <TableCell data-label="Paid on" className="text-xs">{b.payoutDate}</TableCell>
                    <TableCell className="text-xs">{b.paymentMode} &bull; {b.paymentRef}</TableCell>
                    <TableCell data-label="Total" className="text-right font-semibold">{formatINR(b.totalAmount)}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => window.open(`/api/hrm/expenses/export?type=BATCH_BANK_CSV&format=CSV&batchId=${b.id}`, "_blank")}>
                        <Download className="mr-1 h-3.5 w-3.5" /> CSV
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {!data.readOnly && data.canApproveAccounts && reversible.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Correct a paid claim</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-1.5 text-xs">
              {reversible.map((c) => (
                <div key={c.id} className="flex items-center justify-between border-b pb-1">
                  <span>{c.claimNumber} — {c.employeeName} &bull; {formatINR(c.approvedAmount)} (Paid {c.paidAt}, {c.payoutMode})</span>
                  <Button size="sm" variant="outline" onClick={() => { setRevClaim(c); setRevReason(""); }}>
                    <RotateCcw className="mr-1 h-3 w-3" /> Post Reversal
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={payoutOpen} onOpenChange={setPayoutOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Review payment</DialogTitle><DialogDescription>Record a payment already made. No money is sent.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="rounded-xl bg-slate-50 p-4 space-y-2 text-sm" aria-live="polite">
              <p>Approved claims ({picked.length}) <strong className="float-right">{formatINR(preview.gross)}</strong></p>
              <p>Less previous advances <strong className="float-right">− {formatINR(preview.deducted)}</strong></p>
              <p>New advances ({added.length}) <strong className="float-right">{formatINR(preview.added)}</strong></p>
              <p className="border-t pt-2 font-semibold">Total paid <strong className="float-right">{formatINR(preview.total)}</strong></p>
              {stale && <p role="alert">Selection changed. Close and select again.</p>}
            </div>
            <div><Label>Payout Date</Label><Input type="date" max={today} value={payDate} onChange={(e) => setPayDate(e.target.value)} /></div>
            <div>
              <Label>Payment Mode</Label>
              <Select value={payMode} onChange={(e) => setPayMode(e.target.value as "BANK_BATCH" | "UPI" | "NEFT")}>
                <option value="BANK_BATCH">Bank Transfer Batch (NEFT/RTGS)</option>
                <option value="UPI">Corporate UPI</option>
                <option value="NEFT">Single NEFT</option>
              </Select>
            </div>
            <div><Label>UTR / Bank Reference No</Label><Input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="e.g., UTR-HDFC-261206-918" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayoutOpen(false)}>Cancel</Button>
            <Button onClick={executeBatch} disabled={saving || stale || !payRef.trim() || !payDate || payDate > today}>Record payment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(revClaim)} onOpenChange={(o) => !o && setRevClaim(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create Post-Payment Reversal for {revClaim?.claimNumber}</DialogTitle><DialogDescription>This creates a deduction for the full approved amount in payroll. The original payment stays on record.</DialogDescription></DialogHeader>
          <Textarea value={revReason} onChange={(e) => setRevReason(e.target.value)} rows={2} placeholder="Reason for post-payment reversal..." />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevClaim(null)}>Cancel</Button>
            <Button variant="destructive" onClick={executeReversal} disabled={saving || revReason.trim().length < 5}>Post Reversal</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
