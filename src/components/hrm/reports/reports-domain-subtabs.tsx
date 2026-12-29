"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatINR } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldVisitOsmMap } from "./field-visit-osm-map";
import { ReportsWorkspacePayload } from "./reports-types";

export function MetricInfoTooltip({ text }: { text: string }) {
  return (
    <span title={text} className="inline-flex items-center text-slate-400 hover:text-slate-600 cursor-help ml-1">
      <Info className="h-3.5 w-3.5" />
    </span>
  );
}

export function ReportsDomainSubtabs({
  activeSubTab,
  data,
}: {
  activeSubTab: string;
  data: ReportsWorkspacePayload;
}) {
  // 2. HEADCOUNT
  if (activeSubTab === "HEADCOUNT") {
    const hc = data.headcount;
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Total Scoped</CardDescription><CardTitle className="text-xl">{hc.cards.total}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Active</CardDescription><CardTitle className="text-xl text-emerald-700">{hc.cards.active}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">On Probation</CardDescription><CardTitle className="text-xl text-amber-700">{hc.cards.probation}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Notice Period</CardDescription><CardTitle className="text-xl text-rose-700">{hc.cards.notice}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Exited</CardDescription><CardTitle className="text-xl text-slate-500">{hc.cards.exited}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Contract Ratio</CardDescription><CardTitle className="text-xl">{hc.cards.contractRatioPct}%</CardTitle></CardHeader></Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Joiners vs Leavers (12 Months)</CardTitle>
            </CardHeader>
            <CardContent className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={hc.joinersVsLeavers}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="joiners" fill="#2cb79e" radius={[6,6,0,0]} name="Joiners" />
                  <Bar dataKey="leavers" fill="#dc2626" name="Leavers" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Department Strength vs Sanctioned Headcount</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto text-xs">
              <table className="w-full">
                <thead>
                  <tr className="border-b text-left text-slate-500">
                    <th className="py-1.5">Department</th>
                    <th className="py-1.5">Active</th>
                    <th className="py-1.5">Sanctioned</th>
                    <th className="py-1.5">Vacancy</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {hc.byDepartment.map((d) => (
                    <tr key={d.department}>
                      <td className="py-1.5 font-medium">{d.department}</td>
                      <td className="py-1.5">{d.count}</td>
                      <td className="py-1.5">{d.sanctioned ?? "-"}</td>
                      <td className="py-1.5">{d.vacancy !== null ? <Badge variant={d.vacancy > 0 ? "warning" : "success"}>{d.vacancy}</Badge> : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Tenure &amp; Age Bands</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              <div className="font-semibold text-slate-700">Tenure</div>
              {hc.byTenureBand.map((b) => <div key={b.label} className="flex justify-between"><span>{b.label}</span><span className="font-medium">{b.count}</span></div>)}
              <div className="font-semibold text-slate-700 pt-2">Age Band</div>
              {hc.byAgeBand.map((b) => <div key={b.label} className="flex justify-between"><span>{b.label}</span><span className="font-medium">{b.count}</span></div>)}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Location, Grade &amp; Gender</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              <div className="font-semibold text-slate-700">Location</div>
              {hc.byLocation.map((b) => <div key={b.label} className="flex justify-between"><span>{b.label}</span><span className="font-medium">{b.count}</span></div>)}
              <div className="font-semibold text-slate-700 pt-2">Grade</div>
              {hc.byGrade.map((b) => <div key={b.label} className="flex justify-between"><span>{b.label}</span><span className="font-medium">{b.count}</span></div>)}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">HR Milestones (Birthdays / Probation)</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 max-h-56 overflow-y-auto">
              {hc.upcomingEvents.length === 0 ? (
                <p className="text-slate-500">No upcoming events in current scope.</p>
              ) : (
                hc.upcomingEvents.map((ev, i) => (
                  <div key={i} className="flex justify-between rounded border px-2 py-1">
                    <span>{ev.fullName}</span>
                    <Badge variant="info">{ev.eventType}</Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // 3. ATTRITION
  if (activeSubTab === "ATTRITION" && data.attrition) {
    const at = data.attrition;
    return (
      <div className="space-y-4 text-xs">
        <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Attrition Formula:</strong> {at.formula} (Avg Headcount = {at.averageHeadcount})
          </span>
          <Badge variant="warning">Min Group Size Suppression: &lt; {at.minGroupSize}</Badge>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Period Rate</CardDescription><CardTitle className="text-xl">{at.attritionRatePct}%</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Annualized Rate</CardDescription><CardTitle className="text-xl text-amber-700">{at.annualizedRatePct}%</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Rolling 12M</CardDescription><CardTitle className="text-xl">{at.rolling12mRatePct}%</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Early (&lt; 1 Yr)</CardDescription><CardTitle className="text-xl text-rose-700">{at.earlyAttritionUnder1Yr}</CardTitle></CardHeader></Card>
        </div>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Attrition by Department</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {at.byDepartment.length === 0 ? (
              <p className="text-slate-500">No attrition recorded in selected filters.</p>
            ) : (
              at.byDepartment.map((r) => (
                <div key={r.label} className="flex items-center justify-between rounded border px-2.5 py-1.5">
                  <span>{r.label}</span>
                  <Badge variant="info">{r.count}</Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // 4. ATTENDANCE
  if (activeSubTab === "ATTENDANCE") {
    const att = data.attendance;
    return (
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Present / Half-Day</CardDescription><CardTitle className="text-xl text-emerald-700">{att.cards.presentDays} ({att.cards.halfDays})</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Absent</CardDescription><CardTitle className="text-xl text-rose-700">{att.cards.absentDays}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Absenteeism %</CardDescription><CardTitle className="text-xl">{att.cards.absenteeismPct}%</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Punctuality %</CardDescription><CardTitle className="text-xl text-blue-700">{att.cards.punctualityPct}%</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">On Leave / Holiday</CardDescription><CardTitle className="text-xl">{att.cards.onLeaveDays} / {att.cards.holidayDays}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Field Visits</CardDescription><CardTitle className="text-xl text-teal-700">{att.cards.fieldVisitsCount}</CardTitle></CardHeader></Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Weekday Pattern (Absent / Leave / Late)</CardTitle></CardHeader>
            <CardContent className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={att.weekdayPattern}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="day" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="absent" fill="#dc2626" name="Absent" />
                  <Bar dataKey="late" fill="#e99d53" radius={[6,6,0,0]} name="Late" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Face Verification (Aggregate Only — Zero Raw Biometrics)</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 pt-2">
              <div className="rounded bg-slate-50 p-3"><div className="text-slate-500">Match Success Rate</div><div className="text-lg font-bold text-emerald-700">{att.faceAggregate?.successRatePct ?? 100}%</div></div>
              <div className="rounded bg-slate-50 p-3"><div className="text-slate-500">Mismatch Rate</div><div className="text-lg font-bold text-rose-700">{att.faceAggregate?.mismatchRatePct ?? 0}%</div></div>
              <div className="rounded bg-slate-50 p-3"><div className="text-slate-500">Retry Rate</div><div className="text-lg font-bold text-amber-700">{att.faceAggregate?.retryRatePct ?? 0}%</div></div>
              <div className="rounded bg-slate-50 p-3"><div className="text-slate-500">Not Enrolled</div><div className="text-lg font-bold">{att.faceAggregate?.notEnrolledCount ?? 0}</div></div>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Attendance Flag Tuning &amp; Approve/Reject Ratio</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b text-left text-slate-500">
                    <th className="py-1.5">Flag Code</th>
                    <th className="py-1.5">Severity</th>
                    <th className="py-1.5">Total</th>
                    <th className="py-1.5">Open</th>
                    <th className="py-1.5">App / Rej</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {att.flagTuning.map((f) => (
                    <tr key={f.code}>
                      <td className="py-1.5 font-medium">{f.code}</td>
                      <td className="py-1.5"><Badge variant={f.severity === "HIGH" ? "destructive" : "warning"}>{f.severity}</Badge></td>
                      <td className="py-1.5">{f.total}</td>
                      <td className="py-1.5">{f.open}</td>
                      <td className="py-1.5">{f.approved} / {f.rejected}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Field Visits Map (OpenStreetMap + CRM Links)</CardTitle>
              <CardDescription className="text-xs">Rendered using Leaflet &amp; OpenStreetMap tiles (no Google Maps).</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <FieldVisitOsmMap visits={att.fieldVisits} />
              <div className="max-h-32 overflow-y-auto space-y-1">
                {att.fieldVisits.slice(0, 8).map((fv) => (
                  <div key={fv.id} className="flex items-center justify-between border-b pb-1">
                    <span>{fv.employeeName} → {fv.customerId ? <Link href={`/crm/customers/${fv.customerId}`} className="text-amber-700 underline">{fv.customerName}</Link> : fv.customerName} ({fv.city})</span>
                    <span className="text-slate-500">{fv.visitDate}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // 5. LEAVE
  if (activeSubTab === "LEAVE" && data.leave) {
    const lv = data.leave;
    return (
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Earned Leave Liability</CardDescription><CardTitle className="text-xl">{formatINR(lv.encashmentLiabilityTotal)}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Total LOP Days</CardDescription><CardTitle className="text-xl text-rose-700">{lv.totalLopDays}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Comp-Off (Earned / Used / Exp)</CardDescription><CardTitle className="text-lg">{lv.compOff.earnedDays} / {lv.compOff.usedDays} / {lv.compOff.expiredDays}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Next 30d Approved Absences</CardDescription><CardTitle className="text-xl text-amber-700">{lv.upcoming30DayAbsences.length}</CardTitle></CardHeader></Card>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Leave Usage by Department</CardTitle></CardHeader>
            <CardContent className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={lv.usageByDepartment}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="department" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="days" fill="#e99d53" radius={[6,6,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">30-Day Team Availability Forecast</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 max-h-56 overflow-y-auto">
              {lv.upcoming30DayAbsences.length === 0 ? <p className="text-slate-500">Full team available over next 30 days.</p> : lv.upcoming30DayAbsences.map((a, i) => (
                <div key={i} className="flex justify-between rounded border px-2 py-1">
                  <span>{a.employeeName} ({a.departmentName})</span>
                  <span>{a.date} ({a.dayValue}d)</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // 6. OVERTIME
  if (activeSubTab === "OVERTIME") {
    const ot = data.overtime;
    return (
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Approved OT Hours</CardDescription><CardTitle className="text-xl">{ot.approvedHours} hrs</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Approved OT Cost</CardDescription><CardTitle className="text-xl">{ot.approvedCost !== null ? formatINR(ot.approvedCost) : "Restricted"}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">OT % of Payroll</CardDescription><CardTitle className="text-xl">{ot.overtimePctOfPayroll !== null ? `${ot.overtimePctOfPayroll}%` : "Restricted"}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Above Limit ({ot.monthlyLimitHours}h)</CardDescription><CardTitle className="text-xl text-rose-700">{ot.employeesOverLimit.length}</CardTitle></CardHeader></Card>
        </div>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Overtime by Employee</CardTitle>
            <CardDescription className="text-xs">Verify monthly overtime against Factories Act / Gujarat statutory caps with your labor consultant.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-1.5">Emp Code</th><th className="py-1.5">Employee</th><th className="py-1.5">Dept</th><th className="py-1.5">Approved Hrs</th><th className="py-1.5">Pending Hrs</th><th className="py-1.5">Cost</th></tr></thead>
              <tbody className="divide-y">
                {ot.byEmployee.map((r) => (
                  <tr key={r.empCode}><td className="py-1.5">{r.empCode}</td><td className="py-1.5 font-medium">{r.employeeName}</td><td className="py-1.5">{r.departmentName}</td><td className="py-1.5">{r.hours}</td><td className="py-1.5">{r.pendingHours}</td><td className="py-1.5">{r.cost !== null ? formatINR(r.cost) : "Restricted"}</td></tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    );
  }

  // 7. PAYROLL COST
  if (activeSubTab === "PAYROLL_COST" && data.payrollCost) {
    const pc = data.payrollCost;
    return (
      <div className="space-y-4 text-xs">
        <div className={`rounded border p-2.5 flex items-center justify-between ${pc.reconciliation.reconciled ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
          <span className="flex items-center gap-2 font-medium">
            {pc.reconciliation.reconciled ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            Full payroll register · difference {formatINR(pc.reconciliation.difference)}
          </span>
          {pc.currentRun?.isProvisional && <Badge variant="warning">Provisional ({pc.currentRun.status})</Badge>}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Total CTC Cost</CardDescription><CardTitle className="text-xl">{formatINR(pc.currentRun?.totalCtcCost ?? 0)}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">{pc.currentRun?.status === "PAID" ? "Net Disbursed" : "Net Pay"}</CardDescription><CardTitle className="text-xl text-emerald-700">{formatINR(pc.currentRun?.totalNetPay ?? 0)}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Cost / Employee</CardDescription><CardTitle className="text-xl">{formatINR(pc.currentRun?.costPerEmployee ?? 0)}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Monthly Budget Variance</CardDescription><CardTitle className="text-xl">{formatINR(pc.currentRun?.budgetVariance ?? 0)}</CardTitle></CardHeader></Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Gross pay and total payroll cost</CardTitle></CardHeader>
            <CardContent className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pc.monthlySeries}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="gross" fill="#8881ee" radius={[6,6,0,0]} name="Gross" />
                  <Bar dataKey="ctc" fill="#2cb79e" radius={[6,6,0,0]} name="Total CTC" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Employees by salary range</CardTitle></CardHeader>
            <CardContent className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pc.salaryBands}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="band" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#e99d53" radius={[6,6,0,0]} name="Headcount" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // 9. EXPENSES
  if (activeSubTab === "EXPENSES" && data.expenses) {
    const ex = data.expenses;
    return (
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Claims</CardDescription><CardTitle className="text-xl">{ex.claimsCount}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Outstanding Advances</CardDescription><CardTitle className="text-xl text-amber-700">{formatINR(ex.outstandingAdvancesTotal)}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Policy Flags</CardDescription><CardTitle className="text-xl">{ex.flaggedCount}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-1"><CardDescription className="text-xs">Reduced / Rejected</CardDescription><CardTitle className="text-xl text-rose-700">{ex.reducedOrRejectedCount}</CardTitle></CardHeader></Card>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Department Budget vs Actual Spend</CardTitle></CardHeader>
            <CardContent className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ex.budgetVsActual}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="department" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="budget" fill="#94a3b8" name="Budget" />
                  <Bar dataKey="actual" fill="#e99d53" radius={[6,6,0,0]} name="Actual" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Pending Claims Ageing</CardTitle></CardHeader>
            <CardContent className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ex.ageingBuckets}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="bucket" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="amount" fill="#dc2626" name="Pending INR" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return null;
}
