import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istDayRange } from "@/modules/hrm/attendance/admin-fields";
import { getIstDateOnlyUtc } from "@/modules/hrm/services/shift-attendance.service";
import type { Stage } from "./formula";

export type StockLine = {
  stage:Stage; sku:string; name:string; unit:string; pack:string;
  balance:string|null; daily:string[];
};

export async function manufacturingSnapshot(now:Date) {
  const today=getIstDateOnlyUtc(now);
  const days=Array.from({length:7},(_,i)=>new Date(today.getTime()-(6-i)*86400000));
  const output=days.map(day=>{
    const {gte,lt}=istDayRange(day);
    return Prisma.sql`COALESCE(SUM(m.delta) FILTER (WHERE m.kind='PRODUCED'
      AND m."createdAt">=${gte} AND m."createdAt"<${lt}),0)::text`;
  });
  // Stock and production use the same ledger snapshot. No formulas or movement details.
  const rows=await prisma.$queryRaw<StockLine[]>`
    SELECT v.stage::text AS stage, v.sku, p.name, v.unit, v."packSize" AS pack,
      SUM(m.delta)::text AS balance, ARRAY[${Prisma.join(output)}] AS daily
    FROM "ProductVariant" v JOIN "Product" p ON p.id=v."productId"
    LEFT JOIN "StockMovement" m ON m."variantId"=v.id
    WHERE (v."isActive" AND p."isActive") OR m.id IS NOT NULL
    GROUP BY v.id,p.id ORDER BY p.name,v.sku`;
  return {rows,days:days.map(d=>d.toLocaleDateString("en-IN",{day:"numeric",month:"short",timeZone:"UTC"}))};
}
export type ManufacturingSnapshot=Awaited<ReturnType<typeof manufacturingSnapshot>>;
