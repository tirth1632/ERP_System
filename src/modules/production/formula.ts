import { z } from "zod";

export const stages = { RAW:"Raw materials", SEMI:"Semi-finished", FINISHED:"Finished (Production)" };
export type Stage = keyof typeof stages;
const positive = z.string().trim().regex(/^\d{1,11}(\.\d{1,3})?$/, "Use up to 3 decimal places.")
  .refine(v=>Number(v)>0,"Quantities must be positive.");
const id=z.string().min(1).max(100);
export const itemSchema=z.object({
  action:z.literal("item"),stage:z.enum(["RAW","SEMI","FINISHED"]),
  name:z.string().trim().min(1).max(100),sku:z.string().trim().min(1).max(60).toUpperCase(),
  unit:z.string().trim().min(1).max(20).toUpperCase(),
});
export const formulaSchema=z.object({
  action:z.literal("formula"),variantId:id,previous:z.string().uuid().nullable(),
  yieldQty:positive, inputs:z.array(z.object({id,qty:positive})).min(1).max(50)
}).refine(v=>new Set(v.inputs.map(i=>i.id)).size===v.inputs.length,"Combine duplicate materials into one line.");
export type Formula=Pick<z.infer<typeof formulaSchema>,"yieldQty"|"inputs"> & {version:string};
export function canUse(output:Stage,input:Stage){
  return output!=="RAW" && (input==="RAW" || (output==="FINISHED" && input==="SEMI"));
}

// Exact thousandths. Round up once per material so small batches never consume zero.
function milli(value:string) {
  const [whole,part=""]=value.split(".");
  return BigInt(whole+part.padEnd(3,"0"));
}
export function requiredQty(qty:string,batch:string,yieldQty:string){
  const divisor=milli(yieldQty);
  const n=(milli(qty)*milli(batch)+divisor-BigInt(1))/divisor;
  const digits=n.toString().padStart(4,"0");
  return digits.slice(0,-3)+"."+digits.slice(-3);
}
export type Approval={version:string; inputs:{id:string;qty:string;balance:string}[]};
