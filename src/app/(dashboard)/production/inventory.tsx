"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Boxes, Factory, History, PackageOpen, Plus, Search, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { movementNames, type MovementKind } from "@/modules/production/permissions";
import type { StockSnapshot } from "@/modules/production/stock";

type Row = StockSnapshot["rows"][number];
const quantity = (value: string) => Number(value).toLocaleString("en-IN", { maximumFractionDigits:3 });
const date = (value: string) => new Date(value).toLocaleString("en-IN", {
  day:"numeric", month:"short", year:"numeric", hour:"numeric", minute:"2-digit", timeZone:"Asia/Kolkata",
});
function status(row: Row) {
  if (!row.updated) return "Not counted";
  return Number(row.amount) > 0 ? "In stock" : "Out of stock";
}
function available(row: Row, kinds: MovementKind[]) {
  return kinds.filter(k => {
    if (k === "RECOUNT") return row.active && !!row.updated;
    if (k === "OPENING") return row.active && !row.updated;
    if (k === "DISPATCHED" || k === "DAMAGED") return Number(row.amount) > 0;
    return row.active;
  });
}

function requestKey() {
  // randomUUID is unavailable on phones using the PC's HTTP LAN address.
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2,"0")).join("");
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}

function downloadStock(rows: Row[]) {
  const cells = [
    ["Product","SKU","Variant","Pack","Unit","Produced today (IST)","Dispatched today (IST)","On hand","Status","Last change (IST)"],
    ...rows.map(r => [r.name,r.sku,r.variant,r.pack,r.unit,r.produced,r.dispatched,r.updated ? r.amount : "",
      status(r),r.updated ? date(r.updated) : ""]),
  ];
  const csv = cells.map(row => row.map(cell =>
    '"' + cell.replace(/^\s*[=+@-]/, m => "'" + m).replaceAll('"','""') + '"'
  ).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], {type:"text/csv;charset=utf-8"}));
  link.download = "Stock-" + new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"}) + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

const hints: Record<MovementKind,string> = {
  OPENING:"Enter the starting count, including zero if the shelf is empty.",
  PRODUCED:"Add finished goods made today.",
  RECEIVED:"Add stock received from outside production.",
  DISPATCHED:"Subtract goods sent out.",
  DAMAGED:"Subtract goods lost or damaged.",
  RECOUNT:"Enter the actual count on the shelf. Only the difference will be recorded.",
};

export function Inventory({ initial, kinds }: { initial: StockSnapshot; kinds: MovementKind[] }) {
  const [data, setData] = useState(initial);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All stock");
  const [historyId, setHistoryId] = useState("");
  const [form, setForm] = useState<{variantId:string; kind:MovementKind; requestId:string; expected:string}>();
  const [amount,setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const seq = useRef(0);
  const history = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const id = ++seq.current;
    try {
      const res = await fetch("/api/production?variant=" + encodeURIComponent(historyId), { cache:"no-store" });
      if (res.status === 401 || res.status === 403) return location.reload();
      if (!res.ok) throw new Error();
      const snapshot = await res.json();
      if (snapshot.kinds.join() !== kinds.join()) return location.reload();
      if (id === seq.current) { setData(snapshot); setStale(false); }
    } catch { if (id === seq.current) setStale(true); }
  }, [historyId, kinds]);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void load(); };
    refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);

  const rows = data.rows;
  const editable = rows.filter(r => available(r, kinds).length);
  const selected = rows.find(r => r.id === form?.variantId);
  const query = search.trim().toLowerCase();
  const shown = rows.filter(r => (filter === "All stock" || status(r) === filter) &&
    [r.name,r.sku,r.variant,r.pack,r.unit].join(" ").toLowerCase().includes(query));
  const first = shown.find(row => available(row,kinds).length);
  const count = form?.kind === "RECOUNT" || form?.kind === "OPENING";
  const removing = form?.kind === "DISPATCHED" || form?.kind === "DAMAGED";
  const result = count ? Number(amount) : (Math.round(Number(selected?.amount) * 1000) +
    (removing ? -1 : 1) * Math.round(Number(amount) * 1000)) / 1000;
  const changed = form && (!selected || selected.amount !== form.expected || !available(selected,kinds).includes(form.kind));
  const totals = new Map<string,number>();
  for (const row of shown) {
    if (row.updated) totals.set(row.unit, (totals.get(row.unit) ?? 0) + Number(row.amount));
  }
  const cards = [
    { name:"All stock", value:rows.length, icon:Boxes, color:"bg-blue-50 text-blue-700" },
    { name:"In stock", value:rows.filter(r => status(r) === "In stock").length, icon:Factory, color:"bg-emerald-50 text-emerald-700" },
    { name:"Out of stock", value:rows.filter(r => status(r) === "Out of stock").length, icon:PackageOpen, color:"bg-rose-50 text-rose-700" },
    { name:"Not counted", value:rows.filter(r => !r.updated).length, icon:History, color:"bg-amber-50 text-amber-700" },
  ];
  function open(row: Row) {
    setError("");
    const options = available(row, kinds);
    setAmount("");
    setForm({ variantId:row.id, kind:options.includes("OPENING") ? "OPENING" : options[0],
      expected:row.amount, requestId:requestKey() });
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || busy || changed) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/production", { method:"POST", headers:{ "Content-Type":"application/json" },
        body:JSON.stringify({ ...form, quantity:values.get("quantity"), note:values.get("note") }) });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.saved) {
        setError(result?.error || "Could not save the stock movement. Check your permissions.");
        return;
      }
      toast.success("Stock updated · " + selected?.sku, {id:"stock-saved",duration:2300});
      setForm(undefined);
    } catch { setError("Save not confirmed. Retry this entry to check it without recording it twice."); }
    finally { setBusy(false); await load(); }
  }

  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold tracking-tight">Production</h1>
        <p className="mt-1 text-sm text-slate-500">Finished goods by pack size · IST</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!shown.length || stale} onClick={()=>downloadStock(shown)}><Download className="size-4"/>Download CSV</Button>
        {first && <Button onClick={() => open(first)}><Plus className="size-4"/>Record stock</Button>}
      </div>
    </header>
    {stale && <button role="alert" className="text-sm text-red-700" onClick={load}>Stock may be out of date. Retry</button>}
    <div className="joy-metrics joy-stock grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map(({ name, value, icon:Icon, color }, index) =>
        <button data-tone={["sky","mint","honey","lilac"][index]} key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}
          className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-xs aria-pressed:border-amber-500 sm:p-4">
          <span className={"rounded-lg p-2 " + color}><Icon className="size-5"/></span>
          <span className="text-xs text-slate-500">{name}<strong className="mt-1 block text-2xl text-slate-950">{value}</strong></span>
        </button>)}
    </div>
    <section className="rounded-xl border bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div><h2 className="font-semibold">Stock on hand <span className="text-xs font-normal text-slate-500">· {shown.length} of {rows.length} items</span></h2>
          <p className="mt-1 text-sm text-slate-500">{totals.size ? [...totals].map(([unit,n]) => quantity(String(n)) + " " + unit).join(" · ")
            : shown.length ? "No counts recorded for these packs." : "No products selected."}</p></div>
        {(query || filter !== "All stock") && <Button size="sm" variant="ghost" onClick={()=>{setSearch("");setFilter("All stock")}}>Clear filters</Button>}
        <label className="relative w-full sm:w-80"><Search className="absolute left-3 top-2.5 size-4 text-slate-400"/>
          <Input aria-label="Search inventory" placeholder="Search product, SKU or pack size" className="pl-9" value={search} onChange={e => setSearch(e.target.value)}/></label>
      </div>
      <div className="overflow-x-auto"><table className="joy-list w-full text-left text-sm">
        <thead className="whitespace-nowrap border-y border-slate-200 bg-slate-50 text-xs text-slate-600"><tr>
          <th className="px-4 py-3">Product / SKU</th><th className="px-4">Pack</th>
          <th className="px-4 text-right">Made today</th><th className="px-4 text-right">Sent today</th><th className="px-4 text-right">On hand</th>
          <th className="px-4">Status</th>{!!kinds.length && <th className="px-4 text-right">Actions</th>}
        </tr></thead>
        <tbody className="divide-y divide-slate-200">{shown.map(row => <tr key={row.id} className="hover:bg-slate-50">
          <td className="min-w-56 px-4 py-3"><strong className="font-medium">{row.name}</strong>
            <p className="text-xs text-slate-500">{row.sku} · {row.variant}{!row.active && " · Archived"}</p></td>
          <td data-label="Pack" className="whitespace-nowrap px-4">{row.pack}</td>
          <td data-label="Made today" className="whitespace-nowrap px-4 text-right tabular-nums">{quantity(row.produced)} {row.unit}</td>
          <td data-label="Sent today" className="whitespace-nowrap px-4 text-right tabular-nums">{quantity(row.dispatched)} {row.unit}</td>
          <td data-label="On hand" className="whitespace-nowrap px-4 text-right font-semibold tabular-nums">{row.updated ? quantity(row.amount) + " " + row.unit : "—"}</td>
          <td className={"whitespace-nowrap px-4 text-xs font-medium " + (!row.updated ? "text-slate-500" : Number(row.amount) ? "text-emerald-700" : "text-rose-700")}>{status(row)}</td>
          {!!kinds.length && <td className="whitespace-nowrap px-4 text-right">
            {row.updated && <Button variant="ghost" size="icon" aria-label={"History for " + row.sku} onClick={() => {
              setHistoryId(row.id); history.current?.scrollIntoView({ behavior:"smooth" });
            }}><History className="size-4"/></Button>}
            {!!available(row,kinds).length && <Button size="sm" variant="outline" onClick={() => open(row)}>Record</Button>}
          </td>}
        </tr>)}</tbody>
      </table></div>
      {!shown.length && <p className="p-6 text-center text-sm text-slate-500">{rows.length ? "No matching products. Try another search or clear the filters." : "No products available. Add a product and pack to the catalogue first."}</p>}
    </section>
    {!!kinds.length && <section ref={history} className="scroll-mt-20 rounded-xl border bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">Recent movements <span className="text-xs font-normal text-slate-500">Latest 50 · IST</span></h2>
        <Select aria-label="Movement history" className="sm:w-80" value={historyId} onChange={e => setHistoryId(e.target.value)}>
          <option value="">All products</option>{rows.map(r => <option key={r.id} value={r.id}>{r.sku} · {r.name}</option>)}
        </Select>
      </div>
      {!data.movements.some(m => !historyId || m.variantId === historyId) && <p className="text-sm text-slate-500">No movements recorded.</p>}
      <div className="divide-y divide-slate-200">{data.movements.filter(m => !historyId || m.variantId === historyId).map(m => {
        const r = rows.find(v => v.id === m.variantId);
        return <div key={m.id} className="flex items-center justify-between gap-3 py-3 text-sm">
          <div className="min-w-0"><p className="font-medium">{r?.name} · {r?.pack} · {movementNames[m.kind]}</p>
            <p className="text-xs text-slate-500">{r?.sku} · {date(m.date)} · {m.actor}</p><p className="break-words">{m.note}</p></div>
          <strong className={"whitespace-nowrap " + (Number(m.delta)===0 ? "text-slate-500" : Number(m.delta)>0 ? "text-emerald-700" : "text-rose-700")}>
            {Number(m.delta)>0 ? "+" : ""}{quantity(m.delta)} {r?.unit}</strong></div>;
      })}</div>
    </section>}
    <Dialog open={!!form} onOpenChange={value => { if (!value && !busy) setForm(undefined); }}>
      <DialogContent>
        <DialogTitle>Record stock</DialogTitle>
        <DialogDescription>Choose the pack and what happened. The stock balance updates when you save.</DialogDescription>
        {changed && <div role="alert" className="space-y-3 text-sm">
          <p>Stock changed while the form was open. Review the latest balance before entering a quantity.</p>
          <Button onClick={()=>selected && available(selected,kinds).length ? open(selected) : setForm(undefined)}>Review stock</Button>
        </div>}
        {!changed && selected && form && <form key={form.variantId} className="space-y-4 text-sm" onSubmit={submit}>
          <label className="block">Product and pack
            <Select value={form.variantId} disabled={busy} onChange={e => open(rows.find(r => r.id === e.target.value)!)}>
              {editable.map(r => <option key={r.id} value={r.id}>{r.name} · {r.pack} · {r.sku}</option>)}
            </Select></label>
          <label className="block">What happened?
            <Select value={form.kind} disabled={busy} onChange={e => {
              setAmount(""); setError(""); setForm({...form, kind:e.target.value as MovementKind,requestId:requestKey()});
            }}>
              {available(selected,kinds).map(k => <option key={k} value={k}>{movementNames[k]}</option>)}
            </Select></label>
          <label className="block">{count ? "Counted quantity" : "Quantity"} ({selected.unit})
            <Input name="quantity" type="number" inputMode="decimal" min={count ? "0" : "0.001"} step="0.001"
              value={amount} onChange={e=>{setAmount(e.target.value);setError("")}}
              max={removing ? selected.amount : "99999999999.999"} required disabled={busy}/></label>
          <p className="text-xs text-slate-500">{hints[form.kind]}</p>
          <div className="joy-stats" aria-live="polite">
            <div data-tone="sky">On hand<strong>{selected.updated ? quantity(selected.amount) + " " + selected.unit : "Not counted"}</strong></div>
            <div data-tone={result<0 ? "honey" : "mint"}>After saving<strong>{!amount ? "—" : result<0 ? "Not enough stock" : quantity(String(result))+" "+selected.unit}</strong></div>
          </div>
          <label className="block">{form.kind === "RECOUNT" ? "Reason for correction" : "Note (optional)"}
            <Input key={form.kind} required={form.kind === "RECOUNT"} name="note" maxLength={240} placeholder="Batch, dispatch reference or reason" disabled={busy}/></label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <Button className="w-full" disabled={busy || result < 0 || !amount}>{busy ? "Saving…" : "Save stock"}</Button>
        </form>}
      </DialogContent>
    </Dialog>
  </div>;
}
