"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { EmploymentType } from "@prisma/client";
import type { HrmMastersData } from "../add-employee-wizard";
import type { ReportTabKey } from "@/modules/hrm/reports/calculations";
import { Button } from "@/components/ui/button";

const Advanced = dynamic(()=>import("./reports-workspace-view").then(m=>m.ReportsWorkspaceView));
export function FinalReport({masters,initialSubtab}:{masters:HrmMastersData; initialSubtab?:ReportTabKey; navSeq?:number}) {
  const today = new Date(Date.now()+19800000).toISOString().slice(0,10);
  const [advanced,setAdvanced]=useState(!!initialSubtab);
  const [query,setQuery]=useState("from="+today.slice(0,8)+"01&to="+today);
  const applied = new URLSearchParams(query);
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [data,setData]=useState<{headers:string[];rows:(string|number)[][]}>();
  const [error,setError]=useState(false);
  const url="/api/hrm/final-report?"+query;
  useEffect(()=>{
    if (advanced) return;
    const controller=new AbortController();
    setData(undefined);setError(false);
    fetch(url,{signal:controller.signal}).then(async r=>{
      if(!r.ok) throw Error();
      const payload = await r.json();
      if (!controller.signal.aborted) setData(payload);
    }).catch(()=>{if(!controller.signal.aborted)setError(true)});
    return ()=>controller.abort();
  },[url,advanced,refresh]);
  return <section className="space-y-4">
    <div className="flex justify-between items-center"><h2 className="text-lg font-semibold">{advanced?"Advanced reports":"Monthly final report"}</h2>
      <Button variant="outline" onClick={()=>{setDirty(false);setInvalid(false);setAdvanced(!advanced)}}>{advanced?"Monthly report":"Advanced reports"}</Button></div>
    {advanced?<Advanced initialSubtab={initialSubtab}/>:<div className="rounded-xl border bg-white p-4 space-y-4 text-sm">
      <form onChange={()=>{setDirty(true);setInvalid(false)}} className="flex flex-wrap items-end gap-2 [&_input]:border [&_select]:border [&_input]:rounded [&_select]:rounded [&_input]:p-2 [&_select]:p-2" onSubmit={e=>{
        e.preventDefault();const params=new URLSearchParams();
        new FormData(e.currentTarget).forEach((v,k)=>{if(String(v).trim())params.set(k,String(v).trim())});
        if (params.get("from")! > params.get("to")!) { setInvalid(true); return; }
        setData(undefined);
        setDirty(false);
        setInvalid(false);
        setQuery(params.toString());
        setRefresh(n=>n+1);
      }}>
        <label>From <input required name="from" type="date" defaultValue={applied.get("from")!}/></label>
        <label>To <input required name="to" type="date" defaultValue={applied.get("to")!}/></label>
        <select name="orgBranchId" defaultValue={applied.get("orgBranchId") || ""} aria-label="Branch"><option value="">All branches</option>{masters.branches?.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select name="departmentId" defaultValue={applied.get("departmentId") || ""} aria-label="Department"><option value="">All departments</option>{masters.departments.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select name="employmentType" defaultValue={applied.get("employmentType") || ""} aria-label="Employment type"><option value="">All types</option>{Object.values(EmploymentType).map(t=><option key={t}>{t}</option>)}</select>
        <input placeholder="Employee or code" name="search" defaultValue={applied.get("search") || ""}/><Button type="submit">Apply</Button>
      </form>
      {invalid ? <p role="alert">From date must be on or before the to date.</p> :
        dirty ? <p role="status">Apply the filters to view and export this report.</p> : error?<p role="alert">Unable to load report. Check the dates and permissions.</p>:!data?<p>Loading report…</p>:<>
        <div className="flex flex-wrap gap-4"><strong>{data.rows.length} {data.rows.length === 1 ? "employee" : "employees"}</strong>
          <a className="underline" href={url+"&format=excel"}>Excel</a><a className="underline" href={url+"&format=pdf"}>PDF</a></div>
        {!data.rows.length && <p>No matching employees in this period.</p>}
        <div className="overflow-auto max-h-[60vh]"><table className="phone-records w-full text-left whitespace-nowrap [&_td]:p-2 [&_th]:p-2">
          <thead className="sticky top-0 bg-slate-100"><tr>{data.headers.map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{data.rows.map(row=><tr key={row[0]} className="border-t">{row.map((v,i)=><td key={i} data-label={data.headers[i]}>{v}</td>)}</tr>)}</tbody>
        </table></div>
        <p className="text-slate-500">Present includes late arrivals, field visits and half days at 0.5. Workdays count recorded dates excluding holidays and weekly offs. Unmarked dates are excluded. OT hours include approved overtime only.</p>
      </>}
    </div>}
  </section>;
}
