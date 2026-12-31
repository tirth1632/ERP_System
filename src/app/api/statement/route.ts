import {auth} from "@/lib/auth";
import {getCurrentUser,isAdminRole} from "@/lib/rbac";
import {companyDb,primary} from "@/lib/prisma";
import {statementHash,statements} from "@/lib/commission";

export async function POST(request:Request){
  const body=await request.json().catch(()=>null);
  const match=typeof body?.code==="string"&&/^([a-z][a-z0-9_]{1,29})\.([a-f0-9]{64})$/.exec(body.code.trim());
  const deny=()=>Response.json({error:"Invalid or revoked code."},{status:403});
  if(!match)return deny();
  const [,code,token]=match;
  // A signed-in viewer must stay within the selected company and their own access.
  // External agents can still open a private statement without a portal login.
  const session=await auth();
  const user=session?.user ? await getCurrentUser() : null;
  if(session?.user && (!user || user.company!==code || user.isViewAsPreview || user.mustChangePassword))return deny();
  if(code!=="main"&&!await primary.companySpace.findFirst({where:{code,ready:true}}))return deny();
  const db=companyDb(code);
  const person=await db.commissionPerson.findUnique({where:{tokenHash:statementHash(token)},select:{id:true,name:true,employeeId:true}});
  if(!person || (user && !isAdminRole(user) && (!user.employeeId || person.employeeId!==user.employeeId)))return deny();
  const company=await db.companyProfile.findUniqueOrThrow({where:{id:"default"},select:{companyName:true}});
  const rows=await statements(db,{personId:person.id});
  return Response.json({name:person.name,company:company.companyName,entries:rows.map(({period,reference,basis,rate,amount,status})=>
    ({period,reference,basis,rate,amount,status}))},{headers:{"Cache-Control":"private, no-store"}});
}