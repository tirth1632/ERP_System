import {Prisma,type PrismaClient} from "@prisma/client";
import {createHash} from "node:crypto";

export const statementHash=(token:string)=>createHash("sha256").update(token).digest("hex");
export function commissionAmount(basis:string,rate:Prisma.Decimal){
  return new Prisma.Decimal(basis).mul(rate).div(100).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
}
export async function statements(db:PrismaClient,where:Prisma.CommissionEntryWhereInput){
  const rows=await db.commissionEntry.findMany({where,orderBy:[{period:"desc"},{createdAt:"desc"}],
    select:{id:true,reference:true,period:true,basis:true,rate:true,amount:true,paidAt:true,incentiveId:true,personId:true}});
  const bonuses=await db.incentiveBonusEntry.findMany({where:{id:{in:rows.flatMap(r=>r.incentiveId?[r.incentiveId]:[])}},
    select:{id:true,payrollItem:{select:{paidAt:true,isHeld:true}}}});
  const linked=new Map(bonuses.map(b=>[b.id,b.payrollItem]));
  return rows.map(r=>{
    const item=r.incentiveId?linked.get(r.incentiveId):null;
    return {id:r.id,personId:r.personId,reference:r.reference,period:r.period,amount:r.amount.toFixed(2),basis:r.basis.toFixed(2),
      rate:r.rate.toString(),status:r.paidAt||item?.paidAt?"Paid":r.incentiveId?(item?.isHeld?"On hold":item?"In payroll":"Queued for payroll"):"Payment due"};
  });
}

// The caller holds the payroll row lock until the transition commits.
export async function checkCommissionQueue(tx: Prisma.TransactionClient, run: {
  cycleKey: string; month: number; year: number;
}) {
  if (run.cycleKey !== "REGULAR") return;
  const pending = await tx.incentiveBonusEntry.findFirst({
    where: { year: run.year, month: run.month, sourceType: "COMMISSION", status: "APPROVED", payrollItemId: null },
    select: { id: true },
  });
  if (pending) throw new Error("Employee commissions are still queued. Recalculate the payroll draft before continuing.");
}
