"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Briefcase,
  Building2,
  CalendarClock,
  FileText,
  IndianRupee,
} from "lucide-react";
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
  const [quotePrefill, setQuotePrefill] = useState<(QuotePrefillTarget & { seq: number }) | null>(
    null
  );

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    if (t && ["leads", "customers", "followups", "quotations"].includes(t)) {
      setActiveTab(t);
    }
  }, []);

  const syncAll = useCallback(async () => {
    try {
      const [sumRes, leadRes, custRes, fuRes, quoteRes] = await Promise.all([
        fetch("/api/crm/summary", { cache: "no-store" }),
        fetch("/api/crm/leads", { cache: "no-store" }),
        fetch("/api/crm/customers", { cache: "no-store" }),
        fetch("/api/crm/follow-ups?filter=ALL", { cache: "no-store" }),
        fetch("/api/crm/quotations", { cache: "no-store" }),
      ]);

      const [sumData, leadData, custData, fuData, quoteData] = await Promise.all([
        sumRes.ok ? sumRes.json() : null,
        leadRes.ok ? leadRes.json() : null,
        custRes.ok ? custRes.json() : null,
        fuRes.ok ? fuRes.json() : null,
        quoteRes.ok ? quoteRes.json() : null,
      ]);

      if (sumData?.summary) setSummary(sumData.summary);
      if (leadData?.leads) setLeads(leadData.leads);
      if (custData?.customers) setCustomers(custData.customers);
      if (fuData?.followUps) setFollowUps(fuData.followUps);
      if (quoteData?.quotations) setQuotations(quoteData.quotations);
    } catch {
      // Ignore transient network errors
    }
  }, []);

  function handleCreateQuoteFromTarget(target: QuotePrefillTarget) {
    setActiveTab("quotations");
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
          Customer Relationship Management
        </h1>
        <p className="text-sm text-slate-500">
          Joyous Industries leads, customers, follow-ups &amp; GST quotations
        </p>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label} className="border-slate-200">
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
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="w-full justify-start">
          <TabsTrigger value="leads">Leads ({leads.length})</TabsTrigger>
          <TabsTrigger value="customers">Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="followups">Follow-ups ({followUps.length})</TabsTrigger>
          <TabsTrigger value="quotations">Quotations ({quotations.length})</TabsTrigger>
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

        <TabsContent value="quotations">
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
        </TabsContent>
      </Tabs>
    </div>
  );
}
