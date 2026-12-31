import type { ManufacturingSnapshot, StockLine } from "@/modules/production/dashboard";
import { stages, type Stage } from "@/modules/production/formula";
import { card, Heading } from "./dashboard-charts";

const colors={RAW:"#df922b",SEMI:"#8674e1",FINISHED:"#0eab91"};
const qty=(n:number)=>n.toLocaleString("en-IN",{maximumFractionDigits:3});
const total=(items:StockLine[],read:(r:StockLine)=>string|null)=>
  items.reduce((n,r)=>n+Math.round(Number(read(r))*1000),0)/1000;

export function ManufacturingCards({data:{rows,days}}:{data:ManufacturingSnapshot}){
  const groups=(Object.keys(stages) as Stage[]).map(stage=>{
    const items=rows.filter(r=>r.stage===stage);
    const units=Array.from(new Set(items.map(r=>r.unit))).map(unit=>{
      const lines=items.filter(r=>r.unit===unit);
      return {unit,balance:lines.some(r=>r.balance!==null)?total(lines,r=>r.balance):null,
        daily:days.map((_,i)=>total(lines,r=>r.daily[i]))};
    });
    return {stage,items,units};
  });
  const charts=groups.flatMap(({stage,units})=>stage==="RAW"?[]:units.filter(u=>u.daily.some(n=>n>0)).map(u=>({...u,stage})));
  return <>
    <div className="grid min-w-0 gap-4 xl:grid-cols-3">
      {groups.map(({stage,items,units})=>{
        const uncounted=items.filter(r=>r.balance===null).length;
        const empty=items.filter(r=>r.balance!==null&&Number(r.balance)===0).length;
        const made=units.filter(u=>u.daily[6]>0).map(u=>qty(u.daily[6])+" "+u.unit);
        return <div className={card} key={stage}>
          <Heading href={"/production?stage="+stage} name={stages[stage]}
            note={items.length+" items · "+empty+" out of stock · "+uncounted+" not counted"}/>
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">On hand</p>
            <p className="mt-1 text-xl font-bold tabular-nums [overflow-wrap:anywhere]">
              {units.filter(u=>u.balance!==null).map(u=>qty(u.balance!)+" "+u.unit).join(" · ") || (items.length?"Not counted":"No items yet")}
            </p>
            {stage!=="RAW"&&<p className="mt-1 text-sm font-medium text-emerald-700">Made today · {made.join(" · ")||"None"}</p>}
          </div>
          {items.length>0&&<div className="mt-2 max-h-56 divide-y divide-slate-200 overflow-y-auto" tabIndex={0} aria-label={stages[stage]+" stock"}>
            {items.map(r=><div key={r.sku} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm [overflow-wrap:anywhere]">
              <div className="min-w-0 flex-1 basis-32"><p className="font-medium">{r.name}</p>
                <p className="text-xs text-slate-500">{r.sku} · {r.pack}</p>
              </div>
              <div className="text-right tabular-nums">
                {r.balance===null?<span className="text-xs text-slate-500">Not counted</span>:
                  <strong className={Number(r.balance)===0?"text-rose-600":""}>{qty(Number(r.balance))} {r.unit}</strong>}
                {Number(r.daily[6])>0&&<p className="text-xs text-emerald-700">Made {qty(Number(r.daily[6]))} today</p>}
              </div>
            </div>)}
          </div>}
        </div>
      })}
    </div>
    <div className={card}>
      <h3 className="font-semibold">Daily production</h3>
      <p className="mt-1 text-xs text-slate-500">{days[0]} – {days[6]} · Last 7 days, IST</p>
      {!charts.length?<p className="mt-4 text-sm text-slate-500">No production recorded in the last 7 days.</p>:
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          {charts.map(({stage,unit,daily})=><div key={stage+unit} className="min-w-0">
            <h4 className="text-sm font-semibold">{stages[stage]} · {unit}</h4>
            <div className="mt-3 grid grid-cols-7 gap-1 overflow-x-auto text-center text-xs tabular-nums" style={{gridTemplateColumns:"repeat(7,minmax(max-content,1fr))"}}>
              {daily.map((n,i)=><div key={i} className="flex flex-col items-center justify-end gap-1 px-0.5">
                <strong>{qty(n)}</strong>
                <div className="w-full max-w-14 rounded-t-md" style={{backgroundColor:colors[stage],height:n?Math.max(2,n/Math.max(...daily)*76):0,opacity:i===6?1:0.72}}/>
                <span className="text-slate-500">{i===6?"Today":days[i]}</span>
              </div>)}
            </div>
          </div>)}
        </div>}
    </div>
  </>;
}
