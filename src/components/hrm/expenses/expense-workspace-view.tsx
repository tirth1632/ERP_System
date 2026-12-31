"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Download,
  FileSpreadsheet,
  Loader2,
  Receipt,
  Save,
} from "lucide-react";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ClaimsSubtab } from "@/components/hrm/expenses/expense-claims-subtab";
import {
  AdvancesSubtab,
  ApprovalsSubtab,
  PayoutsSubtab,
} from "@/components/hrm/expenses/expense-approvals-payouts";
import type { ExpenseWorkspacePayload } from "@/components/hrm/expenses/expense-types";

export function ExpensesWorkspaceView({
  initialFieldVisitId,
  onClearFieldVisitId,
  initialSubtab,
  navSeq,
}: {
  initialFieldVisitId?: string;
  onClearFieldVisitId?: () => void;
  initialSubtab?: string;
  navSeq?: number;
}) {
  const [subTab, setSubTab] = useState(
    initialFieldVisitId ? "claims" : initialSubtab || "claims"
  );
  const [search, setSearch] = useState("");
  const editing = useRef(false);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [departmentId, setDepartmentId] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<ExpenseWorkspacePayload | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [noReceiptLimit, setNoReceiptLimit] = useState(200);
  const [claimWindowDays, setClaimWindowDays] = useState(30);
  const [stage3Limit, setStage3Limit] = useState(25000);
  const [escalateDays, setEscalateDays] = useState(3);
  const [distPct, setDistPct] = useState(30);
  const [twoWRate, setTwoWRate] = useState(4.5);
  const [carRate, setCarRate] = useState(10);
  const [changeReason, setChangeReason] = useState("");

  useEffect(() => {
    if (initialFieldVisitId) setSubTab("claims");
  }, [initialFieldVisitId]);

  useEffect(() => {
    setSubTab(initialSubtab || "claims");
  }, [initialSubtab, navSeq]);

  const refreshId = useRef(0);
  const loadWorkspace = useCallback(async () => {
    const id = ++refreshId.current;
    setLoading(true);
    try {
      const res = await fetch("/api/hrm/expenses", { cache: "no-store" });
      const json = (await res.json()) as ExpenseWorkspacePayload & { error?: string };
      if (id !== refreshId.current) return;
      if (!res.ok) throw new Error(json.error || "Failed loading expenses");
      setData(json);
      if (editing.current) return;
      setNoReceiptLimit(json.policy.noReceiptLimit);
      setClaimWindowDays(json.policy.claimWindowDays);
      setStage3Limit(json.policy.stage3ApprovalLimit);
      setEscalateDays(json.policy.autoEscalateDays);
      setDistPct(json.policy.distanceMismatchPercent);
      setTwoWRate(Number(json.policy.vehicleRates.TWO_WHEELER ?? 4.5));
      setCarRate(Number(json.policy.vehicleRates.CAR ?? 10));
    } catch (e) {
      if (id !== refreshId.current) return;
      setData(null);
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      if (id === refreshId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useHrmLiveRefresh(() => void loadWorkspace(), { ignoreSource: "expenses" });

  const savePolicy = async () => {
    setSavingPolicy(true);
    try {
      const res = await fetch("/api/hrm/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          noReceiptLimit,
          claimWindowDays,
          stage3ApprovalLimit: stage3Limit,
          autoEscalateDays: escalateDays,
          distanceMismatchPercent: distPct,
          vehicleRates: { TWO_WHEELER: twoWRate, CAR: carRate,  },
          changeReason: changeReason || "Policy limits updated",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Save failed");
      toast.success("Expense policies updated & version history logged.");
      editing.current = false;
      setChangeReason("");
      void loadWorkspace();
      emitHrmLiveUpdate("expenses");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setSavingPolicy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-600" /> Loading Expenses &amp; Reimbursements...
      </div>
    );
  }
  if (!data) return <Button onClick={() => void loadWorkspace()}>Retry loading expenses</Button>;
  const canReview = data.canApproveManager || data.canApproveAccounts;
  const activeTab = (subTab === "approvals" && canReview) || (subTab === "payouts" && data.canApproveAccounts) ||
    subTab === "advances" || subTab === "policies" ? subTab : "claims";
  const navigate = (key: string) => {
    setSubTab(key);
    window.history.replaceState(null, "", "/hrm?tab=payroll&section=expenses&subtab=" + key);
  };
  const filtered = data.claims.filter(c => (statusFilter === "ALL" || c.status === statusFilter) &&
    (departmentId === "ALL" || c.departmentName === departmentId) &&
    [c.title,c.employeeName,c.empCode,c.claimNumber,c.customer?.companyName].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const pending = data.claims.filter(c => c.status.startsWith("PENDING")).reduce((sum,c) => sum+c.amount,0);
  const approved = data.claims.filter(c => c.status === "APPROVED" && !c.reversalOfClaimId).reduce((sum,c) => sum+c.approvedAmount,0);

  return (
    <div className="space-y-4">
      <div className="joy-rules flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
            <Receipt className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {data.scope === "SELF" ? "My Expenses & Advances" : "Expenses & Reimbursements"}
            </h2>
            <p className="text-xs text-slate-500">
              Attach a receipt for expenses over {formatINR(data.policy.noReceiptLimit)}. Submit within {data.policy.claimWindowDays} days.
            </p>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={() => navigate(activeTab === "policies" ? "claims" : "policies")}>{activeTab === "policies" ? "Back to claims" : "Expense rules"}</Button>
      </div>
      <Tabs value={activeTab} onValueChange={navigate} className="space-y-4">
        <TabsList className="flex flex-wrap h-auto gap-1 bg-slate-100 p-1">
          <TabsTrigger value="claims">Claims</TabsTrigger>
          {canReview && <TabsTrigger value="approvals">Approvals</TabsTrigger>}
          <TabsTrigger value="advances"><span className="hidden sm:inline">Travel&nbsp;</span>Advances</TabsTrigger>
          {data.canApproveAccounts && <TabsTrigger value="payouts">Payments</TabsTrigger>}
          {activeTab === "policies" && <TabsTrigger value="policies">Expense rules</TabsTrigger>}
        </TabsList>
        <TabsContent value="claims" className="space-y-4">
          <div className="joy-stats">
            <div data-tone="honey">Awaiting approval<strong>{formatINR(pending)}</strong></div>
            <div data-tone="sky">Approved before advances<strong>{formatINR(approved)}</strong></div>
            <div data-tone="mint">Reimbursed this month<strong>{formatINR(data.dashboard.cards.paidThisMonth)}</strong></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="min-w-40 flex-1 max-sm:basis-full" aria-label="Search claims" placeholder="Find a claim, employee or customer" value={search} onChange={e=>setSearch(e.target.value)}/>
          <Select aria-label="Claim status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
            <option value="ALL">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="SENT_BACK">Sent Back</option>
            <option value="WITHDRAWN">Withdrawn</option>
            <option value="PENDING_MANAGER">Pending Manager</option>
            <option value="PENDING_ACCOUNTS">Pending Accounts</option>
            <option value="PENDING_HR">Pending HR</option>
            <option value="APPROVED">Approved</option>
            <option value="PAID">Paid</option>
            <option value="REJECTED">Rejected</option>
          </Select>
          {data.scope !== "SELF" && (
            <Select aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="w-44">
              <option value="ALL">All Departments</option>
              {data.masters.departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
            </Select>
          )}

            <Button variant="ghost" onClick={()=>{setSearch("");setStatusFilter("ALL");setDepartmentId("ALL")}}>Clear</Button>
            {data.scope === "COMPANY" && <details><summary className="cursor-pointer text-sm">Download all claims</summary>                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => window.open("/api/hrm/expenses/export?type=EXPENSE_REPORT&format=EXCEL", "_blank")}>
                    <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" /> Excel
                  </Button>
                  <Button size="sm" onClick={() => window.open("/api/hrm/expenses/export?type=EXPENSE_REPORT&format=PDF", "_blank")}>
                    <Download className="mr-1.5 h-3.5 w-3.5" /> PDF
                  </Button>
                </div>
</details>}
          </div>
          {filtered.length !== data.claims.length && <p role="status" className="text-sm">Showing {filtered.length} of {data.claims.length} claims</p>}
          <ClaimsSubtab
            data={{...data, claims:filtered}}
            preselectedVisitId={initialFieldVisitId}
            onClearPreselectedVisit={onClearFieldVisitId}
            onReload={loadWorkspace}
          />
        </TabsContent>
          {canReview && <TabsContent value="approvals"><ApprovalsSubtab data={data} onReload={loadWorkspace} /></TabsContent>}
        <TabsContent value="advances"><AdvancesSubtab data={data} onReload={loadWorkspace} /></TabsContent>
          {data.canApproveAccounts && <TabsContent value="payouts"><PayoutsSubtab data={data} onReload={loadWorkspace} /></TabsContent>}

        <TabsContent value="policies" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base">Expense limits and travel rates</CardTitle>
                <CardDescription>
                  These limits apply to all new claims.
                </CardDescription>
              </div>
              {data.canEditPolicies && (
                <Button size="sm" onClick={savePolicy} disabled={savingPolicy}>
                  {savingPolicy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />} Save Policies
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <fieldset onChange={() => { editing.current = true; }} disabled={!data.canEditPolicies} className="grid gap-3 sm:grid-cols-3">
              <div><Label>No-Receipt Limit (INR)</Label><Input type="number" value={noReceiptLimit} onChange={(e) => setNoReceiptLimit(Number(e.target.value))} /></div>
              <div><Label>Claim Window (Days Back)</Label><Input type="number" value={claimWindowDays} onChange={(e) => setClaimWindowDays(Number(e.target.value))} /></div>
              <div><Label>Stage 3 HR Approval Limit (INR)</Label><Input type="number" value={stage3Limit} onChange={(e) => setStage3Limit(Number(e.target.value))} /></div>
              <div><Label>Auto-Escalate Pending Days</Label><Input type="number" value={escalateDays} onChange={(e) => setEscalateDays(Number(e.target.value))} /></div>
              <div><Label>GPS Distance Mismatch Threshold (%)</Label><Input type="number" value={distPct} onChange={(e) => setDistPct(Number(e.target.value))} /></div>
              <div><Label>Two-Wheeler Rate (INR/km)</Label><Input type="number" step="0.5" value={twoWRate} onChange={(e) => setTwoWRate(Number(e.target.value))} /></div>
              <div><Label>Car Rate (INR/km)</Label><Input type="number" step="0.5" value={carRate} onChange={(e) => setCarRate(Number(e.target.value))} /></div>
              {data.canEditPolicies && <div className="sm:col-span-2"><Label>Revision Reason (Audit Log)</Label><Input value={changeReason} onChange={(e) => setChangeReason(e.target.value)} placeholder="Effective-from revision note..." /></div>}
              </fieldset>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">City Tier Lodging &amp; DA Limits &bull; Category Policy Table</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>Category</TableHead><TableHead className="text-right">Per Day</TableHead><TableHead className="text-right">Per Claim</TableHead><TableHead className="text-right">Per Month</TableHead><TableHead>CA Tax Flag</TableHead></TableRow></TableHeader>
                <TableBody>
                  {Object.entries(data.policy.categoryRules).map(([cat, r]) => (
                    <TableRow key={cat}>
                      <TableCell className="text-xs font-medium">{cat} ({r.label})</TableCell>
                      <TableCell className="text-right text-xs">{formatINR(r.perDayLimit)}</TableCell>
                      <TableCell className="text-right text-xs">{formatINR(r.perClaimLimit)}</TableCell>
                      <TableCell className="text-right text-xs">{formatINR(r.perMonthLimit)}</TableCell>
                      <TableCell><Badge variant="secondary">{r.taxableTreatment}</Badge></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

      </Tabs>
    </div>
  );
}
