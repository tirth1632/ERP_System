"use client";
import {useEffect,useState} from "react";
import {Input} from "@/components/ui/input";
import {Button} from "@/components/ui/button";
import {formatINR} from "@/lib/utils";
type Statement={company:string;name:string;entries:{period:string;reference:string;basis:string;rate:string;amount:string;status:string}[]};
export default function StatementPage(){
 useEffect(()=>{
   const reset=(event:StorageEvent)=>{if(event.key==="joyous-workspace")location.reload()};
   const restore=(event:PageTransitionEvent)=>{if(event.persisted)location.reload()};
   window.addEventListener("storage",reset);
   window.addEventListener("pageshow",restore);
   return ()=>{window.removeEventListener("storage",reset);window.removeEventListener("pageshow",restore)};
 },[]);
 const [data,setData]=useState<Statement>();
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 return <main className="mx-auto max-w-xl space-y-4 px-4 py-12">
   <h1 className="text-xl font-bold">Commission statement</h1>
   {!data?<form className="space-y-4" onSubmit={async e=>{
     e.preventDefault();setBusy(true);setError("");
     try{
       const code=new FormData(e.currentTarget).get("code");
       const res=await fetch("/api/statement",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code})});
       const json=await res.json();
       if(res.ok)setData(json);else setError(json.error);
     }catch{setError("Could not load your statement.")}
     finally{setBusy(false)}
   }}>
     <label className="block">Private statement code<Input type="password" name="code" required autoComplete="off"/></label>
     {error&&<p role="alert">{error}</p>}<Button disabled={busy}>View statement</Button>
   </form>:<>
     <p>{data.company} · {data.name}</p>
     {!data.entries.length&&<p>No commissions recorded yet.</p>}
     {data.entries.map(r=><article className="rounded-xl border bg-white p-4" key={r.reference}>
       <p className="break-all">{r.period} · {r.reference}</p>
       <p>{formatINR(r.basis)} × {r.rate}%</p><strong>{formatINR(r.amount)} · {r.status}</strong>
     </article>)}
     <Button onClick={()=>setData(undefined)}>Close statement</Button>
   </>}
 </main>
}