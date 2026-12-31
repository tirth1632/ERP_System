import {execFile} from "node:child_process";
import {promisify} from "node:util";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {primary,companyDb} from "./prisma";
import {ensureRbacMatrixSeeded} from "./rbac-seed";
import {MODULE_DEFINITIONS} from "./rbac-matrix";
import type {SessionUser} from "./rbac";

export const canSwitch=(u:SessionUser)=>!u.isViewAsPreview&&!u.mustChangePassword&&u.home==="main"&&
  (u.roleCode==="ADMIN"||["EDIT","FULL"].includes(u.matrix.crm?.accessLevel)||u.company!=="main");

export async function choices(u:SessionUser){
  if(!canSwitch(u))return [];
  const [base,spaces]=await Promise.all([
    primary.companyProfile.findUnique({where:{id:"default"},select:{companyName:true}}),
    primary.companySpace.findMany({where:{ready:true,grants:{some:{userId:u.id}}},select:{code:true,name:true},orderBy:{name:"asc"}})
  ]);
  return [{code:"main",name:base?.companyName??"Main company"},...spaces];
}

export async function provision(code:string,name:string,actor:string){
  if(!/^[a-z][a-z0-9_]{1,29}$/.test(code)||code==="main")throw new Error("Invalid code");
  // Generate empty tables from this installation's model. No tenant rows are copied.
  const {stdout}=await promisify(execFile)(process.execPath,[
    path.resolve("node_modules/prisma/build/index.js"),"migrate","diff","--from-empty",
    "--to-schema-datamodel","prisma/schema.prisma","--script"
  ],{windowsHide:true,timeout:60000,maxBuffer:4000000});
  const ddl=stdout.replace(/^--.*$/gm,"").split(/;\s*(?:\r?\n|$)/).map(s=>s.trim()).filter(s=>s&&!s.startsWith("CREATE SCHEMA"));
  if(!ddl.length||ddl.some(s=>!/^(CREATE (TYPE|TABLE|INDEX|UNIQUE INDEX)|ALTER TABLE) /.test(s)||s.includes('"public".')))throw new Error("Unexpected model");
  await primary.$transaction(async tx=>{
    await tx.companySpace.create({data:{code,name}});
    await tx.$executeRawUnsafe('CREATE SCHEMA "company_'+code+'"');
    await tx.$executeRawUnsafe('SET LOCAL search_path TO "company_'+code+'"');
    for(const sql of ddl)await tx.$executeRawUnsafe(sql);
  },{timeout:60000});
  const db=companyDb(code);
  await ensureRbacMatrixSeeded(db);
  await db.portalRole.create({data:{code:"COMPANY_CRM",name:"CRM editor",defaultScope:"ALL",
    permissions:{create:MODULE_DEFINITIONS.map(m=>({moduleKey:m.key,moduleLabel:m.label,sortOrder:m.sortOrder,
      accessLevel:m.key==="crm"?"EDIT":"NONE",scope:m.key==="crm"?"ALL":"OWN"}))}}});
  await db.shift.create({data:{name:"General",code:"GENERAL",startTime:"09:30",endTime:"18:30"}});
  await db.department.create({data:{code:"GENERAL",name:"General"}});
  await db.lookupOption.createMany({data:[
    {code:"DIRECT",label:"Direct inquiry",category:"LEAD_SOURCE",isSystem:true},
    {code:"REFERRAL",label:"Referral",category:"LEAD_SOURCE",isSystem:true},
    {code:"OTHER",label:"Other",category:"LOST_REASON",isSystem:true}
  ]});
  await db.companyProfile.create({data:{companyName:name,city:"",state:"",stateCode:"",quotePrefix:code.toUpperCase().slice(0,27)+"/QT",
    whatsappTemplates:{leadIntro:"Hello {{name}}, thank you for contacting "+name+".",quoteShare:"Hello {{name}}, here is quotation {{quoteNumber}}.",followUp:"Hello {{name}}, following up on your inquiry.",tdsShare:"Hello {{name}}, here is the product data sheet."}}});
  await grant(code,actor);
  await primary.companySpace.update({where:{code},data:{ready:true}});
}

export async function grant(company:string,userId:string){
  const source=await primary.user.findUniqueOrThrow({where:{id:userId,isActive:true}});
  const admin=source.roleCode==="ADMIN";
  if(!admin&&!await primary.modulePermission.findFirst({where:{roleCode:source.roleCode,moduleKey:"crm",role:{isActive:true},accessLevel:{in:["EDIT","FULL"]}}}))
    throw new Error("CRM edit required");
  const db=companyDb(company);
  // Linked identities authenticate in their home company only.
  await db.user.upsert({where:{id:userId},create:{id:userId,email:source.email,name:source.name,passwordHash:"linked:"+randomUUID(),
    role:admin?"ADMIN":"EMPLOYEE",roleCode:admin?"ADMIN":"COMPANY_CRM"},update:{isActive:true,role:admin?"ADMIN":"EMPLOYEE",roleCode:admin?"ADMIN":"COMPANY_CRM"}});
  await primary.companyGrant.create({data:{company,userId}});
}
