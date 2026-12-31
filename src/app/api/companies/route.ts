import {z} from "zod";
import {Prisma} from "@prisma/client";
import {getCurrentUser} from "@/lib/rbac";
import {primary,companyDb} from "@/lib/prisma";
import {switchIdentity} from "@/lib/auth";
import {canSwitch,choices,grant,provision} from "@/lib/companies";
import {logAudit} from "@/lib/audit";

const code=z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,29}$/,"Use 2–30 letters, digits or underscores, starting with a letter.");
const schema=z.discriminatedUnion("action",[
  z.object({action:z.literal("create"),name:z.string().trim().min(2).max(150),code}),
  z.object({action:z.literal("switch"),code}),
  z.object({action:z.enum(["grant","revoke"]),code,userId:z.string().min(1)})
]);
const fail=(error:string,status=403)=>Response.json({error},{status});
export async function GET(){
  const user=await getCurrentUser();
  if(!user||!canSwitch(user)||user.roleCode!=="ADMIN"||user.company!=="main")return fail("Admin only");
  const roles=await primary.modulePermission.findMany({where:{moduleKey:"crm",accessLevel:{in:["EDIT","FULL"]},role:{isActive:true}},select:{roleCode:true}});
  const [spaces,people]=await Promise.all([
    primary.companySpace.findMany({where:{ready:true,grants:{some:{userId:user.id}}},include:{grants:true},orderBy:{name:"asc"}}),
    primary.user.findMany({where:{isActive:true,roleCode:{in:["ADMIN",...roles.map(r=>r.roleCode)]}},select:{id:true,name:true,email:true,roleCode:true},orderBy:{name:"asc"}})
  ]);
  // Keep existing links revocable even if an editor no longer qualifies for a new grant.
  const eligible = new Set(people.map(p=>p.id));
  const linkedIds = [...new Set(spaces.flatMap(s=>s.grants.map(g=>g.userId)))]
    .filter(id=>id!==user.id && !eligible.has(id));
  const inactive = linkedIds.length ? await primary.user.findMany({
    where:{id:{in:linkedIds}},select:{id:true,name:true,email:true,roleCode:true}
  }) : [];
  return Response.json({spaces,people:[...people,...inactive].filter(p=>p.id!==user.id)
    .map(p=>({...p,eligible:eligible.has(p.id)}))});
}

export async function POST(req:Request){
  const user=await getCurrentUser();
  if(!user||!canSwitch(user))return fail("Company access required");
  const parsed=schema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)return fail(parsed.error.issues[0].message,400);
  const data=parsed.data;
  const {code,action}=data;
  if(action==="switch"){
    if(code===user.company||!(await choices(user)).some(c=>c.code===code))return fail("Company unavailable");
    const target=await companyDb(code).user.findUnique({where:{id:user.id}});
    if(!target?.isActive||target.mustChangePassword||target.lockedUntil&&target.lockedUntil>new Date())return fail("Account unavailable");
    if(code!=="main"&&target.roleCode!=="ADMIN"&&!await companyDb(code).modulePermission.findFirst({
      where:{roleCode:target.roleCode,moduleKey:"crm",accessLevel:{in:["EDIT","FULL"]},role:{isActive:true}}}))return fail("CRM edit required");
    await companyDb(code).user.update({where:{id:user.id},data:{lastActivityAt:new Date()}});
    await logAudit({actorId:user.id,action:"UPDATE",entityType:"CompanySwitch",entityId:code,request:req});
    const result=await switchIdentity(code,target);
    return result?.user.company===code?Response.json({ok:true}):fail("Please sign in again.");
  }
  if(user.roleCode!=="ADMIN"||user.company!=="main"||code==="main")return fail("Manage companies from the main admin account");
  try{
    if(data.action==="create")await provision(code,data.name,user.id);
    else {
      if(data.userId===user.id||!await primary.companyGrant.findUnique({where:{company_userId:{company:code,userId:user.id}}}))return fail("Access denied");
      const company_userId={company:code,userId:data.userId};
      if(data.action==="grant"){
        if(await primary.companyGrant.findUnique({where:{company_userId}}))return fail("Already linked",409);
        await grant(code,data.userId);
      }else{
        await primary.companyGrant.delete({where:{company_userId}});
        await companyDb(code).user.update({where:{id:data.userId},data:{isActive:false,sessionVersion:{increment:1}}});
      }
    }
    await logAudit({actorId:user.id,action:"UPDATE",entityType:"CompanyAccess",entityId:code,after:data,request:req});
    return Response.json({ok:true});
  }catch(error){
    if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==="P2002")return fail("Company code or email already in use.",409);
    console.error("Company setup failed",error);
    return fail("Could not complete company setup. Check the company code and access.",500);
  }
}