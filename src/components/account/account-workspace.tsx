"use client";

import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { Receipt, Wallet } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function Loading() {
  return <p role="status" className="p-6 text-sm text-slate-500">Loading account details…</p>;
}

const Payroll = dynamic(
  () => import("@/components/hrm/payroll/payroll-workspace-view").then(m => m.PayrollWorkspaceView),
  { loading: Loading }
);
const Expenses = dynamic(
  () => import("@/components/hrm/expenses/expense-workspace-view").then(m => m.ExpensesWorkspaceView),
  { loading: Loading }
);

const Reports = dynamic(() => import("@/components/hrm/reports/reports-workspace-view").then(m=>m.ReportsWorkspaceView), { loading: Loading });
const expenseTabs = ["dashboard", "claims", "approvals", "advances", "payouts", "policies", "reports"];

export function AccountWorkspace({ actorEmployeeId, finance, payrollAccess }: { payrollAccess: boolean; finance: boolean; actorEmployeeId: string | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const tab = finance && params.get("tab") === "reports" ? "reports" : params.get("tab") === "expenses" ? "expenses" : "payroll";
  const visit = params.get("fieldVisitId") || undefined;
  const subtab = params.get("subtab") ?? "";
  return (
    <div className="joy-account space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Account</h1>
        <p className="text-sm text-slate-500">{tab === "expenses" ? "Submit a bill, request a travel advance or check a payment." : tab === "reports" ? "Compare payroll costs and approved expenses." : payrollAccess ? "Check salaries, review changes and track payments." : "Download your payslips and check your pay details."}</p>
      </header>
      <Tabs value={tab} onValueChange={value => window.history.pushState(null, "", "/account?tab=" + value)}>
        <TabsList className="flex h-auto flex-wrap justify-start" aria-label="Account sections">
          <TabsTrigger value="payroll" className="gap-2"><Wallet className="size-4" />{payrollAccess ? "Payroll" : "My payslips"}</TabsTrigger>
          <TabsTrigger value="expenses" className="gap-2"><Receipt className="size-4" />Expenses<span className="hidden sm:inline"> &amp; Bills</span></TabsTrigger>
          {finance && <TabsTrigger value="reports"><span className="hidden sm:inline">Financial&nbsp;</span>Reports</TabsTrigger>}
        </TabsList>
        {finance && <TabsContent value="reports"><Reports finance initialSubtab={params.get("subtab")==="EXPENSES"?"EXPENSES":"PAYROLL_COST"}/></TabsContent>}
        <TabsContent value="payroll">
          <Payroll actorEmployeeId={actorEmployeeId} onNavigate={target => {
            const query = new URLSearchParams({ tab: target.tab });
            if (target.subtab) query.set("subtab", target.subtab);
            if (target.statusFilter) query.set("statusFilter", target.statusFilter);
            router.push((["reports","expenses","payroll"].includes(target.tab) ? "/account?" : "/hrm?") + query.toString());
          }} />
        </TabsContent>
        <TabsContent value="expenses">
          <Expenses
            initialFieldVisitId={visit}
            initialSubtab={visit ? "claims" : expenseTabs.includes(subtab) ? subtab : undefined}
            onClearFieldVisitId={() => window.history.replaceState(null, "", "/account?tab=expenses&subtab=claims")}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
