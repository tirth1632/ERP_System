import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { canUse, requiredQty, type Approval, type Formula, type formulaSchema, type itemSchema } from "./formula";

export class StockConflict extends Error {}

export async function configure(actorId:string, data:z.infer<typeof formulaSchema>|z.infer<typeof itemSchema>){
  return prisma.$transaction(async tx=>{
    if(data.action==="item"){
      const product=await tx.product.create({data:{
        name:data.name,code:"MFG-"+randomUUID(),category:"MANUFACTURING",hsnCode:"",gstRate:0,
        variants:{create:{sku:data.sku,stage:data.stage,unit:data.unit,packSize:"1 "+data.unit,variantName:data.name,basePrice:0}}
      },select:{variants:{select:{id:true}}}});
      await tx.auditLog.create({data:{entityType:"ProductVariant",entityId:product.variants[0].id,action:"STOCK_ITEM_CREATE",actorId,after:data}});
      return;
    }
    await tx.$queryRaw`SELECT id FROM "ProductVariant" WHERE id = ${data.variantId} FOR UPDATE`;
    const output=await tx.productVariant.findFirst({where:{id:data.variantId,isActive:true,product:{isActive:true}}});
    if(!output || ((output.formula as Formula|null)?.version??null)!==data.previous)
      throw new StockConflict("Formula changed. Reopen the editor.");
    const items=await tx.productVariant.findMany({where:{id:{in:data.inputs.map(i=>i.id)},isActive:true,product:{isActive:true}}});
    if(items.length!==data.inputs.length || items.some(i=>!canUse(output.stage,i.stage)))
      throw new StockConflict("Choose active materials from an earlier stage.");
    const formula={version:randomUUID(),yieldQty:data.yieldQty,inputs:data.inputs};
    await tx.productVariant.update({where:{id:output.id},data:{formula}});
    await tx.auditLog.create({data:{entityType:"ProductVariant",entityId:output.id,action:"FORMULA_SAVE",actorId,after:formula}});
  });
}

export async function consume(tx:Prisma.TransactionClient,output:{stage:"RAW"|"SEMI"|"FINISHED";formula:Prisma.JsonValue;sku:string},
  batch:string,approval:Approval|undefined,actorId:string,requestId:string){
  const formula=output.formula as Formula|null;
  if(!formula?.inputs.length || !approval || approval.version!==formula.version || approval.inputs.length!==formula.inputs.length)
    throw new StockConflict("Review the current formula and approve the deductions first.");
  const ids=formula.inputs.map(i=>i.id);
  // The output is locked first. Inputs always come from earlier stages, semi-finished before raw.
  await tx.$queryRaw`SELECT id FROM "ProductVariant" WHERE id IN (${Prisma.join(ids)}) ORDER BY stage DESC,id FOR UPDATE`;
  const items=await tx.productVariant.findMany({where:{id:{in:ids},isActive:true,product:{isActive:true}}});
  const totals=await tx.stockMovement.groupBy({by:["variantId"],where:{variantId:{in:ids}},_sum:{delta:true}});
  const movements=formula.inputs.map(({id,qty},index)=>{
    const item=items.find(i=>i.id===id);
    const confirmed=approval.inputs[index];
    const amount=requiredQty(qty,batch,formula.yieldQty);
    const balance=totals.find(t=>t.variantId===id)?._sum.delta??new Prisma.Decimal(0);
    if(!item || !canUse(output.stage,item.stage) || confirmed.id!==id || confirmed.qty!==amount || !balance.eq(confirmed.balance))
      throw new StockConflict("Materials changed. Review the deductions again.");
    if(balance.lt(amount) || new Prisma.Decimal(amount).gte("100000000000")) throw new StockConflict("Insufficient stock or batch too large for "+item.sku);
    return {variantId:id,actorId,kind:"CONSUMED",requestId:requestId+":"+id,delta:new Prisma.Decimal(amount).negated(),
      note:"Used for "+batch+" × "+output.sku+" · Batch "+requestId.slice(0,8)};
  });
  await tx.stockMovement.createMany({data:movements});
  await tx.auditLog.create({data:{actorId,entityType:"StockMovement",entityId:requestId,action:"MATERIALS_APPROVED",after:{...approval,batch,sku:output.sku}}});
}
