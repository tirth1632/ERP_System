import { prisma } from "@/lib/prisma";
import { isHrAdmin, requireHrmActor } from "@/modules/hrm/rbac";
import { DocumentCategory, EmploymentType, HrmRole } from "@prisma/client";
import { z } from "zod";
import { logAudit } from "@/lib/audit";

const schema = z.object({
  departmentId:z.string().min(1), role:z.nativeEnum(HrmRole).optional(), employmentType:z.nativeEnum(EmploymentType).optional(),
  due:z.string().date(), items:z.array(z.object({category:z.nativeEnum(DocumentCategory),title:z.string().trim().min(2).max(100)})).min(1).max(15),
});
export async function POST(request:Request) {
  const {actor,error}=await requireHrmActor();
  if(error)return error;
  if(!isHrAdmin(actor))return new Response(null,{status:403});
  const parsed=schema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success)return Response.json({error:"Choose a department, date and documents"},{status:400});
  const {departmentId,role,employmentType,due,items}=parsed.data;
  if (due < new Date(Date.now() + 330 * 60_000).toISOString().slice(0,10))
    return Response.json({error:"Choose today or a future due date"},{status:400});
  const count=await prisma.$transaction(async tx=>{
    const people=await tx.employee.findMany({where:{departmentId,hrmRole:role,employmentType,status:{not:"EXITED"},deletedAt:null},
      select:{id:true,userId:true,documentRequests:{where:{status:{not:"CANCELLED"}},select:{title:true}}}});
    const requests=[], alerts=[];
    for(const person of people){
      const titles=new Set(person.documentRequests.map(d=>d.title.toLowerCase()));
      const missing=items.filter(i=>!titles.has(i.title.toLowerCase()));
      if(!missing.length)continue;
      requests.push(...missing.map(i=>({...i,employeeId:person.id,requestedById:actor.user.id,requestedByName:actor.user.name,dueDate:new Date(due)})));
      if(person.userId)alerts.push({userId:person.userId,title:"Documents required",type:"HRM_DOC_REQUEST",message:missing.map(i=>i.title).join(", ")+" by "+due,link:"/hrm/employees/"+person.id});
    }
    if(alerts.length)await tx.notification.createMany({data:alerts});
    return requests.length?(await tx.employeeDocumentRequest.createMany({data:requests})).count:0;
  },{isolationLevel:"Serializable"});
  await logAudit({actorId:actor.user.id,action:"CREATE",entityType:"EmployeeDocumentRequest",entityId:departmentId,after:{count,due},request});
  return Response.json({count});
}
