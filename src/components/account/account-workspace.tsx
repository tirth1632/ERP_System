"use client";

import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { Receipt, Wallet } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function Loading() {
  return <p role="status" className="p-6 text-sm text-slate-500">Loading payroll details…</p>;
}

const Payroll = dynamic(
  () => import("@/components/hrm/payroll/payroll-workspace-view").then(m => m.PayrollWorkspaceView),
  { loading: Loading }
);
const Expenses = dynamic(
  () => import("@/components/hrm/expenses/expense-workspace-view").then(m => m.ExpensesWorkspaceView),
  { loading: Loading }
);

const Commissions=dynamic(()=>import("./commissions").then(m=>m.Commissions),{loading:Loading});
const Reports = dynamic(() => import("@/components/hrm/reports/reports-workspace-view").then(m=>m.ReportsWorkspaceView), { loading: Loading });
const expenseTabs = ["dashboard", "claims", "approvals", "advances", "payouts", "policies", "reports"];

export function PayrollSection({ actorEmployeeId, finance, payrollAccess }: { payrollAccess: boolean; finance: boolean; actorEmployeeId: string | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const tab = finance && params.get("section")==="commissions"?"commissions":finance && params.get("section") === "reports" ? "reports" : params.get("section") === "expenses" ? "expenses" : "payroll";
  function changeSection(section: string) {
    const next = "?tab=payroll" + (section === "payroll" ? "" : "&section=" + section);
    if (window.location.search !== next) window.history.pushState(null, "", "/hrm" + next);
  }
  const visit = params.get("fieldVisitId") || undefined;
  const subtab = params.get("subtab") ?? "";
  return (
    <div className="joy-account space-y-5">
      <header>
        <p className="text-sm text-slate-500">{tab === "expenses" ? "Submit a bill, request a travel advance or check a payment." : tab === "reports" ? "Compare payroll costs and approved expenses." : payrollAccess ? "Check salaries, review changes and track payments." : "Download your payslips and check your pay details."}</p>
      </header>
      <Tabs value={tab} onValueChange={changeSection}>
        <TabsList className="flex h-auto flex-wrap justify-start" aria-label="Payroll sections">
          <TabsTrigger value="payroll" className="gap-2"><Wallet className="size-4" />{payrollAccess ? "Pay & payslips" : "My payslips"}</TabsTrigger>
          <TabsTrigger value="expenses" className="gap-2"><Receipt className="size-4" />Expenses<span className="hidden sm:inline"> &amp; Bills</span></TabsTrigger>
          {finance && <TabsTrigger value="commissions">Commissions</TabsTrigger>}
          {finance && <TabsTrigger value="reports">Financial reports</TabsTrigger>}
        </TabsList>
        {finance && <TabsContent value="commissions"><Commissions/></TabsContent>}
        {finance && <TabsContent value="reports"><Reports finance initialSubtab={params.get("subtab")==="EXPENSES"?"EXPENSES":"PAYROLL_COST"}/></TabsContent>}
        <TabsContent value="payroll">
          <Payroll actorEmployeeId={actorEmployeeId} onNavigate={target => {
            const query = new URLSearchParams({ tab: target.tab });
            if (target.subtab) query.set("subtab", target.subtab);
            if (target.statusFilter) query.set("statusFilter", target.statusFilter);
            if (target.tab === "reports" || target.tab === "expenses") {
              query.set("tab", "payroll");
              query.set("section", target.tab);
            }
            router.push("/hrm?" + query.toString());
          }} />
        </TabsContent>
        <TabsContent value="expenses">
          <Expenses
            initialFieldVisitId={visit}
            initialSubtab={visit ? "claims" : expenseTabs.includes(subtab) ? subtab : undefined}
            onClearFieldVisitId={() => window.history.replaceState(null, "", "/hrm?tab=payroll&section=expenses&subtab=claims")}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
