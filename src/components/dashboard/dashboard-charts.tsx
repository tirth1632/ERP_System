import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ChartTab, Point } from "@/lib/dashboard-charts";

const palette = ["#5368dc","#0d9b8c","#e7a12a","#9171da","#e76772","#329dcc","#7a8da9","#c358a2"];
const shades: Record<string,string> = {
  "Sent back": "#d87827", Withdrawn: "#ab76cc",
  Active: "#5368dc", Won: "#0d9b8c", Lost: "#e76772", Pending: "#e7a12a", Present: "#0d9b8c",
  Approved: "#5368dc", Paid: "#0d9b8c", Late: "#e7a12a", Absent: "#e76772", "On leave": "#5368dc",
  Completed: "#0d9b8c", Accepted: "#0d9b8c", Rejected: "#e76772", Expired: "#8998ad",
  Unmarked: "#a5b2c6", Cancelled: "#8998ad", "Field visit": "#329dcc", "Half day": "#9171da",
  Draft: "#8998ad", Sent: "#5368dc", Live: "#0d9b8c", Recent: "#e7a12a", Offline: "#a5b2c6",
};
const color = (p:Point,i:number) => shades[p.name] ?? palette[i % palette.length];
export const card = "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-[0_2px_4px_rgba(15,23,42,0.025)]";
export const grid = "grid min-w-0 gap-4 xl:grid-cols-2";
export const number = (n:number) => n.toLocaleString("en-IN",{maximumFractionDigits:2});
export const money = (n:number) => "₹" + number(n);

export function Heading({ name, href, note }: {name:string; href:string; note?:string}) {
  return <Link href={href} prefetch={false} className="group mb-4 flex items-center justify-between gap-2">
    <div><h3 className="font-semibold tracking-tight text-slate-900 group-hover:text-indigo-700">{name}</h3>
    {note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}</div>
    <ArrowUpRight className="size-4 shrink-0 text-slate-400 group-hover:text-indigo-600" />
  </Link>;
}

export function Ring({ points, label }: {points:Point[]; label:string}) {
  const sum = points.reduce((a,p)=>a+p.value,0);
  let end = 0;
  const stops = points.map((p,i) => {
    const start = end;
    end += sum ? p.value * 100 / sum : 0;
    return color(p,i)+" "+start+"% "+end+"%";
  });
  return <div className="flex min-w-0 items-center gap-3">
    <div className="grid size-[94px] @min-[520px]:size-28 shrink-0 place-items-center rounded-full" style={{background:sum?"conic-gradient("+stops.join(",")+")":"#edf1f7"}}>
      <div className="grid size-[72px] @min-[520px]:size-[84px] content-center rounded-full bg-white text-center">
        <strong className="text-lg tracking-tight">{number(sum)}</strong>
        <span className="text-[11px] text-slate-500">{label}</span>
      </div>
    </div>
    <ul className="min-w-0 flex-1 space-y-2 text-xs">
      {points.map((p,i)=><li key={p.name+i} className="flex items-center gap-2">
        <span className="size-2 shrink-0 rounded-full" style={{background:color(p,i)}} />
        <span className="flex-1 break-words text-slate-600">{p.name}</span><b>{number(p.value)}</b>
      </li>)}
      {!points.length && <li className="text-slate-500">No records</li>}
    </ul>
  </div>;
}

export function Bars({ points, currency, tone="#6578e5" }: {points:Point[]; currency?:boolean; tone?:string}) {
  const max = Math.max(1,...points.map(p=>p.value));
  return <div className="min-w-0 space-y-2.5 text-xs">
    {points.map((p,i)=><div key={p.name+i}>
      <div className="mb-1 flex items-center justify-between gap-2"><span className="break-words text-slate-600">{p.name}</span>
        <b className="shrink-0 font-semibold">{p.missing?"—":currency?money(p.value):number(p.value)}</b></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full" style={{width:Math.max(0,p.value/max*100)+"%",background:shades[p.name]??tone}}/>
      </div>
    </div>)}
    {!points.length && <p className="text-slate-500">No records</p>}
  </div>;
}

export function Columns({points, tone="#0d9b8c", currency=false}: {points:Point[];tone?:string;currency?:boolean}) {
  const max = Math.max(1,...points.map(p=>p.value));
  return <div className="flex items-end gap-1.5">
    {points.map((p,i)=><div key={p.name+i} className="min-w-0 flex-1 text-center text-[11px]">
      <div className="flex h-32 flex-col items-center justify-end gap-1 border-b border-slate-200">
        <strong className="font-semibold" title={currency?money(p.value):undefined}>
          {p.missing?"—":currency?"₹"+p.value.toLocaleString("en-IN",{notation:"compact",maximumFractionDigits:1}):number(p.value)}
        </strong>
        <div className="w-3/5 max-w-10 rounded-t-md" style={{height:Math.max(0,100*p.value/max),background:tone,opacity:i===points.length-1?1:0.55}}/>
      </div>
      <div className="mt-2 text-slate-500">{p.name}</div>
    </div>)}
  </div>;
}

export function ChartCard({ tab, href }: {tab:ChartTab;href:string}) {
  const columns = tab.name === "Overtime";
  return <article className={card+" @container"}>
    <Heading name={tab.name} note={tab.distribution} href={href}/>
    <div className="grid items-center gap-5 @min-[415px]:grid-cols-2 @min-[415px]:divide-x @min-[415px]:divide-slate-100">
      <div className="@min-[415px]:pr-3"><Ring points={tab.slices} label={tab.totalLabel}/></div>
      <div className="min-w-0">
        <p className="mb-3 text-xs font-semibold text-slate-700">{tab.comparison}</p>
        {columns ? <Columns points={tab.bars} tone="#9171da"/> : <Bars points={tab.bars} currency={tab.currency}/>}
      </div>
    </div>
  </article>;
}
