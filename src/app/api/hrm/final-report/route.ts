import { assertExportRateLimit } from "@/modules/hrm/services/payroll-exports.service";
import { prisma } from "@/lib/prisma";
import { hasModuleAccess } from "@/lib/rbac";
import { employeeScopeWhere, requireHrmActor, isManagerOrHr } from "@/modules/hrm/rbac";
import { buildTablePdf, buildTableWorkbookXml } from "@/modules/hrm/payroll/pdf-zip";
import { EmploymentType } from "@prisma/client";
import { z } from "zod";

export async function GET(request: Request) {
  const { actor, error } = await requireHrmActor();
  if (error) return error;
  if (!isManagerOrHr(actor) || !hasModuleAccess(actor.user, "hrm_team_reports", "VIEW"))
    return new Response(null, { status: 403 });
  const query = z.object({
    from:z.string().date(), to:z.string().date(), departmentId:z.string().optional(),
    orgBranchId:z.string().optional(), employmentType:z.nativeEnum(EmploymentType).optional(),
    search:z.string().trim().max(120).optional(), format:z.enum(["pdf","excel"]).optional(),
  }).safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success || query.data.from > query.data.to) return new Response("Invalid filters",{status:400});
  const { from, to, departmentId, orgBranchId, employmentType, search, format } = query.data;
  if (format) { try { assertExportRateLimit(actor.user.id,"hrm-reports-export",20); } catch { return new Response(null,{status:429}); } }
  const date = { gte:new Date(from), lte:new Date(to) };
  const employees = await prisma.employee.findMany({
    where: { AND:[employeeScopeWhere(actor), {departmentId,orgBranchId,employmentType,joiningDate:{lte:date.lte},
      OR:[{exitDate:null},{exitDate:{gte:date.gte}}]},
      search ? { OR:[{fullName:{contains:search,mode:"insensitive"}},{empCode:{contains:search,mode:"insensitive"}}]} : {}] },
    select: { id:true, empCode:true, fullName:true, department:{select:{name:true}}, orgBranch:{select:{name:true}},
      attendanceRecords:{where:{date},select:{date:true,status:true,workMinutes:true,overtimeMinutes:true,overtimeApproved:true}} },
    orderBy:{empCode:"asc"},
  });
  const leave = await prisma.leaveRequestDay.groupBy({by:["employeeId","date"], where:{employeeId:{in:employees.map(e=>e.id)},date,isCounted:true,leaveRequest:{deletedAt:null,status:"APPROVED"}},_sum:{dayValue:true}});
  const days = new Map<string, number>();
  const approvedDates = new Set<string>();
  for (const item of leave) {
    days.set(item.employeeId, (days.get(item.employeeId) ?? 0) + Number(item._sum.dayValue));
    approvedDates.add(item.employeeId + ":" + Number(item.date));
  }
  const headers=["Code","Employee","Branch","Dept","Workdays","Present","Absent","Leave","Late","Hours","OT hrs"];
  const rows=employees.map(e=>{
    const list=e.attendanceRecords;
    const count=(status:string)=>list.filter(r=>r.status===status).length;
    const hours=(ot:boolean)=>Number((list.reduce((n,r)=>n+(ot?(r.overtimeApproved?r.overtimeMinutes:0):r.workMinutes),0)/60).toFixed(2));
    return [e.empCode,e.fullName,e.orgBranch?.name??"—",e.department?.name??"—",
      list.length - count("HOLIDAY") - count("WEEKLY_OFF"),
      count("PRESENT")+count("FIELD_VISIT")+count("LATE")+count("HALF_DAY")/2,
      count("ABSENT"),(days.get(e.id) ?? 0) + list.filter(r => r.status === "ON_LEAVE" && !approvedDates.has(e.id + ":" + Number(r.date))).length,count("LATE"),hours(false),hours(true)];
  });
  if (!format) return Response.json({headers,rows});
  const title="Attendance "+from+" to "+to;
  const pdf=format==="pdf";
  return new Response(pdf ? new Uint8Array(buildTablePdf({title,subtitle:"Late included in present. Approved OT only.",companyName:"Joyous Industries",companyAddress:"",headers,rows}))
    : buildTableWorkbookXml([{name:"Monthly report",headers,rows}],title),{headers:{
      "Content-Type":pdf?"application/pdf":"application/vnd.ms-excel",
      "Content-Disposition": "attachment; filename=attendance-"+from+"-"+to+(pdf?".pdf":".xml"),
      "Cache-Control":"private, no-store",
    }});
}
