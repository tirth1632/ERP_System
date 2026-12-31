"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { emitHrmLiveUpdate, useHrmLiveRefresh } from "@/lib/hrm-live-sync";

type Plan = { id: string; date: string; minutes: number; name: string; reason: string; status: string; own: boolean; review: boolean };

export function OvertimePlans() {
  const [data,setData] = useState<{canRequest:boolean; rows:Plan[]}>();
  const [busy,setBusy] = useState(false);
  const url = "/api/hrm/attendance/plans";
  const seq = useRef(0);
  const [failed,setFailed] = useState(false);
  async function load() {
    const id = ++seq.current;
    try {
      const res = await fetch(url, {cache:"no-store"});
      if (!res.ok) throw new Error();
      const next = await res.json();
      if (id === seq.current) { setFailed(false); setData(next); }
    } catch {
      if (id === seq.current) { setData(undefined); setFailed(true); }
    }
  }
  useEffect(() => { void load(); }, []);
  useHrmLiveRefresh(load);
  async function save(body: object, form?: HTMLFormElement) {
    setBusy(true);
    try {
      const res = await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)});
      if (!res.ok) { toast.error((await res.json().catch(()=>null))?.error || "Request failed"); return; }
      form?.reset();
      emitHrmLiveUpdate("overtime");
      await load();
      toast.success("Overtime request updated");
    } catch { toast.error("Unable to confirm the overtime request. Refresh before retrying."); } finally { setBusy(false); }
  }
  return <section className="joy-plans rounded-xl border border-slate-200 bg-white p-4 space-y-3">
    <h2 className="font-semibold">Planned overtime</h2>
    <p className="text-sm text-slate-500">Request permission before working extra hours. Payroll uses approved attendance below.</p>
    {failed ? <button type="button" onClick={load}>Plans unavailable. Retry</button> :
      !data ? <p>Loading plans…</p> : !data.rows.length && <p className="text-sm text-slate-500">No overtime plans.</p>}
    {data?.canRequest && <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void save(Object.fromEntries(new FormData(e.currentTarget)), e.currentTarget)}}>
      <label className="grid gap-1 text-xs font-medium">Date<input aria-label="Date" required type="date" name="date" min={new Date(Date.now()+19800000).toISOString().slice(0,10)} className="rounded border p-2 text-sm"/></label>
      <label className="grid gap-1 text-xs font-medium">Minutes<input required aria-label="Expected minutes" name="minutes" type="number" min="1" max="1440" placeholder="Minutes" className="w-28 rounded border p-2 text-sm"/></label>
      <label className="grid flex-1 gap-1 text-xs font-medium">Reason<input required aria-label="Reason" name="reason" minLength={2} maxLength={300} placeholder="Reason for overtime" className="min-w-40 flex-1 rounded border p-2 text-sm"/></label>
      <Button disabled={busy}>Request overtime</Button>
    </form>}
    <div className="max-h-56 overflow-auto">{data?.rows.map(r=><div key={r.id} className="flex flex-wrap items-center gap-2 border-t py-2 text-sm">
      <strong>{r.name}</strong>{r.date} · {r.minutes} min · {r.reason} · {r.status}
      {r.status==="PENDING" && (r.own ? ["CANCELLED"] : r.review ? ["APPROVED","REJECTED"] : []).map(status=>
        <Button size="sm" variant="outline" disabled={busy} key={status} onClick={()=>save({id:r.id,status})}>{status==="CANCELLED"?"Cancel":status==="APPROVED"?"Approve":"Reject"}</Button>)}
    </div>)}</div>
  </section>;
}
