"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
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
    initialFieldVisitId ? "claims" : initialSubtab || "dashboard"
  );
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
    if (initialSubtab) setSubTab(initialSubtab);
  }, [initialSubtab, navSeq]);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "ALL") qs.set("statusFilter", statusFilter);
      if (departmentId !== "ALL") qs.set("departmentId", departmentId);
      const res = await fetch(`/api/hrm/expenses?${qs.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as ExpenseWorkspacePayload & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed loading expenses");
      setData(json);
      setNoReceiptLimit(json.policy.noReceiptLimit);
      setClaimWindowDays(json.policy.claimWindowDays);
      setStage3Limit(json.policy.stage3ApprovalLimit);
      setEscalateDays(json.policy.autoEscalateDays);
      setDistPct(json.policy.distanceMismatchPercent);
      setTwoWRate(Number(json.policy.vehicleRates.TWO_WHEELER ?? 4.5));
      setCarRate(Number(json.policy.vehicleRates.CAR ?? 10));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, departmentId]);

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
          vehicleRates: { TWO_WHEELER: twoWRate, CAR: carRate, COMMERCIAL: 14 },
          changeReason: changeReason || "Policy limits updated",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Save failed");
      toast.success("Expense policies updated & version history logged.");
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
  if (!data) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
            <Receipt className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {data.scope === "SELF" ? "My Expenses & Advances" : "Expenses & Reimbursements"}
            </h2>
            <p className="text-xs text-slate-500">
              2-Stage Manager &rarr; Accounts (+ Stage 3 HR &gt; {formatINR(data.policy.stage3ApprovalLimit)}) &bull; Policy checks &amp; advance settlement active
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
            <option value="ALL">All Statuses</option>
            <option value="PENDING_MANAGER">Pending Manager</option>
            <option value="PENDING_ACCOUNTS">Pending Accounts</option>
            <option value="PENDING_HR">Pending HR</option>
            <option value="APPROVED">Approved</option>
            <option value="PAID">Paid</option>
            <option value="REJECTED">Rejected</option>
          </Select>
          {data.scope !== "SELF" && (
            <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="w-44">
              <option value="ALL">All Departments</option>
              {data.masters.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          )}
        </div>
      </div>

      <Tabs value={subTab} onValueChange={setSubTab} className="space-y-4">
        <TabsList className="flex flex-wrap h-auto gap-1 bg-slate-100 p-1">
          <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
          <TabsTrigger value="claims">Claims</TabsTrigger>
          <TabsTrigger value="approvals">Approvals</TabsTrigger>
          <TabsTrigger value="advances">Advances</TabsTrigger>
          <TabsTrigger value="payouts">Payouts</TabsTrigger>
          <TabsTrigger value="policies">Policies</TabsTrigger>
          <TabsTrigger value="reports">Reports</TabsTrigger>
        </TabsList>

        <TabsContent value="dashboard" className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Card><CardHeader className="pb-1"><CardDescription>Pending Manager</CardDescription><CardTitle className="text-2xl text-amber-700">{data.dashboard.cards.pendingManager}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-1"><CardDescription>Pending Accounts / HR</CardDescription><CardTitle className="text-2xl text-blue-700">{data.dashboard.cards.pendingAccounts}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-1"><CardDescription>Approved (Awaiting Payout)</CardDescription><CardTitle className="text-2xl text-emerald-700">{data.dashboard.cards.approvedAwaitingPayout}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-1"><CardDescription>Paid This Month</CardDescription><CardTitle className="text-2xl text-slate-900">{formatINR(data.dashboard.cards.paidThisMonth)}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-1"><CardDescription>Policy Flags Detected</CardDescription><CardTitle className="text-2xl text-rose-700">{data.dashboard.cards.policyViolationsFlagged}</CardTitle></CardHeader></Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-sm">Spend by Category</CardTitle></CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.dashboard.spendByCategory}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="category" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="amount" name="Spend (INR)" fill="#d97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">Department Spend vs Monthly Budget</CardTitle></CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.dashboard.spendByDepartment}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="department" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="actual" name="Actual Spend" fill="#0f766e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="budget" name="Budget" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Spend by Month</CardTitle></CardHeader>
              <CardContent className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.dashboard.spendByMonth}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="month" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="amount" name="Total Claims" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Top Claimants</CardTitle></CardHeader>
              <CardContent className="text-xs space-y-1.5">
                {data.dashboard.topClaimants.map((c) => (
                  <div key={c.name} className="flex justify-between border-b pb-1">
                    <span>{c.name} ({c.count} claims)</span>
                    <strong>{formatINR(c.total)}</strong>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="claims">
          <ClaimsSubtab
            data={data}
            preselectedVisitId={initialFieldVisitId}
            onClearPreselectedVisit={onClearFieldVisitId}
            onReload={loadWorkspace}
          />
        </TabsContent>
        <TabsContent value="approvals"><ApprovalsSubtab data={data} onReload={loadWorkspace} /></TabsContent>
        <TabsContent value="advances"><AdvancesSubtab data={data} onReload={loadWorkspace} /></TabsContent>
        <TabsContent value="payouts"><PayoutsSubtab data={data} onReload={loadWorkspace} /></TabsContent>

        <TabsContent value="policies" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base">Expense Limits, Per-Km Rates &amp; Tax Treatment Note</CardTitle>
                <CardDescription>
                  Tax Note: Actual bill reimbursements are tagged separately from fixed allowances; leave final Income Tax treatment to the CA.
                </CardDescription>
              </div>
              {data.canEditPolicies && (
                <Button size="sm" onClick={savePolicy} disabled={savingPolicy}>
                  {savingPolicy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />} Save Policies
                </Button>
              )}
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              <div><Label>No-Receipt Limit (INR)</Label><Input type="number" value={noReceiptLimit} onChange={(e) => setNoReceiptLimit(Number(e.target.value))} /></div>
              <div><Label>Claim Window (Days Back)</Label><Input type="number" value={claimWindowDays} onChange={(e) => setClaimWindowDays(Number(e.target.value))} /></div>
              <div><Label>Stage 3 HR Approval Limit (INR)</Label><Input type="number" value={stage3Limit} onChange={(e) => setStage3Limit(Number(e.target.value))} /></div>
              <div><Label>Auto-Escalate Pending Days</Label><Input type="number" value={escalateDays} onChange={(e) => setEscalateDays(Number(e.target.value))} /></div>
              <div><Label>GPS Distance Mismatch Threshold (%)</Label><Input type="number" value={distPct} onChange={(e) => setDistPct(Number(e.target.value))} /></div>
              <div><Label>Two-Wheeler Rate (INR/km)</Label><Input type="number" step="0.5" value={twoWRate} onChange={(e) => setTwoWRate(Number(e.target.value))} /></div>
              <div><Label>Car Rate (INR/km)</Label><Input type="number" step="0.5" value={carRate} onChange={(e) => setCarRate(Number(e.target.value))} /></div>
              <div className="sm:col-span-2"><Label>Revision Reason (Audit Log)</Label><Input value={changeReason} onChange={(e) => setChangeReason(e.target.value)} placeholder="Effective-from revision note..." /></div>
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

        <TabsContent value="reports" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base">Expense Analytics, Customer Cost &amp; Audit Reports</CardTitle>
                <CardDescription>Filterable claims, CRM customer selling costs, policy violation breakdown &amp; advance ageing.</CardDescription>
              </div>
              {data.canApproveAccounts && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => window.open("/api/hrm/expenses/export?type=EXPENSE_REPORT&format=EXCEL", "_blank")}>
                    <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" /> Excel
                  </Button>
                  <Button size="sm" onClick={() => window.open("/api/hrm/expenses/export?type=EXPENSE_REPORT&format=PDF", "_blank")}>
                    <Download className="mr-1.5 h-3.5 w-3.5" /> PDF
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>CRM Customer</TableHead><TableHead>Employee</TableHead><TableHead>Category</TableHead><TableHead className="text-right">Claimed</TableHead><TableHead className="text-right">Approved</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>
                  {data.claims.filter((c) => c.customer || c.approvedAmount < c.amount || c.status === "REJECTED").map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="text-xs font-medium">{c.customer ? `${c.customer.companyName} (${c.customer.customerCode})` : "Internal / Tour"}</TableCell>
                      <TableCell className="text-xs">{c.employeeName}</TableCell>
                      <TableCell className="text-xs">{c.category}</TableCell>
                      <TableCell className="text-right text-xs">{formatINR(c.amount)}</TableCell>
                      <TableCell className="text-right text-xs font-semibold">{formatINR(c.approvedAmount)}</TableCell>
                      <TableCell><Badge variant="secondary">{c.status}</Badge></TableCell>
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
