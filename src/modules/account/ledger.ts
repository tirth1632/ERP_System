import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export function today() {
  return new Date(Date.now()+19800000).toISOString().slice(0,10);
}
const date = z.string().date();
const text = z.string().trim().min(1).max(120);
const add = z.object({
  id:z.string().uuid(), kind:z.enum(["SALE","PURCHASE","IN","OUT"]),
  reference:text, party:text, bank:text.optional(), invoiceId:z.string().uuid().optional(),
  entryDate:date, dueDate:date.optional(), notes:z.string().trim().max(350).optional(),
  amount:z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount with up to two decimal places.")
    .refine(v=>Number(v)>0,"Amount must be positive."),
}).superRefine((row,ctx)=>{
  const payment = row.kind==="IN" || row.kind==="OUT";
  const error = (message:string)=>ctx.addIssue({code:"custom",message});
  if (row.entryDate>today()) error("Entry date cannot be in the future.");
  if (row.dueDate && row.dueDate<row.entryDate) error("Due date cannot precede the bill.");
  if (payment && (!row.bank || row.dueDate)) error("Choose a bank and remove the due date.");
  if (!payment && (row.invoiceId || row.bank)) error("Only banking entries can settle a bill.");
});
export const entrySchema = z.union([add, z.object({id:z.string().uuid(),voidReason:z.string().trim().min(3).max(240)})]);
export class LedgerError extends Error {}
export function referenceKey(row:z.infer<typeof add>) {
  // Supplier bill numbers and bank references are unique within each issuer.
  const source = row.kind==="SALE" ? "" : row.bank ?? row.party;
  return JSON.stringify([row.bank ? "BANK" : row.kind, source, row.reference]).normalize("NFKC").toLowerCase().replace(/\s+/g," ");
}

export async function saveEntry(actorId:string, row:z.infer<typeof entrySchema>) {
  return prisma.$transaction(async tx=>{
    const lock = async (id:string) => {
      await tx.$queryRaw`SELECT id FROM "AccountEntry" WHERE id = ${id} FOR UPDATE`;
      const record = await tx.accountEntry.findUnique({where:{id},include:{payments:{where:{voidReason:null},select:{amount:true}}}});
      if (!record || record.voidReason) throw new LedgerError("This entry is missing or already void.");
      return record;
    };
    if ("voidReason" in row) {
      const current = await lock(row.id);
      if(current.payments.length) throw new LedgerError("Void the linked payments first.");
      await tx.accountEntry.update({where:{id:row.id},data:{voidReason:row.voidReason,uniqueRef:null}});
    } else {
      if (row.invoiceId) {
        const bill = await lock(row.invoiceId);
        if (bill.kind !== (row.kind==="IN"?"SALE":"PURCHASE") || row.party!==bill.party)
          throw new LedgerError("The payment must match the bill and party.");
        if (row.entryDate<bill.entryDate.toISOString().slice(0,10)) throw new LedgerError("Payment cannot precede its bill.");
        const due = bill.payments.reduce((n,p)=>n.minus(p.amount),bill.amount);
        if (due.lt(row.amount)) throw new LedgerError("Payment exceeds the outstanding amount.");
      }
      await tx.accountEntry.create({data:{...row,uniqueRef:referenceKey(row),createdById:actorId,
        entryDate:new Date(row.entryDate),dueDate:row.dueDate?new Date(row.dueDate):null}});
    }
    await tx.auditLog.create({data:{actorId,entityType:"AccountEntry",entityId:row.id,
      action:"voidReason" in row?"ACCOUNT_VOID":"ACCOUNT_CREATE",after:"voidReason" in row?{reason:row.voidReason}:{kind:row.kind,reference:row.reference,amount:row.amount}}});
  });
}

export async function ledgerSummary() {
  const month = today().slice(0,7);
  const totals = await prisma.$queryRaw<Array<{kind:string; monthTotal:Prisma.Decimal; settled:Prisma.Decimal; due:Prisma.Decimal}>>`
    SELECT kind, SUM(CASE WHEN "entryDate" >= ${month+"-01"}::date THEN amount ELSE 0 END) AS "monthTotal",
      SUM(CASE WHEN "invoiceId" IS NOT NULL AND "entryDate" >= ${month+"-01"}::date THEN amount ELSE 0 END) AS "settled",
      SUM(CASE WHEN "invoiceId" IS NOT NULL OR kind IN ('SALE','PURCHASE') THEN amount ELSE 0 END) AS due
    FROM "AccountEntry" WHERE "voidReason" IS NULL GROUP BY kind`;
  const total = (kind:string, key:"settled"|"monthTotal"|"due"="monthTotal") => totals.find(t=>t.kind===kind)?.[key] ?? new Prisma.Decimal(0);
  return {month,sales:Number(total("SALE")), purchases:Number(total("PURCHASE")),
    received:Number(total("IN","settled")),paid:Number(total("OUT","settled")),
    incoming:Number(total("IN")),outgoing:Number(total("OUT")),
    receivable:Number(total("SALE","due").minus(total("IN","due"))),
    payable:Number(total("PURCHASE","due").minus(total("OUT","due")))};
}

export async function ledgerData() {
  const [summary,rows] = await Promise.all([ledgerSummary(), prisma.accountEntry.findMany({
    omit:{createdAt:true,createdById:true,uniqueRef:true},
    orderBy:[{entryDate:"desc"},{createdAt:"desc"}],
    include:{invoice:{select:{reference:true}},payments:{where:{voidReason:null},select:{amount:true}}},
  })]);
  return {summary,today:today(),rows:rows.map(({entryDate,dueDate,amount,payments,invoice,...row})=>({
    ...row,entryDate:entryDate.toISOString().slice(0,10),dueDate:dueDate?.toISOString().slice(0,10),
    amount:amount.toFixed(2),due:payments.reduce((n,p)=>n.minus(p.amount),amount).toFixed(2),bill:invoice?.reference
  }))};
}
