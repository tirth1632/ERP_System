"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, Landmark, Plus, Receipt, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatINR } from "@/lib/utils";
import type { accountAccess } from "@/modules/account/access";
import type { ledgerData } from "@/modules/account/ledger";

type Data = Awaited<ReturnType<typeof ledgerData>>;
type Row = Data["rows"][number];
type Kind = "SALE" | "PURCHASE" | "IN" | "OUT";
const names = { SALE:"sale", PURCHASE:"purchase", IN:"money in", OUT:"money out" };
const date = (s:string) => s.split("-").reverse().join("/");
const input = "mt-1.5 h-11";
const label = "block min-w-0 text-sm font-medium";
const action = "bg-indigo-600 text-white hover:bg-indigo-700";

// Local Wi-Fi WebViews may only expose getRandomValues over HTTP.
function newEntryId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b,i) =>
    ([4,6,8,10].includes(i) ? "-" : "") + b.toString(16).padStart(2,"0")
  ).join("");
}

export function BusinessAccount({initial,access}:{initial:Data;access:ReturnType<typeof accountAccess>}) {
  const params=useSearchParams();
  const router=useRouter();
  const tab=params.get("tab") || "sale";
  const purchase=tab==="purchase", banking=tab==="banking";
  const kind = purchase ? "PURCHASE" : "SALE";
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState("active");
  const [limit,setLimit]=useState(20);
  const [draft,setDraft]=useState<{id:string;kind:Kind;invoice?:Row}>();
  const [voiding,setVoiding]=useState<Row>();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const {summary:s,rows,today}=initial;
  const open=!!(draft||voiding);
  const payment=draft?.kind==="IN"||draft?.kind==="OUT";

  useEffect(()=>{setFilter("active");setSearch("");setLimit(20)},[tab]);
  useEffect(()=>{
    if(open) return;
    const refresh=()=>{if(!document.hidden) router.refresh()};
    window.addEventListener("focus",refresh);
    return ()=>window.removeEventListener("focus",refresh);
  },[router,open]);

  function start(kind:Kind,invoice?:Row){
    setError("");
    setDraft({kind,id:newEntryId(),invoice});
  }
  function close(){setDraft(undefined);setVoiding(undefined);setError("")}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(saving) return;
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    const data=voiding ? {id:voiding.id,voidReason:fields.voidReason} : {
      ...fields,id:draft?.id,kind:draft?.kind,invoiceId:draft?.invoice?.id,
      party:draft?.invoice?.party ?? fields.party,dueDate:fields.dueDate||undefined
    };
    setSaving(true);setError("");
    try{
      const res=await fetch("/api/account",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
      if(!res.ok){
        const body=await res.json().catch(()=>null);
        setError(body?.error ?? (res.status===403?"You cannot change these entries.":"Could not save the entry."));
        return;
      }
      toast.success(voiding?"Entry voided":"Entry recorded");
      close();setFilter("active");setSearch("");setLimit(20);
      router.refresh();
    }catch{setError("Connection interrupted. Check the ledger before trying again.")}
    finally{setSaving(false)}
  }

  const stats = banking ? [
    ["Money in",s.incoming,"mint"],["Money out",s.outgoing,"honey"],["Net movement",s.incoming-s.outgoing,"sky"]
  ] as const : [
    [purchase?"Purchases":"Sales",purchase?s.purchases:s.sales,"sky"],
    [purchase?"To pay · all bills":"To collect · all bills",purchase?s.payable:s.receivable,"honey"],
    [purchase?"Paid out":"Money received",purchase?s.paid:s.received,"mint"]
  ] as const;
  const visible=rows.filter(row=>{
    if(banking ? !row.bank : row.kind!==kind) return false;
    if(Boolean(row.voidReason)!==(filter==="void")) return false;
    if(filter==="open" && Number(row.due)===0) return false;
    if(filter==="paid" && Number(row.due)!==0) return false;
    if(filter==="month" && !row.entryDate.startsWith(s.month)) return false;
    if((filter==="IN"||filter==="OUT")&&row.kind!==filter) return false;
    return [row.party,row.reference,row.bank,row.bill,row.notes].join(" ").toLowerCase().includes(search.trim().toLowerCase());
  });
  const month = new Date(today).toLocaleDateString("en-IN",{month:"long",year:"numeric",timeZone:"UTC"});

  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="font-bold">Account</h1>
        <p className="mt-1 text-sm text-slate-500">{banking?"Record bank transactions manually. No money is transferred.":purchase?"Track supplier bills and payments.":"Track customer invoices and receipts."}</p>
      </div>
      {access.write && <div className="flex flex-wrap gap-2">
        {banking ? <>
          <Button className={action} onClick={()=>start("IN")}><ArrowDownLeft size={16}/>Money in</Button>
          <Button variant="outline" onClick={()=>start("OUT")}><ArrowUpRight size={16}/>Money out</Button>
        </> : <Button className={action} onClick={()=>start(kind)}><Plus size={16}/>Add {names[kind]}</Button>}
      </div>}
    </header>
    <Tabs value={banking?"banking":purchase?"purchase":"sale"} onValueChange={value=>{
      const url="/account?tab="+value;
      if(location.pathname+location.search!==url) history.pushState(null,"",url);
    }}>
      <TabsList aria-label="Account sections" className="flex h-auto w-full sm:w-fit">
        <TabsTrigger value="sale" className="gap-2"><Receipt className="hidden size-4 sm:block"/>Sale</TabsTrigger>
        <TabsTrigger value="purchase" className="gap-2"><ShoppingBag className="hidden size-4 sm:block"/>Purchase</TabsTrigger>
        <TabsTrigger value="banking" className="gap-2"><Landmark className="hidden size-4 sm:block"/>Banking</TabsTrigger>
      </TabsList>
    </Tabs>
    <div>
      <h2 className="mb-2 text-sm font-semibold">{month}</h2>
      <div className="joy-stats">{stats.map(([title,value,tone])=><div key={title} data-tone={tone}>{title}<strong>{formatINR(value)}</strong></div>)}</div>
    </div>
    <section className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <h2 className="font-semibold">{banking?"Transactions":purchase?"Supplier bills":"Customer invoices"} · {visible.length}</h2>
        <div className="flex flex-1 flex-wrap gap-2 sm:max-w-lg">
          <Input aria-label="Search entries" className="min-w-36 flex-1" placeholder="Search name or reference" value={search} onChange={e=>{setSearch(e.target.value);setLimit(20)}}/>
          <Select aria-label="Filter entries" className="sm:w-40" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(20)}}>
            <option value="active">All dates</option><option value="month">This month</option>
            {banking?<><option value="IN">Money in</option><option value="OUT">Money out</option></>:<><option value="open">Outstanding</option><option value="paid">Paid</option></>}
            <option value="void">Voided</option>
          </Select>
        </div>
      </div>
      {!visible.length && <div className="border-t border-slate-200 px-5 py-10 text-center text-sm text-slate-500">
        {filter!=="active"||search?"No matching records.":banking?"No bank entries yet. Record a payment from a bill or enter money in or out here.":purchase?"No supplier bills recorded yet.":"No sales recorded yet. Add a sale when you issue an invoice."}
      </div>}
      {visible.slice(0,limit).map(row=>{
        const due=Number(row.due);
        const late=!!row.dueDate && row.dueDate<today && due>0;
        const unpaid=due>0 && !banking && !row.voidReason;
        return <article key={row.id} className="grid items-center gap-3 border-t border-slate-200 p-4 text-sm [overflow-wrap:anywhere] md:grid-cols-[1fr_1fr_auto]">
          <div className="min-w-0">
            <h3 className="font-semibold">{row.party}</h3>
            <p className="text-xs text-slate-500">{row.reference} · {date(row.entryDate)} {row.bank && " · "+row.bank}</p>
            {row.bill && <p className="mt-1 text-xs">Against {row.bill}</p>}
            {row.notes && <p className="mt-1 text-xs text-slate-500">{row.notes}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <strong className="tabular-nums">{formatINR(row.amount)}</strong>
            {row.voidReason ? <span className="text-red-600">Voided · {row.voidReason}</span> :
              banking ? <span className={row.kind==="IN"?"text-emerald-700":"text-amber-700"}>{row.kind==="IN"?"Money in":"Money out"}</span> :
                !due?<span className="text-emerald-700">Paid</span>:
                <span className={late?"text-red-600":"text-amber-700"}>{formatINR(due)} {late?"overdue":"due"} {row.dueDate && " · "+date(row.dueDate)}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {access.write && unpaid && <Button variant="outline" onClick={()=>start(purchase?"OUT":"IN",row)}>{purchase?"Record payment":"Record receipt"}</Button>}
            {access.voidEntry && !row.voidReason && (banking||row.due===row.amount) &&
              <Button variant="ghost" className="text-red-600" onClick={()=>setVoiding(row)}>Void</Button>}
          </div>
        </article>
      })}
      {visible.length>limit && <Button variant="outline" className="m-4" onClick={()=>setLimit(limit+20)}>Show more</Button>}
    </section>
    <Dialog open={open} onOpenChange={v=>{if(!v&&!saving)close()}}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{voiding?"Void entry":draft?"Record "+names[draft.kind]:""}</DialogTitle>
          <DialogDescription>{voiding?voiding.reference+" · "+formatINR(voiding.amount)+". This removes the amount from totals and keeps the audit record.":
            payment?"Record a completed bank transaction. No funds are transferred.":"Enter the full bill amount including tax. Record payments separately."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          {voiding?<label className={label}>Reason<Input className={input} name="voidReason" minLength={3} maxLength={240} required/></label>:
            draft && <>
              {payment && <label className={label}>Apply to bill
                <Select className={input} value={draft.invoice?.id??""} onChange={e=>setDraft({...draft,invoice:rows.find(r=>r.id===e.target.value)})}>
                  <option value="">No linked bill</option>
                  {rows.filter(r=>r.kind===(draft.kind==="IN"?"SALE":"PURCHASE")&&!r.voidReason&&Number(r.due)>0).map(r=>
                    <option key={r.id} value={r.id}>{r.party} · {r.reference} · {formatINR(r.due)}</option>)}
                </Select>
              </label>}
              {draft.invoice?<p className="text-sm font-medium">{draft.invoice.party} · {formatINR(draft.invoice.due)} outstanding</p>:
                <label className={label}>{payment?"Paid by / to":draft.kind==="SALE"?"Customer":"Supplier"}<Input className={input} name="party" maxLength={120} required list="parties"/></label>}
              <datalist id="parties">{[...new Set(rows.map(r=>r.party))].map(p=><option key={p} value={p}/>)}</datalist>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={label}>{payment?"Transaction reference":draft.kind==="SALE"?"Invoice number":"Bill number"}<Input className={input} name="reference" required maxLength={120}/></label>
                <label className={label}>Amount (₹)<Input className={input} name="amount" key={draft.invoice?.id} defaultValue={draft.invoice?.due} type="number" min="0.01" step="0.01" inputMode="decimal" max={draft.invoice?.due??"999999999999.99"} required/></label>
                <label className={label}>Date<Input className={input} name="entryDate" type="date" defaultValue={today} min={draft.invoice?.entryDate} max={today} required/></label>
                {payment?<label className={label}>Bank account name<Input className={input} name="bank" maxLength={120} required list="banks" placeholder="e.g. HDFC Current"/></label>:
                  <label className={label}>Due date (optional)<Input className={input} name="dueDate" type="date"/></label>}
                <datalist id="banks">{[...new Set(rows.map(r=>r.bank))].map(b=>b&&<option key={b} value={b}/>)}</datalist>
              </div>
              <label className={label}>Notes (optional)<Input className={input} name="notes" maxLength={350}/></label>
            </>}
          {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={close}>Cancel</Button>
            <Button type="submit" disabled={saving} variant={voiding?"destructive":"default"} className={voiding?"":action}>{saving?"Saving…":voiding?"Confirm void":"Save entry"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
