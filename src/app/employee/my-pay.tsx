"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ReceiptText } from "lucide-react";
import { useHrmLiveRefresh } from "@/lib/hrm-live-sync";
import { formatINR } from "@/lib/utils";

type PayData = {
  slips: {
    id: string; status: string; grossEarnings: string; netPay: string;
    totalDeductions: string; incentiveBonus: string; overtimePay: string;
    payrollRun: { month: number; year: number; runType: string };
  }[];
  commissions: {
    id: string; reference: string; period: string; basis: string;
    rate: string; amount: string; status: string;
  }[];
};

function periodLabel(year: number, month: number) {
  return new Date(year, month - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

export function MyPay() {
  const [data, setData] = useState<PayData>();
  const [failed, setFailed] = useState(false);
  const [section, setSection] = useState("Payslips");
  const request = useRef<AbortController | null>(null);

  async function load() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const res = await fetch("/api/hrm/my-pay", { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw Error();
      const value = await res.json();
      if (!controller.signal.aborted) {
        setData(value);
        setFailed(false);
      }
    } catch {
      if (!controller.signal.aborted) {
        setData(undefined);
        setFailed(true);
      }
    }
  }
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, []);
  useHrmLiveRefresh(load);
  if (failed) return <div role="alert">Could not load pay details. <button className="underline" onClick={load}>Retry</button></div>;
  if (!data) return <p role="status">Loading pay details…</p>;

  const card = "rounded-2xl border border-slate-200 bg-white p-4 text-sm";
  return <section className="space-y-3 tabular-nums" aria-label="My pay">
    <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
      {["Payslips", "Commissions"].map(name => <button key={name} aria-pressed={section === name}
        onClick={() => setSection(name)}
        className="rounded-lg px-2 py-3 text-sm font-semibold aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm">{name}</button>)}
    </div>
    {section === "Payslips" ? <>
      {!data.slips.length && <p className={card}>Your payslips will appear after payroll approval.</p>}
      {data.slips.map(({id, payrollRun: run, ...item}) => <details key={id} className={card}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block font-semibold">{periodLabel(run.year, run.month)}</span>
            <span className="text-xs text-slate-500">{run.runType.replaceAll("_", " ")} · {item.status}</span>
            <strong className="mt-2 block text-2xl tracking-tight">{formatINR(item.netPay)}</strong>
            <span className="text-xs text-slate-500">Take-home pay</span>
          </span>
          <ChevronDown aria-hidden className="size-5 shrink-0"/>
        </summary>
        <dl className="mt-3 space-y-2 border-t pt-3">
          {Object.entries({"Gross pay": item.grossEarnings, "Overtime included": item.overtimePay,
            "Incentives & bonuses included": item.incentiveBonus, "Total deductions": item.totalDeductions})
            .map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-2">
              <dt>{label}</dt><dd className="font-semibold">{formatINR(value)}</dd>
            </div>)}
        </dl>
        <a className="mt-3 block rounded-xl bg-indigo-600 px-3 py-3 text-center font-semibold text-white"
          href={`/api/hrm/payroll/export?type=payslip&itemId=${encodeURIComponent(id)}`}>Save payslip PDF</a>
      </details>)}
    </> : <>
      {!data.commissions.length && <p className={card}>No commissions recorded yet.</p>}
      {data.commissions.map(row => <article key={row.id} className={card}>
        <div className="flex items-center gap-2 font-semibold"><ReceiptText aria-hidden size={16} className="shrink-0"/>{row.reference}</div>
        <p className="mt-1 text-xs text-slate-500">{periodLabel(Number(row.period.slice(0,4)), Number(row.period.slice(5)))} · {formatINR(row.basis)} × {row.rate}%</p>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <strong className="text-xl">{formatINR(row.amount)}</strong>
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">{row.status}</span>
        </div>
      </article>)}
    </>}
  </section>;
}
