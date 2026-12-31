import {describe,it,expect,vi} from "vitest";
import {Prisma} from "@prisma/client";
import {checkCommissionQueue,commissionAmount,statements,statementHash} from "@/lib/commission";
import {canSwitch,choices} from "@/lib/companies";
import {getDefaultMatrixForRole} from "@/lib/rbac-matrix";
import type {SessionUser} from "@/lib/rbac";

const mockSpaces=vi.hoisted(()=>vi.fn().mockResolvedValue([{code:"north",name:"North"}]));
vi.mock("@/lib/prisma",()=>{
  const modulePermission = {findFirst:async()=>({roleCode:"SALES_HEAD"})};
  return {
    primary:{modulePermission,companySpace:{findMany:mockSpaces},companyProfile:{
      findUnique:async()=>({companyName:"Main"})}},
    companyDb:()=>({modulePermission,user:{findUnique:async()=>({id:"user1",isActive:true,roleCode:"COMPANY_CRM"})}})
  };
});

describe("company membership",()=>{
  const user=(roleCode:string)=>({id:"user1",company:"main",home:"main",roleCode,
    matrix:getDefaultMatrixForRole(roleCode)}) as SessionUser;
  it("lists only the ready companies granted to a CRM editor",async()=>{
    const editor=user("SALES_HEAD");
    expect(await choices(editor)).toEqual([{code:"main",name:"Main"},{code:"north",name:"North"}]);
    expect(mockSpaces.mock.calls[0][0].where).toEqual({ready:true,grants:{some:{userId:"user1"}}});
  });
  it("does not list the directory during preview, for local users, or for assigned-only access",async()=>{
    expect(canSwitch(user("ADMIN"))).toBe(true);
    expect(await choices({...user("ADMIN"),isViewAsPreview:true})).toEqual([]);
    expect(await choices({...user("ADMIN"),home:"north",company:"north"})).toEqual([]);
    expect(await choices(user("EMPLOYEE"))).toEqual([]);
    const viewer=user("SALES_HEAD");
    viewer.matrix.crm.accessLevel="VIEW";
    expect(canSwitch(viewer)).toBe(false);
  });
});
describe("commission statements",()=>{
  it("rounds once to paise using the recorded percentage",()=>{
    expect(commissionAmount("1500",new Prisma.Decimal(5)).toFixed(2)).toBe("75.00");
    expect(commissionAmount("10.05",new Prisma.Decimal(10)).toFixed(2)).toBe("1.01");
    expect(statementHash("a")).not.toEqual(statementHash("b"));
  });
  it("distinguishes external settlement and payroll attachment from actual payment",async()=>{
    const base={basis:new Prisma.Decimal(100),amount:new Prisma.Decimal(5),rate:new Prisma.Decimal(5)};
    const findMany=vi.fn().mockResolvedValue([{...base},{...base,paidAt:new Date()},
      ...["a","b","c","d"].map(incentiveId=>({...base,incentiveId}))]);
    const db={commissionEntry:{findMany},incentiveBonusEntry:{findMany:async()=>[
      {id:"a",payrollItem:null},{id:"b",payrollItem:{paidAt:null}},{id:"c",payrollItem:{paidAt:new Date()}},{id:"d",payrollItem:{paidAt:null,isHeld:true}}
    ]}} as unknown as Parameters<typeof statements>[0];
    const rows=await statements(db,{personId:"one"});
    expect(findMany.mock.calls[0][0].where).toEqual({personId:"one"});
    expect(rows.map(r=>r.status)).toEqual(["Payment due","Paid","Queued for payroll","In payroll","Paid","On hold"]);
  });
});

it("blocks stale regular payroll without blocking other cycles", async () => {
  const findFirst = vi.fn().mockResolvedValueOnce({id:"queued"}).mockResolvedValue(null);
  const tx = {incentiveBonusEntry:{findFirst}} as unknown as Prisma.TransactionClient;
  const run = {year:2026,month:12,cycleKey:"REGULAR"};
  await checkCommissionQueue(tx,{...run,cycleKey:"BONUS-1"});
  expect(findFirst).not.toHaveBeenCalled();
  await expect(checkCommissionQueue(tx,run)).rejects.toThrow("still queued");
  expect(findFirst.mock.calls[0][0].where).toEqual({
    year:2026,month:12,sourceType:"COMMISSION",status:"APPROVED",payrollItemId:null,
  });
  await expect(checkCommissionQueue(tx,run)).resolves.toBeUndefined();
});
