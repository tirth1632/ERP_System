"use client";
import { useState } from "react";
import { EmploymentType,HrmRole } from "@prisma/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { HrmMastersData } from "./add-employee-wizard";

const documents = [
 ["OTHER","Photograph"],["OTHER","Identity proof"],["PAN","PAN card"],["OTHER","Address proof"],
 ["OTHER","Bank proof"],["OFFER_LETTER","Appointment letter"],["CERTIFICATE","Education certificate"],
 ["EXPERIENCE_LETTER","Experience letter"],["OTHER","Driving licence"],["OTHER","PF and ESIC"],
 ["OTHER","Signed company policies"],["OTHER","Attendance and location acknowledgement"],
];
export function DocumentChecklist({masters,refresh}:{masters:HrmMastersData;refresh:()=>void}){
  const [busy,setBusy]=useState(false);
  return <details className="rounded-lg border bg-white p-3 text-sm">
    <summary className="cursor-pointer font-medium">Request documents by department</summary>
    <form className="mt-3 space-y-3" onSubmit={async e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      const items=form.getAll("doc").map(index=>{const [category,title]=documents[Number(index)];return {category,title}});
      if(!items.length)return toast.error("Select at least one document");
      if(!window.confirm("Request the selected documents from all matching employees and notify them in the portal?"))return;
      setBusy(true);
      try{
        const result=await fetch("/api/hrm/document-checklist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
          departmentId:form.get("department"),role:form.get("role")||undefined,employmentType:form.get("employment")||undefined,due:form.get("due"),items
        })});
        if(!result.ok)throw Error();
        toast.success((await result.json()).count+" new requests created");refresh();
      }catch{toast.error("Could not request documents");}finally{setBusy(false)}
    }}>
      <div className="flex flex-wrap gap-3 [&_select]:rounded [&_select]:border [&_select]:p-2">
        <select required name="department" aria-label="Department"><option value="">Select department</option>{masters.departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <select name="role" aria-label="HR role"><option value="">All HR roles</option>{Object.values(HrmRole).map(r=><option key={r}>{r}</option>)}</select>
        <select name="employment" aria-label="Employment type"><option value="">All employment types</option>{Object.values(EmploymentType).map(r=><option key={r}>{r}</option>)}</select>
        <label>Due <input type="date" name="due" min={new Date(Date.now()+19800000).toISOString().slice(0,10)} required className="rounded border p-2"/></label>
      </div>
      <div className="grid gap-2 md:grid-cols-3">{documents.map(([,name],i)=><label key={name}><input name="doc" type="checkbox" value={i}/> {name}</label>)}</div>
      <Button type="submit" disabled={busy}>Request missing documents</Button>
    </form>
  </details>;
}
