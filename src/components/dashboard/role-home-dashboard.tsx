import { ManufacturingCards } from "./manufacturing-cards";
import type { ManufacturingSnapshot } from "@/modules/production/dashboard";
import type { ledgerSummary } from "@/modules/account/ledger";
import type { ChartTab, accountSnapshot, workforceSnapshot } from "@/lib/dashboard-charts";
import Link from "next/link";
import { ArrowUpRight, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, Clock3, Factory, FileText,
  Landmark, ListChecks, MapPin, Receipt, Truck, Users, Wallet, type LucideIcon } from "lucide-react";
import { Bars, card, ChartCard, Columns, grid, Heading, money, number, Ring } from "./dashboard-charts";
import { DashboardRefresh } from "./dashboard-refresh";

export interface DashboardPayload {
  version: string | null;
  updatedAt: string;
  ledger?: Awaited<ReturnType<typeof ledgerSummary>>;
  account?: Awaited<ReturnType<typeof accountSnapshot>>;
  workforce?: Awaited<ReturnType<typeof workforceSnapshot>>;
  roleCode: string;
  manufacturing?: ManufacturingSnapshot;
  canViewAccount?: boolean;
  roleName: string;
  userName: string;
  departmentName: string | null;
  empCode: string | null;
  employeeId: string | null;
  // Admin & Heads
  activeAdminCount?: number;
  crmTabs?: ChartTab[];
  reminders?: Array<{ title:string; due:string }>;
  hrmTabs?: ChartTab[];
  crmStats?: {
    activeLeads: number;
    pipelineValue: number;
    wonValue: number;
    dueFollowUpsToday: number;
    openQuotations?: number;
  };
  salesOrderStats?: {
    confirmedCount: number;
    pendingDispatchCount: number;
    dispatchedCount: number;
    recentOrders: Array<{
      id: string;
      orderNumber: string;
      partyName: string;
      status: string;
      orderDate: string;
    }>;
  };
  hrmStats?: {
    totalEmployees: number;
    presentToday: number;
    halfDayToday: number;
    lateToday: number;
    onLeaveToday: number;
    absentToday: number;
    pendingLeave: number;
    pendingOvertime: number;
    pendingRegularization: number;
    pendingExpense?: number;
  };
  // Employee self
  selfStats?: {
    todayStatus: string;
    checkInAt: string | null;
    checkOutAt: string | null;
    annualLeaveAvailable: number;
    pendingLeaves: number;
    payslipCount: number;
    latestNetPay: number | null;
    pendingExpenses: number;
    assignedLeadsCount: number;
    dueFollowUpsCount: number;
  };
  recentAudit?: Array<{
    id: string;
    action: string;
    entityType: string;
    actorName: string;
    createdAt: string;
  }>;
}

type Metric = [string, string, string, LucideIcon, string, string];
type Task = [string, number, string, LucideIcon];
const hr = "/hrm?tab=", expenses = "/hrm?tab=payroll&section=expenses", payroll = "/hrm?tab=payroll";
const time = (value:string|null) => value ? new Date(value).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"}) : "—";

function Section({title,icon:Icon,children}:{title:string;icon:LucideIcon;children:React.ReactNode}) {
  return <section className="space-y-3">
    <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Icon className="size-5 text-slate-500"/>{title}</h2>
    {children}
  </section>;
}

export function RoleHomeDashboard({data:d}:{data:DashboardPayload}) {
  const { crmStats:crm, hrmStats:h, selfStats:self, account, workforce:w, salesOrderStats:orders } = d;
  const attendance = d.hrmTabs?.[0];
  const latest = account?.history[0];
  const tasks:Task[] = [];
  const metrics:Metric[] = [];
  if (h) {
    metrics.push(["Present today",h.presentToday+" / "+h.totalEmployees,h.lateToday+" late · "+h.onLeaveToday+" on leave",Users,hr+"attendance","#098878"]);
    tasks.push(["Leave requests",h.pendingLeave,hr+"leave",CalendarDays],
      ["Overtime requests",h.pendingOvertime,hr+"overtime",Clock3],
      ["Attendance corrections",h.pendingRegularization,hr+"attendance&subtab=regularizations",FileText]);
    if (h.pendingExpense !== undefined) tasks.push(["Expense approvals",h.pendingExpense,expenses+"&subtab=approvals",Receipt]);
  }
  if (self) {
    metrics.push(["Attendance today",self.todayStatus.replaceAll("_"," ").toLowerCase(),
      "In "+time(self.checkInAt)+" · Out "+time(self.checkOutAt),Clock3,hr+"attendance","#098878"],
      ["Available leave",number(self.annualLeaveAvailable)+" days",self.pendingLeaves+" pending request"+(self.pendingLeaves===1?"":"s"),CalendarDays,hr+"leave","#7854ca"]);
    tasks.push(["My leave requests",self.pendingLeaves,hr+"leave",CalendarDays],
      ["My expense claims",self.pendingExpenses,expenses+"&subtab=claims",Receipt]);
  }
  if (crm) {
    metrics.push(["Open pipeline",money(crm.pipelineValue),crm.activeLeads+" active leads"+(crm.openQuotations===undefined?"":" · "+crm.openQuotations+" open quotes"),BriefcaseBusiness,"/crm","#4c60d0"]);
    tasks.unshift(["Follow-ups due",crm.dueFollowUpsToday,"/crm?tab=followups",Clock3]);
  }
  if (orders) {
    metrics.push(["Orders to dispatch",number(orders.confirmedCount+orders.pendingDispatchCount),orders.dispatchedCount+" dispatched",Truck,"#orders","#4c60d0"]);
  }
  if (account) metrics.push([account.company?"Payroll · net pay":"My latest net pay",latest?money(latest.net):"—",
    latest? latest.label+" · "+latest.status : "No regular payroll yet",Wallet,payroll,"#8551bd"]);
  const taskColors = ["#5368dc","#0d9b8c","#9171da","#e7a12a","#e76772"];
  const pending = tasks.reduce((n,t)=>n+t[1],0);
  if(tasks.length && metrics.length<4) metrics.push(["Needs attention",number(pending),"Pending and due items",ListChecks,"#pending","#b36a07"]);
  const date = new Date(d.updatedAt).toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Kolkata"});
  return <div className="space-y-6 pb-5 text-slate-900 tabular-nums">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Welcome, {d.userName}</h1>
        <p className="mt-1 text-sm text-slate-500">{[date,d.roleName,d.departmentName,d.empCode].filter(Boolean).join(" · ")}</p>
      </div>
      <DashboardRefresh version={d.version} updatedAt={d.updatedAt}
        deadlines={[d.workforce?.nextChange, ...(d.reminders ?? []).map(r => Date.parse(r.due))]}/>
    </header>
    {d.activeAdminCount !== undefined && d.activeAdminCount < 2 &&
      <Link className="block rounded-xl bg-amber-50 p-3 text-sm text-amber-900" href="/settings?tab=users">Only one active admin. Review backup access →</Link>}
    <div className="joy-metrics grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
      {metrics.map(([name,value,detail,Icon,href,tone],index)=>
        <Link data-tone={["mint","sky","lilac","honey"][index%4]} key={name} href={href} prefetch={false} className={card+" relative transition max-sm:p-3 hover:border-slate-300 hover:shadow-sm"}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 sm:text-sm">{name}</span>
            <span className="rounded-xl p-1 sm:p-2" style={{color:tone,background:tone+"12"}}><Icon className="size-[18px]"/></span>
          </div>
          <p className="mt-1 break-words text-lg font-bold capitalize tracking-tight sm:text-2xl">{value}</p>
          <p className="mt-1.5 text-[11px] text-slate-500 sm:text-xs">{detail}</p>
        </Link>)}
    </div>

    <div className={attendance && tasks.length ? "grid gap-4 xl:grid-cols-[1.8fr_1fr]" : "grid gap-4"}>
      {attendance && <article className={card+" @container"}>
        <Heading name={attendance.distribution} note={self?"Your attendance record":"Present includes late arrivals and field visits"} href={hr+"attendance"}/>
        <div className="grid items-center gap-6 @min-[550px]:grid-cols-[1fr_1.15fr]">
          <Ring points={attendance.slices} label={attendance.totalLabel}/>
          <div className="min-w-0">
            <p className="mb-1 text-xs font-semibold text-slate-600">Present · last 7 days</p>
            <Columns points={attendance.bars}/>
          </div>
        </div>
      </article>}
      {tasks.length>0 && <article id="pending" className={card+" scroll-mt-20"}>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold tracking-tight">{self?"My pending work":"Needs attention"}</h3>
          <strong className="text-lg text-amber-700">{pending}</strong>
        </div>
        <div aria-hidden="true" className="mb-2 flex h-2 overflow-hidden rounded-full bg-slate-100">
          {tasks.map(([name,count],i)=><span key={name} style={{flex:count,background:taskColors[i]}}/>)}
        </div>
        <div className="divide-y divide-slate-100">{tasks.map(([name,count,href,Icon],i)=>
          <Link key={name} href={href} prefetch={false} className="flex items-center gap-2.5 py-2.5 text-sm text-slate-700 hover:text-indigo-700">
            <Icon className="size-4 shrink-0" style={{color:taskColors[i]}}/><span className="flex-1">{name}</span>
            <b className={count?"text-slate-900":"text-slate-400"}>{count}</b><ArrowUpRight className="size-3.5 text-slate-400"/>
          </Link>)}</div>
      </article>}
    </div>
    {orders && <section id="orders" className={card+" scroll-mt-20"}>
      <h2 className="mb-4 flex items-center gap-2 font-semibold"><Truck className="size-5"/>Orders to dispatch</h2>
      <div className={grid}>
        <Bars points={[{name:"Confirmed",value:orders.confirmedCount},{name:"Pending dispatch",value:orders.pendingDispatchCount},{name:"Dispatched",value:orders.dispatchedCount}]}/>
        <div className="space-y-2 text-xs">{orders.recentOrders.map(o=>
          <div className="flex flex-wrap justify-between gap-2" key={o.id}><strong>{o.orderNumber}</strong><span>{o.partyName}</span><span className="capitalize text-slate-500">{o.status.replaceAll("_"," ").toLowerCase()}</span></div>)}
          {!orders.recentOrders.length && <p>No orders awaiting dispatch</p>}</div>
      </div>
    </section>}
    {d.crmTabs && <Section title={self?"My CRM":"CRM overview"} icon={ChartNoAxesCombined}>
      <div className={grid}>
        {d.crmTabs.map(tab=><ChartCard tab={tab} key={tab.name} href={"/crm?tab="+tab.name.toLowerCase().replace("-","")}/>)}
        {d.crmTabs.length===3 && <article className={card}>
          <Heading name="Next follow-ups" note="Earliest pending tasks" href="/crm?tab=followups"/>
          <div className="divide-y divide-slate-100">
            {d.reminders?.map((r,i)=><div className="py-3 text-sm" key={i}>
              <p className="break-words font-medium">{r.title}</p>
              <time className={r.due<d.updatedAt?"text-xs text-rose-700":"text-xs text-slate-500"}>
                {r.due<d.updatedAt && "Overdue · "}{new Date(r.due).toLocaleDateString("en-IN",{day:"numeric",month:"short",timeZone:"Asia/Kolkata"})} · {time(r.due)}
              </time>
            </div>)}
            {!d.reminders?.length && <p className="text-sm text-slate-500">No follow-ups pending</p>}
          </div>
        </article>}
      </div>
      {d.crmTabs.length!==3 && d.reminders && d.reminders.length>0 && <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <span className="flex items-center gap-2 text-sm font-medium"><Clock3 className="size-4 text-indigo-600"/>Next follow-ups</span>
        {d.reminders.map((r,i)=><Link href="/crm?tab=followups" key={i} className="flex min-w-0 flex-1 basis-44 flex-col gap-1 text-xs">
          <span className="truncate font-medium" title={r.title}>{r.title}</span>
          <time className={r.due<d.updatedAt?"text-rose-700":"text-slate-500"}>
            {r.due<d.updatedAt && "Overdue · "}{new Date(r.due).toLocaleDateString("en-IN",{day:"numeric",month:"short",timeZone:"Asia/Kolkata"})} · {time(r.due)}
          </time>
        </Link>)}
      </div>}
      {crm && <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
        <span>Won lead value <strong>{money(crm.wonValue)}</strong></span>
        <span>Follow-ups due by today <strong>{crm.dueFollowUpsToday}</strong></span>
      </div>}
    </Section>}
    {d.hrmTabs && <Section title={self?"My HRM":"HRM overview"} icon={Users}>
      <div className={grid}>
        {d.hrmTabs.slice(1).map(tab=><ChartCard key={tab.name} tab={tab} href={hr+tab.name.toLowerCase()}/>)}
        {w && <>
          <article className={card}>
            <Heading name="Employees" href={hr+"employees"} note={w.total+" employees · "+w.enrolled+" enrolled for face attendance"}/>
            <Bars points={w.departments} tone="#0d9b8c"/>
          </article>
          <article className={card}>
            <Heading name="Live tracking" href={hr+"tracking"} note="Checked in and still working today"/>
            <Ring points={[{name:"Live",value:w.live},{name:"Recent",value:w.recent},{name:"Offline",value:w.working-w.live-w.recent}]} label="working"/>
            <div className="mt-5 flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <MapPin className="size-4"/>{w.low} reporting battery at or below 20%
            </div>
            <p className="mt-3 text-xs text-slate-500">Live within 3 minutes · Recent within 90 minutes</p>
          </article>
        </>}
      </div>
    </Section>}
    {d.manufacturing && <Section title="Manufacturing" icon={Factory}>
      <ManufacturingCards data={d.manufacturing}/>
    </Section>}

    {d.ledger && <Section title="Account" icon={Landmark}>
      <div className="grid min-w-0 gap-4 xl:grid-cols-3">
        <div className={card}>
          <Heading name="Sale" href="/account?tab=sale" note="Customer invoices" />
          <Bars currency tone="#0d9b8c" points={[{name:"Sales this month",value:d.ledger.sales},{name:"To collect · all bills",value:d.ledger.receivable}]} />
        </div>
        <div className={card}>
          <Heading name="Purchase" href="/account?tab=purchase" note="Supplier bills" />
          <Bars currency tone="#9171da" points={[{name:"Purchases this month",value:d.ledger.purchases},{name:"To pay · all bills",value:d.ledger.payable}]} />
        </div>
        <div className={card}>
          <Heading name="Banking" href="/account?tab=banking" note="Recorded this month" />
          <Bars currency points={[{name:"Money in",value:d.ledger.incoming},{name:"Money out",value:d.ledger.outgoing}]} />
        </div>
      </div>
    </Section>}

    {account && <Section title={account.company?"Payroll & expenses":"My pay & expenses"} icon={Wallet}>
      <div className={grid}>
        <article className={card}>
          <Heading name={account.company?"Regular payroll":"My regular payslips"} href={payroll}
            note={latest?latest.label+" · "+latest.status:"No payroll records available"}/>
          {latest && <>
            <div className="mb-4 flex flex-wrap justify-between gap-3">
              {[["Gross",latest.gross],["Deductions",latest.deductions],["Net pay",latest.net]].map(([key,value])=>
                <div key={key}><p className="text-xs text-slate-500">{key}</p><b className="text-sm">{money(Number(value))}</b></div>)}
            </div>
            <p className="text-xs font-semibold text-slate-600">Net pay by period</p>
            <Columns currency points={account.history.map(r=>({name:r.label,value:r.net})).reverse()} tone="#8551bd"/>
          </>}
          {self && <p className="mt-3 text-xs text-slate-500">{self.payslipCount} released payslips across all cycles</p>}
        </article>
        <ChartCard href={expenses+"&subtab=claims"} tab={{
          name:"Expenses & bills",totalLabel:"claims",distribution:account.company?"Company claims · all periods":"My claims · all periods",
          slices:account.claims, comparison:"Claimed amount by status",currency:true,
          bars:account.claims.map(c=>({name:c.name,value:c.amount})),
        }}/>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <Link href={expenses+"&subtab=advances"} prefetch={false} className="text-slate-600">Outstanding travel advances <strong className="ml-1 text-slate-900">{money(account.outstanding)}</strong></Link>
      {account.company && <Link href="/hrm?tab=payroll&section=reports" prefetch={false} className="inline-flex items-center gap-1 text-sm font-medium text-indigo-700">Financial reports <ArrowUpRight className="size-4"/></Link>}
      </div>
    </Section>}
    {d.recentAudit && <article className={card}>
      <Heading name="Recent activity" note={d.activeAdminCount+" active admins"} href="/settings?tab=audit"/>
      <div className="divide-y divide-slate-100">
        {d.recentAudit.map(a=><div key={a.id} className="flex flex-wrap items-center gap-2 py-2.5 text-xs">
          <span className="size-2 rounded-full bg-indigo-400"/>
          <strong>{a.actorName}</strong><span className="capitalize text-slate-500">{a.action.replaceAll("_"," ").toLowerCase()}</span>
          <span className="break-all">{a.entityType}</span>
          <time className="ml-auto text-slate-500">{new Date(a.createdAt).toLocaleDateString("en-IN",{day:"numeric",month:"short",timeZone:"Asia/Kolkata"})} · {time(a.createdAt)}</time>
        </div>)}
      </div>
      <Link href="/settings" prefetch={false} className="mt-3 inline-flex items-center gap-1 text-sm text-indigo-700">Settings & permissions <ArrowUpRight className="size-4"/></Link>
    </article>}
  </div>;
}
