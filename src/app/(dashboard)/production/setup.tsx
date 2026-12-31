"use client";
import {useState} from "react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "@/components/ui/dialog";
import {Select} from "@/components/ui/select";
import {Input} from "@/components/ui/input";
import {stages,canUse,type Stage} from "@/modules/production/formula";
import type {StockSnapshot} from "@/modules/production/stock";

type Row=StockSnapshot["rows"][number];
export function Setup({stage,rows,output,close,reload}:{stage:Stage;rows:Row[];output?:Row;close:()=>void;reload:()=>Promise<void>}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [lines,setLines]=useState(output?.formula?.inputs??[{id:"",qty:""}]);
  const choices=rows.filter(r=>r.active&&canUse(stage,r.stage));
  async function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    const body=output?{action:"formula",variantId:output.id,previous:output.formula?.version??null,inputs:lines,...fields}:{action:"item",stage,...fields};
    setBusy(true);setError("");
    try{
      const res=await fetch("/api/production",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const result=await res.json();
      if(!res.ok||!result.saved){setError(result.error||"Could not save.");return}
      toast.success(output?"Formula saved":"Item added. Record the opening stock when ready.");
      close();
    }catch{setError("Could not confirm the save. Check your connection.")}
    finally{setBusy(false);await reload()}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)close()}}><DialogContent>
    <DialogTitle>{output?"Production formula":"Add stock item"}</DialogTitle>
    <DialogDescription className="min-w-0 [overflow-wrap:anywhere]">{output?output.name+" · "+output.sku:stages[stage]+" · Manufacturing inventory only"}</DialogDescription>
    <form onSubmit={save} className="min-w-0 space-y-4 text-sm">
      {!output?<><label className="block">Name<Input name="name" required maxLength={100}/></label>
        <label className="block">SKU / item code<Input name="sku" required maxLength={60}/></label>
        <label className="block">Stock unit<Input name="unit" placeholder="e.g. kg, litre, bag" required maxLength={20}/></label></>:
        <><label className="block">Batch output ({output.unit})<Input type="number" name="yieldQty" min="0.001" step="0.001" required defaultValue={output.formula?.yieldQty??"1"}/></label>
        <p>Materials used per batch</p>
        {!choices.length&&<p role="alert">Add raw materials first.</p>}
        {lines.map((line,i)=>{
          const item=choices.find(c=>c.id===line.id);
          return <div className="space-y-2 rounded-xl bg-slate-50 p-3" key={i}>
            <Select aria-label={"Material "+(i+1)} required value={line.id} onChange={e=>setLines(lines.map((l,j)=>i===j?{id:e.target.value,qty:""}:l))}>
              <option value="">Select material</option>
              {choices.map(c=><option key={c.id} disabled={lines.some((l,j)=>j!==i&&l.id===c.id)} value={c.id}>{c.name} · {c.sku} ({c.unit})</option>)}
            </Select>
            <div className="flex items-center gap-2"><Input className="min-w-0" aria-label={"Quantity "+(i+1)} placeholder="Quantity" required type="number" min="0.001" step="0.001" value={line.qty}
              onChange={e=>setLines(lines.map((l,j)=>i===j?{...l,qty:e.target.value}:l))}/>{item?.unit}
              {lines.length>1&&<Button type="button" variant="ghost" onClick={()=>setLines(lines.filter((_,j)=>i!==j))}>Remove</Button>}</div>
          </div>
        })}
        {lines.length<Math.min(50,choices.length)&&<Button type="button" variant="outline" onClick={()=>setLines([...lines,{id:"",qty:""}])}>+ Add material</Button>}
        <p className="text-xs text-slate-500">Production scales these amounts to the quantity made. Deductions round up to 0.001 unit. Saving the formula leaves stock unchanged.</p></>}
      {error&&<p role="alert" className="text-red-600">{error}</p>}
      <Button className="w-full" disabled={busy||!!output&&!choices.length}>{busy?"Saving…":output?"Save formula":"Add item"}</Button>
    </form>
  </DialogContent></Dialog>
}
