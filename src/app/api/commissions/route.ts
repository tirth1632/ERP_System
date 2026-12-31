import {z} from "zod";
import {Prisma} from "@prisma/client";
import {randomBytes} from "node:crypto";
import {prisma} from "@/lib/prisma";
import {requireAdminOnlyApi} from "@/lib/rbac";
import {commissionAmount,statementHash,statements} from "@/lib/commission";

const rate=z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).refine(v=>Number(v)>0&&Number(v)<=100,"Rate must be above 0 and at most 100.");
const period=z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const id=z.string().min(1);
const reference=z.string().trim().min(1).max(100).toUpperCase();
const schema=z.discriminatedUnion("action",[
 z.object({action:z.literal("person"),employeeId:id.optional(),name:z.string().trim().min(2).max(100).optional(),rate}),
 z.object({action:z.literal("rate"),id,rate}),
 z.object({action:z.literal("entry"),id,period,reference,basis:z.string().regex(/^\d{1,12}(\.\d{1,2})?$/),rate}),
 z.object({action:z.literal("paid"),id,reference}),
 z.object({action:z.enum(["share","revoke"]),id})
]);
class Conflict extends Error{}
export async function GET(req:Request){
  const {error}=await requireAdminOnlyApi();
  if(error)return error;
  const parsed=period.safeParse(new URL(req.url).searchParams.get("period"));
  if(!parsed.success)return new Response(null,{status:400});
  const [people,employees,entries]=await Promise.all([
    prisma.commissionPerson.findMany({orderBy:{name:"asc"},select:{id:true,name:true,rate:true,employeeId:true,tokenHash:true}}),
    prisma.employee.findMany({where:{deletedAt:null,status:"ACTIVE"},orderBy:{fullName:"asc"},select:{id:true,fullName:true,empCode:true}}),
    statements(prisma,{period:parsed.data})
  ]);
  return Response.json({people:people.map(({tokenHash,...p})=>({...p,shared:!!tokenHash})),employees,entries},{headers:{"Cache-Control":"private, no-store"}});
}
export async function POST(req:Request){
  const {user,error}=await requireAdminOnlyApi();
  if(error)return error;
  const parsed=schema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)return Response.json({error:parsed.error.issues[0].message},{status:400});
  const d=parsed.data;
  try{
    const result=await prisma.$transaction(async tx=>{
      let token:string|undefined;
      let entityId:string;
      if(d.action==="person"){
        const name=d.employeeId?(await tx.employee.findFirst({where:{id:d.employeeId,deletedAt:null,status:"ACTIVE"}}))?.fullName:d.name;
        if(!name)throw new Conflict("Choose an active employee or enter an agent name.");
        const p=await tx.commissionPerson.create({data:{name,rate:d.rate,employeeId:d.employeeId}});
        entityId=p.id;
      }else if(d.action==="paid"){
        const updated=await tx.commissionEntry.updateMany({where:{id:d.id,paidAt:null,incentiveId:null,person:{employeeId:null}},data:{paidAt:new Date(),paymentRef:d.reference}});
        if(!updated.count)throw new Conflict("Only unpaid external commissions can be marked paid.");
        entityId=d.id;
      }else{
        await tx.$queryRaw`SELECT id FROM "CommissionPerson" WHERE id=${d.id} FOR UPDATE`;
        const p=await tx.commissionPerson.findUnique({where:{id:d.id}});
        if(!p)throw new Conflict("Select a commission person.");
        entityId=p.id;
        if(d.action==="entry"){
          const amount=commissionAmount(d.basis,p.rate);
          if(!p.rate.eq(d.rate)||amount.lte(0)||amount.gte("10000000000"))throw new Conflict("Check the amount and current rate.");
          let incentiveId:string|undefined;
          if(p.employeeId){
            const [year,month]=d.period.split("-").map(Number);
            const monthEnd=new Date(Date.UTC(year,month,0));
            await tx.$queryRaw`SELECT id FROM "Employee" WHERE id=${p.employeeId} FOR UPDATE`;
            if(!await tx.employee.findFirst({where:{id:p.employeeId,status:"ACTIVE",deletedAt:null,joiningDate:{lte:monthEnd},
              salaryStructures:{some:{effectiveFrom:{lte:monthEnd}}}}}))
              throw new Conflict("Choose a month when this employee is active and has a salary structure. Set up their salary first.");
            await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE year = ${year} AND month = ${month} AND "cycleKey" = 'REGULAR' FOR UPDATE`;
            if(await tx.payrollRun.findFirst({where:{year,month,cycleKey:"REGULAR",status:{not:"DRAFT"}}}))throw new Conflict("Payroll is already reviewed or closed. Select an open month.");
            if(await tx.incentiveBonusEntry.findFirst({where:{employeeId:p.employeeId,month,year,sourceType:"CRM_WON_VALUE"}}))
              throw new Conflict("CRM incentives are already synced for this employee and month. Check for duplicate pay.");
            const incentive=await tx.incentiveBonusEntry.create({data:{employeeId:p.employeeId,year,month,amount,category:"SALES_INCENTIVE",
              sourceType:"COMMISSION",crmWonValue:d.basis,incentivePercent:p.rate,description:"Commission · "+d.reference,createdById:user.id}});
            incentiveId=incentive.id;
          }
          const row=await tx.commissionEntry.create({data:{personId:p.id,rate:p.rate,period:d.period,reference:d.reference,basis:d.basis,amount,incentiveId}});
          entityId=row.id;
        }else if(d.action==="rate"){
          await tx.commissionPerson.update({where:{id:p.id},data:{rate:d.rate}});
        }else{
          if(d.action==="share")token=randomBytes(32).toString("hex");
          await tx.commissionPerson.update({where:{id:p.id},data:{tokenHash:token?statementHash(token):null}});
        }
      }
      await tx.auditLog.create({data:{actorId:user.id,entityType:"Commission",entityId,action:"COMMISSION_"+d.action.toUpperCase(),after:d}});
      return {ok:true,code:token?user.company+"."+token:undefined};
    });
    return Response.json(result,{headers:{"Cache-Control":"no-store"}});
  }catch(e){
    if(e instanceof Conflict)return Response.json({error:e.message},{status:409});
    if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==="P2002")return Response.json({error:"Employee or sale reference already recorded."},{status:409});
    throw e;
  }
}
