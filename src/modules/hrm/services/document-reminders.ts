import { prisma } from "@/lib/prisma";
import { getIstDateOnlyUtc } from "./shift-attendance.service";

export async function documentReminders(now:Date) {
  const today=getIstDateOnlyUtc(now);
  const due=await prisma.employeeDocumentRequest.findMany({
    where:{employee:{deletedAt:null,status:{not:"EXITED"},userId:{not:null}},
      AND:[{OR:[{remindedAt:null},{remindedAt:{lt:new Date(+now-86400000)}}]},
        {OR:[{status:{in:["PENDING","REJECTED"]},dueDate:{lte:today}},{status:"VERIFIED",expiresOn:{lte:new Date(+today+7*86400000)}}]}]},
    include:{employee:{select:{userId:true}}},
  });
  let count=0;
  for(const d of due) {
    const expired=d.expiresOn && d.expiresOn < today;
    count+=await prisma.$transaction(async tx=>{
      const result=await tx.employeeDocumentRequest.updateMany({where:{id:d.id,updatedAt:d.updatedAt},
        data:{remindedAt:now,...(expired?{status:"REJECTED",reviewReason:"Expired. Upload a current document."}:{})}});
      if(!result.count)return 0;
      await tx.notification.create({data:{userId:d.employee.userId!,type:"HRM_DOC_REQUEST",title:d.title,
        message:d.status==="VERIFIED"&&!expired?"Document expires within seven days.":"Please upload a current document.",
        link:"/hrm/employees/"+d.employeeId}});
      return 1;
    });
  }
  return count;
}
