import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getIstDateOnlyUtc } from "@/modules/hrm/services/shift-attendance.service";
import { istDayRange } from "@/modules/hrm/attendance/admin-fields";
import type { MovementKind } from "./permissions";
import type { Formula } from "./formula";
import { consume, StockConflict } from "./manufacturing";
export { StockConflict };

const amount = z.string().trim().regex(/^\d{1,11}(\.\d{1,3})?$/, "Enter a quantity with up to three decimal places.");
export const movementSchema = z.object({
  requestId: z.string().uuid(),
  variantId: z.string().min(1).max(100),
  kind: z.enum(["OPENING","PRODUCED","RECEIVED","DISPATCHED","DAMAGED","RECOUNT"]),
  quantity: amount,
  approval:z.object({version:z.string().uuid(),inputs:z.array(z.object({
    id:z.string().min(1),qty:amount,balance:z.string().regex(/^\d+(\.\d{1,3})?$/).max(32)
  })).min(1).max(50)}).optional(),
  expected: z.string().regex(/^\d+(\.\d{1,3})?$/).max(32).optional(),
  note: z.string().trim().max(240).default(""),
}).superRefine((entry, ctx) => {
  if (entry.kind === "RECOUNT" && (!entry.note || entry.expected === undefined))
    ctx.addIssue({code:"custom", message:"Check the current balance and enter a reason for the correction."});
  if (!["OPENING","RECOUNT"].includes(entry.kind) && Number(entry.quantity) === 0)
    ctx.addIssue({code:"custom", message:"Quantity must be more than zero."});
});



export async function postMovement(actorId: string, input: z.infer<typeof movementSchema>) {
  const { variantId, requestId, kind, note } = input;
  const quantity = new Prisma.Decimal(input.quantity);
  const delta = kind === "RECOUNT" ? quantity.minus(input.expected!) :
    ["DISPATCHED", "DAMAGED"].includes(kind) ? quantity.negated() : quantity;
  if (kind === "RECOUNT" && delta.isZero()) throw new StockConflict("The count already matches the balance.");
  if (delta.abs().gte("100000000000")) throw new StockConflict("This change is too large for one entry.");
  return prisma.$transaction(async tx => {
    // Serialize writes per SKU. Two simultaneous dispatches cannot spend the same stock.
    await tx.$queryRaw`SELECT id FROM "ProductVariant" WHERE id = ${variantId} FOR UPDATE`;
    const prior = await tx.stockMovement.findUnique({ where: { requestId } });
    if (prior) {
      if (prior.actorId === actorId && prior.variantId === variantId && prior.kind === kind &&
          prior.note === note && prior.delta.eq(delta)) return false;
      throw new StockConflict("This request was already used. Reopen the form.");
    }
    const variant = await tx.productVariant.findUnique({ where: { id: variantId },
      select: { sku:true, stage:true, formula:true, isActive: true, product: { select: { isActive:true } } } });
    if (!variant || ((!variant.isActive || !variant.product.isActive) && (kind === "RECOUNT" || delta.isPositive())))
      throw new StockConflict("Select an active product variant.");
    const sum = await tx.stockMovement.aggregate({ where: { variantId }, _sum: { delta: true }, _count: true });
    if (kind === "OPENING" && sum._count) throw new StockConflict("Opening stock is only available before the first entry.");
    if (kind === "RECOUNT" && !sum._count) throw new StockConflict("Enter an opening count first.");
    const balance = sum._sum.delta ?? new Prisma.Decimal(0);
    if (input.expected !== undefined && !balance.eq(input.expected))
      throw new StockConflict("Stock changed. Check the new balance and submit again.");
    if (delta.plus(balance).lt(0)) throw new StockConflict("Insufficient stock. Check the available quantity.");
    if(kind==="PRODUCED") await consume(tx,variant,input.quantity,input.approval,actorId,requestId);
    await tx.stockMovement.create({ data: { requestId, variantId, kind, delta, actorId, note } });
    return true;
  });
}

export async function stockSnapshot(history: boolean, variantId?: string, formulas=false) {
  const today = istDayRange(getIstDateOnlyUtc(new Date()));
  const [variants, totals, output, movements] = await prisma.$transaction(async tx => Promise.all([
    tx.productVariant.findMany({
      where: { OR: [{ isActive:true, product: { isActive:true } }, { stockMovements: { some:{} } }] },
      select: { id:true, stage:true, formula:formulas, sku:true, variantName:true, packSize:true, unit:true, isActive:true,
        product: { select: { name:true, isActive:true } } },
      orderBy: [{ product: { name:"asc" } }, { sku:"asc" }],
    }),
    tx.stockMovement.groupBy({ by:["variantId"], _sum:{ delta:true }, _max:{ createdAt:true } }),
    tx.stockMovement.groupBy({ by:["variantId","kind"], where:{ kind:{ in:["PRODUCED","DISPATCHED"] }, createdAt:today }, _sum:{ delta:true } }),
    tx.stockMovement.findMany({ where:{ variantId }, take: history ? 50 : 0, orderBy:[{createdAt:"desc"},{id:"desc"}],
      select:{ id:true, requestId:true, variantId:true, kind:true, delta:true, note:true, createdAt:true, actor:{select:{name:true}} } }),
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const balance = new Map(totals.map(row => [row.variantId, row]));
  const produced = new Map(output.filter(o => o.kind === "PRODUCED").map(row => [row.variantId, row._sum.delta]));
  const dispatched = new Map(output.filter(o => o.kind === "DISPATCHED").map(row => [row.variantId, row._sum.delta?.abs()]));
  return {
    rows: variants.map(v => ({
      id:v.id, stage:v.stage, formula:(v.formula ?? null) as Formula|null, name:v.product.name, sku:v.sku, variant:v.variantName, pack:v.packSize, unit:v.unit,
      active:v.isActive && v.product.isActive, amount:balance.get(v.id)?._sum.delta?.toString() ?? "0",
      updated:balance.get(v.id)?._max.createdAt?.toISOString() ?? null,
      produced:produced.get(v.id)?.toString() ?? "0",
      dispatched:dispatched.get(v.id)?.toString() ?? "0",
    })),
    movements: history ? movements.map(m => ({
      id:m.id, variantId:m.variantId, kind:m.kind as MovementKind|"CONSUMED", delta:m.delta.toString(),
      note:m.kind==="PRODUCED" ? ("Batch "+m.requestId.slice(0,8)+" · "+m.note) : m.note, date:m.createdAt.toISOString(), actor:m.actor.name,
    })) : [],
  };
}
export type StockSnapshot = Awaited<ReturnType<typeof stockSnapshot>>;
