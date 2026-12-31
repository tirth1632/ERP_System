"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Briefcase,
  Building2,
  CalendarClock,
  FileText,
  IndianRupee,
} from "lucide-react";
import { toast } from "sonner";
import { formatINR } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LeadsTab } from "@/components/crm/leads-tab";
import { CustomersTab } from "@/components/crm/customers-tab";
import { FollowUpsTab } from "@/components/crm/follow-ups-tab";
import { QuotationsTab } from "@/components/crm/quotations-tab";
import type {
  CrmMastersDTO,
  CrmPermissions,
  CrmSummaryDTO,
  CustomerRowDTO,
  FollowUpRowDTO,
  LeadRowDTO,
  QuotationRowDTO,
  QuotePrefillTarget,
} from "@/components/crm/crm-types";

export function CrmWorkspace({
  initialSummary,
  masters,
  initialLeads,
  initialCustomers,
  initialFollowUps,
  initialQuotations,
  permissions,
}: {
  initialSummary: CrmSummaryDTO;
  masters: CrmMastersDTO;
  initialLeads: LeadRowDTO[];
  initialCustomers: CustomerRowDTO[];
  initialFollowUps: FollowUpRowDTO[];
  initialQuotations: QuotationRowDTO[];
  permissions: CrmPermissions;
}) {
  const [summary, setSummary] = useState<CrmSummaryDTO>(initialSummary);
  const [leads, setLeads] = useState<LeadRowDTO[]>(initialLeads);
  const [customers, setCustomers] = useState<CustomerRowDTO[]>(initialCustomers);
  const [followUps, setFollowUps] = useState<FollowUpRowDTO[]>(initialFollowUps);
  const [quotations, setQuotations] = useState<QuotationRowDTO[]>(initialQuotations);
  const [activeTab, setActiveTab] = useState("leads");
  function changeTab(tab:string) {
    setActiveTab(tab);
    window.history.replaceState(null, "", "/crm?tab=" + encodeURIComponent(tab));
  }
  const [quotePrefill, setQuotePrefill] = useState<(QuotePrefillTarget & { seq: number }) | null>(
    null
  );

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    if (t && (t !== "quotations" || permissions.canReadQuotes) && ["leads", "customers", "followups", "quotations"].includes(t)) {
      setActiveTab(t);
    }
  }, [permissions.canReadQuotes]);

  const refreshId = useRef(0);
  const leadRevision = leads.length + "-" + leads.reduce((latest, lead) =>
    Math.max(latest, Date.parse(lead.updatedAt)), 0);
  useEffect(() => {
    if (activeTab !== "leads") return;
    let stopped = false;
    let loading = false;
    async function checkLeads() {
      if (document.hidden || loading) return;
      loading = true;
      const version = refreshId.current;
      try {
        const res = await fetch("/api/crm/leads?revision=" + leadRevision, { cache: "no-store" });
        if (res.status === 204 || !res.ok) return;
        const data = await res.json();
        if (stopped || version !== refreshId.current) return;
        const summaryRes = await fetch("/api/crm/summary", { cache: "no-store" });
        const next = summaryRes.ok ? await summaryRes.json() : null;
        if (!stopped && version === refreshId.current) {
          setLeads(data.leads);
          if (next?.summary) setSummary(next.summary);
        }
      } catch { /* Retain the last snapshot during a connection interruption. */ }
      finally { loading = false; }
    }
    const timer = setInterval(checkLeads, 15000);
    document.addEventListener("visibilitychange", checkLeads);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkLeads);
    };
  }, [activeTab, leadRevision]);
  const syncAll = useCallback(async () => {
    const id = ++refreshId.current;
    try {
      const [sumRes, leadRes, custRes, fuRes, quoteRes] = await Promise.all([
        fetch("/api/crm/summary", { cache: "no-store" }),
        fetch("/api/crm/leads", { cache: "no-store" }),
        fetch("/api/crm/customers", { cache: "no-store" }),
        fetch("/api/crm/follow-ups?filter=ALL", { cache: "no-store" }),
        permissions.canReadQuotes ? fetch("/api/crm/quotations", { cache: "no-store" }) : null,
      ]);

      if ([sumRes, leadRes, custRes, fuRes, quoteRes].some(res => res && !res.ok)) throw new Error();
      const [sumData, leadData, custData, fuData, quoteData] = await Promise.all([
        sumRes.ok ? sumRes.json() : null,
        leadRes.ok ? leadRes.json() : null,
        custRes.ok ? custRes.json() : null,
        fuRes.ok ? fuRes.json() : null,
        quoteRes?.ok ? quoteRes.json() : null,
      ]);

      if (id !== refreshId.current) return;
      if (sumData?.summary) setSummary(sumData.summary);
      if (leadData?.leads) setLeads(leadData.leads);
      if (custData?.customers) setCustomers(custData.customers);
      if (fuData?.followUps) setFollowUps(fuData.followUps);
      if (quoteData?.quotations) setQuotations(quoteData.quotations);
    } catch {
      if (id === refreshId.current) toast.error("CRM refresh failed. Reload to see current records.");
    }
  }, [permissions.canReadQuotes]);

  function handleCreateQuoteFromTarget(target: QuotePrefillTarget) {
    changeTab("quotations");
    setQuotePrefill((prev) => ({
      ...target,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }

  const kpis = [
    {
      label: "Active Leads",
      value: String(summary.activeLeads),
      sub: `${summary.wonLeads} Won • ${summary.totalLeads} Total`,
      icon: Briefcase,
      tone: "text-slate-900",
      badge: "bg-slate-100 text-slate-700",
    },
    {
      label: "Pipeline Value",
      value: formatINR(summary.pipelineValue),
      sub: "Open lead potential",
      icon: IndianRupee,
      tone: "text-amber-700",
      badge: "bg-amber-50 text-amber-700",
    },
    {
      label: "Customers",
      value: String(summary.totalCustomers),
      sub: "Active B2B accounts",
      icon: Building2,
      tone: "text-emerald-700",
      badge: "bg-emerald-50 text-emerald-700",
    },
    {
      label: "Due Follow-ups",
      value: String(summary.dueFollowUps),
      sub:
        summary.overdueFollowUps > 0
          ? `${summary.overdueFollowUps} Overdue`
          : "No overdue tasks",
      icon: CalendarClock,
      tone: summary.overdueFollowUps > 0 ? "text-red-700" : "text-blue-700",
      badge:
        summary.overdueFollowUps > 0
          ? "bg-red-50 text-red-700"
          : "bg-blue-50 text-blue-700",
    },
    {
      label: "Open Quotations",
      value: String(summary.openQuotes),
      sub: formatINR(summary.openQuotesValue),
      icon: FileText,
      tone: "text-slate-900",
      badge: "bg-amber-50 text-amber-800",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Sales & customers
        </h1>
        <p className="text-sm text-slate-500">
          Joyous Industries leads, customers, follow-ups{permissions.canReadQuotes && " & GST quotations"}
        </p>
      </div>

      {/* Summary KPI Cards */}
      <div className={`joy-metrics joy-kpi grid grid-cols-2 gap-3.5 ${permissions.canReadQuotes ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        {kpis.slice(0, permissions.canReadQuotes ? 5 : 4).map((kpi,index) => {
          const Icon = kpi.icon;
          return (
            <Card data-tone={["sky","mint","lilac","honey","sky"][index]} key={kpi.label} className="border-slate-200">
              <CardContent className="p-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                  <p className={`text-2xl font-bold mt-1 truncate ${kpi.tone}`}>{kpi.value}</p>
                  <p className="text-[11px] text-slate-500 mt-1 truncate">{kpi.sub}</p>
                </div>
                <div className={`rounded-lg p-2 shrink-0 ${kpi.badge}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Workspace Tabs */}
      <Tabs value={activeTab} onValueChange={(tab) => { setQuotePrefill(null); changeTab(tab); }}>
        <TabsList className="joy-crm-tabs w-full justify-start overflow-x-auto">
          <TabsTrigger value="leads">Leads ({leads.length})</TabsTrigger>
          <TabsTrigger value="customers">Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="followups">Follow-ups ({followUps.length})</TabsTrigger>
          {permissions.canReadQuotes && <TabsTrigger value="quotations">Quotations ({quotations.length})</TabsTrigger>}
        </TabsList>

        <TabsContent value="leads">
          <LeadsTab
            leads={leads}
            masters={masters}
            permissions={permissions}
            onLeadsChange={setLeads}
            onSyncAll={syncAll}
            onCreateQuote={handleCreateQuoteFromTarget}
          />
        </TabsContent>

        <TabsContent value="customers">
          <CustomersTab
            customers={customers}
            masters={masters}
            permissions={permissions}
            onCustomersChange={setCustomers}
            onSyncAll={syncAll}
            onCreateQuote={handleCreateQuoteFromTarget}
          />
        </TabsContent>

        <TabsContent value="followups">
          <FollowUpsTab
            followUps={followUps}
            leads={leads}
            customers={customers}
            masters={masters}
            permissions={permissions}
            onFollowUpsChange={setFollowUps}
            onSyncAll={syncAll}
          />
        </TabsContent>

        {permissions.canReadQuotes && <TabsContent value="quotations">
          <QuotationsTab
            quotations={quotations}
            leads={leads}
            customers={customers}
            masters={masters}
            permissions={permissions}
            prefillRequest={quotePrefill}
            onQuotationsChange={setQuotations}
            onSyncAll={syncAll}
          />
        </TabsContent>}
      </Tabs>
    </div>
  );
}
