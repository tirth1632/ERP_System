"use client";
import {useEffect,useState} from "react";
import {companyDestination} from "@/lib/company-navigation";
import {confirmSwitch,watchEdits} from "./workspace-edits";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select} from "@/components/ui/select";

type Space={code:string;name:string};
type Directory={spaces:(Space&{grants:{userId:string}[]})[];people:{id:string;name:string;email:string;roleCode:string;eligible:boolean}[]};
async function post(data:object){
  const res=await fetch("/api/companies",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const result=await res.json();
  if(!res.ok)throw new Error(result.error||"Company update failed.");
}
export function CompanyPicker({spaces,current,editor}:{spaces:Space[];current:string;editor:boolean}){
  const [busy,setBusy]=useState(false);

  const router=useRouter();
  if(spaces.length<2)return null;
  return <div className="px-4 pt-3">
    <label className="text-xs text-slate-300">Switch company
      <Select aria-label="Switch company" className="mt-1 min-h-11 text-slate-900" value={current} disabled={busy} onChange={async e=>{
        const code=e.target.value;
        if(busy || code===current)return;
        setBusy(true);
        try{
          if(!await confirmSwitch(current)){setBusy(false);return}
          await post({action:"switch",code});
          try{localStorage.setItem("joyous-workspace",JSON.stringify({code,at:Date.now()}))}catch{}
          location.replace(editor && location.pathname !== "/crm" ? "/crm" : companyDestination(location));
        }catch(err){toast.error((err as Error).message);setBusy(false);router.refresh()}
      }}>{spaces.map(s=><option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}</Select>
    </label>
  </div>
}

export function CompanySpaces(){
  const [data,setData]=useState<Directory>();
  const [busy,setBusy]=useState(false);
  const router=useRouter();
  async function load(){
    const res=await fetch("/api/companies",{cache:"no-store"});
    if(res.ok)setData(await res.json());
  }
  useEffect(()=>{void load().catch(()=>toast.error("Could not load companies."))},[]);
  async function submit(payload:object,form?:HTMLFormElement){
    setBusy(true);
    try{await post(payload);form?.reset();await load();router.refresh();toast.success("Company settings updated")}
    catch(err){toast.error((err as Error).message)}
    finally{setBusy(false)}
  }
  if(!data)return null;
  return <section className="mb-5 space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="text-lg font-semibold">Companies</h2>
    <p className="text-sm text-slate-500">New companies start empty. Switch in the sidebar to set their logo, GST details, staff and payroll. Linked users sign in with their main login. Local staff use their company code.</p>
    <form className="flex flex-wrap items-end gap-3 text-sm" onSubmit={e=>{e.preventDefault();void submit({action:"create",...Object.fromEntries(new FormData(e.currentTarget))},e.currentTarget)}}>
      <label className="min-w-0 flex-1 basis-52">New company name<Input name="name" required minLength={2} maxLength={150}/></label>
      <label>Company code<Input placeholder="e.g. west" name="code" pattern="[A-Za-z][A-Za-z0-9_]{1,29}" required/></label>
      <Button disabled={busy}>Add company</Button>
    </form>
    {data.spaces.map(s=><details key={s.code} className="rounded-xl border border-slate-200 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">{s.name} · {s.code} · Manage access</summary>
      <p className="my-3 text-slate-500">Admins receive admin rights. CRM editors receive CRM editing access only. Revoking access ends their access to this company.</p>
      {data.people.map(p=>{
        const linked=s.grants.some(g=>g.userId===p.id);
        if(!linked&&!p.eligible)return null;
        return <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2">
          <p className="break-all">{p.name} · {!p.eligible?"Access suspended":p.roleCode==="ADMIN"?"Admin":"CRM editor"}<br/><small>{p.email}</small></p>
          <Button size="sm" variant="outline" disabled={busy} onClick={()=>{if(confirm((linked?"Revoke":"Grant")+" access for "+p.name+" in "+s.name+"?"))void submit({action:linked?"revoke":"grant",code:s.code,userId:p.id})}}>{linked?"Revoke access":"Grant access"}</Button>
        </div>
      })}
    </details>)}
  </section>
}

export function useWorkspaceGuard(current:string){
  useEffect(()=>{
    document.body.dataset.workspace=current;
    const reload=(event:StorageEvent)=>{if(event.key==="joyous-workspace")location.replace(companyDestination(location))};
    window.addEventListener("storage",reload);
    const restore=(event:PageTransitionEvent)=>{if(event.persisted)location.reload()};
    window.addEventListener("pageshow",restore);
    const edits=watchEdits(current);
    const original=window.fetch;
    const scoped:typeof fetch=(input,options)=>{
      const url=new URL(input instanceof Request?input.url:String(input),location.href);
      if(url.origin!==location.origin||!url.pathname.startsWith("/api/"))return original(input,options);
      const headers=new Headers(options?.headers??(input instanceof Request?input.headers:undefined));
      headers.set("x-workspace-source",current);
      const method=options?.method??(input instanceof Request?input.method:"GET");
      const saved=/^(POST|PUT|PATCH)$/i.test(method)?edits.onSave():undefined;
      const request=original(input,{...options,headers});
      if(saved)void request.then(res=>{if(res.ok&&!res.redirected)saved()},()=>{});
      return request;
    };
    window.fetch=scoped;
    return ()=>{edits.dispose();delete document.body.dataset.workspace;if(window.fetch===scoped)window.fetch=original;window.removeEventListener("storage",reload);window.removeEventListener("pageshow",restore)};
  },[current]);
}
