"use client";
import {useEffect,useState} from "react";
import {toast} from "sonner";
import {Plus} from "lucide-react";
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle,DialogTrigger} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {Button} from "@/components/ui/button";
import {Select} from "@/components/ui/select";
import {useHrmLiveRefresh,useHrmPolling} from "@/lib/hrm-live-sync";
import {formatINR} from "@/lib/utils";

type Directory={
 people:{id:string;employeeId:string|null;name:string;rate:string;shared:boolean}[];
 employees:{id:string;fullName:string;empCode:string}[];
 entries:{id:string;personId:string;reference:string;amount:string;basis:string;rate:string;status:string}[];
};
const panel="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 space-y-4";
const rateProps={type:"number",min:"0.01",step:"0.01",max:"100",required:true,name:"rate"};
export function Commissions(){
 const [period,setPeriod]=useState(()=>new Date(Date.now()+19800000).toISOString().slice(0,7));
 const [data,setData]=useState<Directory>();
 const [adding,setAdding]=useState(false);
 const [external,setExternal]=useState(false);
 const [selected,setSelected]=useState("");
 const [basis,setBasis]=useState("");
 const [busy,setBusy]=useState(false);
 const [code,setCode]=useState("");
 const [failed,setFailed]=useState(false);
 const [revision,refresh]=useState(0);
 useHrmPolling(true);
 useHrmLiveRefresh(()=>{if(!adding && !busy && !failed && data)refresh(n=>n+1)});
 useEffect(()=>{
   let live=true;
   setFailed(false);
   fetch("/api/commissions?period="+period,{cache:"no-store"}).then(r=>{
     if(!r.ok)throw Error();
     return r.json()
   }).then(d=>{if(live)setData(d)}).catch(()=>{if(live)setFailed(true)});
   return ()=>{live=false};
 },[period,revision]);
 const person=data?.people.find(p=>p.id===selected);
 async function save(action:string,fields:object,form?:HTMLFormElement){
   if(busy)return;
   setBusy(true);if(action!=="person")setCode("");
   try{
     const res=await fetch("/api/commissions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...fields})});
     const result=await res.json();
     if(!res.ok){toast.error(result.error||"Could not save.");return}
     refresh(n=>n+1);
     if(action==="person"){
       setAdding(false);
       toast.success("Person added. Select them from the list to record a commission.");
       return;
     }
     setCode(result.code??"");form?.reset();setBasis("");
     toast.success(action==="entry"&&person?.employeeId?"Queued for payroll. Recalculate any existing draft.":"Saved");
   }catch{toast.error("Could not confirm the change. Check the list before retrying.")}
   finally{setBusy(false)}
 }
 if(failed)return <div role="alert" className={panel}>Could not load commissions. <Button variant="outline" onClick={()=>refresh(n=>n+1)}>Retry</Button></div>;
 if(!data)return <p>Loading commissions…</p>;
 const remaining=data.employees.filter(e=>!data.people.some(p=>p.employeeId===e.id));
 const sum=(employee:boolean)=>formatINR(data.entries.reduce((n,e)=>n+(!!data.people.find(p=>p.id===e.personId)?.employeeId===employee?Number(e.amount):0),0));
 return <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
   <div className="flex flex-wrap items-center justify-between gap-3">
     <h2 className="text-lg font-semibold">Commissions</h2>
     <Input type="month" className="max-w-44" aria-label="Commission month" value={period} onChange={e=>{if(e.target.value){setPeriod(e.target.value);setData(undefined);setCode("")}}}/>
   </div>
   <div className="joy-stats"><div data-tone="mint">Employee commissions<strong>{sum(true)}</strong></div><div data-tone="sky">External commissions<strong>{sum(false)}</strong></div></div>
   <div className="grid gap-4 lg:grid-cols-2">
     <div className={panel}>
       <div className="flex flex-wrap items-center justify-between gap-3">
         <h3 className="font-semibold">Existing people</h3>
         <Dialog open={adding} onOpenChange={open=>{
           if(busy)return;
           if(open)setExternal(!remaining.length);
           setAdding(open);
         }}>
           <DialogTrigger asChild>
             <Button type="button" size="sm"><Plus size={16}/>Add new person</Button>
           </DialogTrigger>
           <DialogContent>
             <DialogHeader>
               <DialogTitle>Add commission person</DialogTitle>
               <DialogDescription>Set the starting rate for a new employee or external agent.</DialogDescription>
             </DialogHeader>
             <form onSubmit={e=>{
               e.preventDefault();
               void save("person",Object.fromEntries(new FormData(e.currentTarget)));
             }}>
               <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
                 <label className="block">Person type
                   <Select value={external?"agent":"employee"} onChange={e=>setExternal(e.target.value==="agent")}>
                     <option value="employee" disabled={!remaining.length}>Employee · through payroll</option>
                     <option value="agent">External agent · separate payment</option>
                   </Select>
                 </label>
                 {external ? <label className="block">Agent name<Input name="name" required minLength={2} maxLength={100}/></label>
                   : <label className="block">Employee
                     <Select name="employeeId" required defaultValue="">
                       <option value="">Select employee</option>
                       {remaining.map(e=><option key={e.id} value={e.id}>{e.fullName} · {e.empCode}</option>)}
                     </Select>
                   </label>}
                 <label className="block">Commission rate (%)<Input key={String(external)} {...rateProps}/></label>
                 <div className="flex flex-wrap justify-end gap-2">
                   <Button type="button" variant="outline" onClick={()=>setAdding(false)}>Cancel</Button>
                   <Button type="submit">{busy?"Adding…":"Add person"}</Button>
                 </div>
               </fieldset>
             </form>
           </DialogContent>
         </Dialog>
       </div>
       <label className="block">Commission person<Select aria-label="Commission person" value={selected} onChange={e=>{setSelected(e.target.value);setCode("");setBasis("")}}>
         <option value="">Choose a person</option>{data.people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.employeeId?"Employee":"Agent"} · {p.rate}%</option>)}
       </Select></label>
       {person&&<>
         <form className="flex flex-wrap items-end gap-2" key={person.id+person.rate} onSubmit={e=>{e.preventDefault();void save("rate",{id:person.id,rate:new FormData(e.currentTarget).get("rate")})}}>
           <label>Rate for future sales (%)<Input {...rateProps} defaultValue={person.rate}/></label><Button variant="outline">Update rate</Button>
         </form>
         <p>Recipients can view only their own statement. Share the code privately with the recipient at <a href="/statement" target="_blank" className="underline">/statement</a>.</p>
         <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>{if(!person.shared||confirm("Replace the previous code?"))void save("share",{id:person.id})}}>{person.shared?"Replace code":"Create statement code"}</Button>
         {person.shared&&<Button variant="outline" onClick={()=>void save("revoke",{id:person.id})}>Revoke code</Button>}</div>
         {code&&<label className="block">Copy now. Anyone with this code can read this statement.<Input readOnly value={code} onFocus={e=>e.target.select()}/></label>}
       </>}
     </div>
     <div className={panel}>
       <h3 className="font-semibold">Record commission · {period}</h3>
       {!person?<p>Choose a person to enter an eligible sale.</p>:<form key={person.id} className="space-y-3" onSubmit={e=>{
         e.preventDefault();
         if(confirm("Record "+formatINR(Number(basis)*Number(person.rate)/100)+" for "+person.name+"?"))void save("entry",{period,id:person.id,basis,rate:person.rate,reference:new FormData(e.currentTarget).get("reference")},e.currentTarget)
       }}>
         <label className="block">Sale reference<Input name="reference" required maxLength={100}/></label>
         <label className="block">Eligible sale amount (₹)<Input required type="number" step="0.01" min="0.01" value={basis} onChange={e=>setBasis(e.target.value)}/></label>
         <p>{person.name} · {person.rate}%</p><strong className="block text-xl">{formatINR(Number(basis)*Number(person.rate)/100)}</strong>
         <p>{person.employeeId?"Added to Incentives & Bonus. Recalculate a draft before approving. Automatic CRM incentive sync skips this employee for this month.":"Record payment here after paying the agent separately. No money is transferred."}</p>
         <Button>{person.employeeId?"Add to payroll":"Record commission"}</Button>
       </form>}
     </div>
   </div>
   <div className={panel}>
     <h3 className="font-semibold">All commissions · {period}</h3>
     {!data.entries.length&&<p>No commissions recorded.</p>}
     {data.entries.map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
       <p className="break-all">{data.people.find(p=>p.id===r.personId)?.name} · {r.reference}<br/>{formatINR(r.basis)} × {r.rate}%</p>
       <strong>{formatINR(r.amount)} · {r.status}</strong>
       {r.status==="Payment due"&&<Button variant="outline" onClick={()=>{const reference=prompt("Enter the completed payment reference");if(reference)void save("paid",{id:r.id,reference})}}>Mark paid</Button>}
     </div>)}
   </div>
 </fieldset>
}