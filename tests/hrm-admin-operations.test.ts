import { beforeEach, expect, it, vi } from "vitest";
import { createEmployeeSchema } from "@/modules/hrm/validators/employee";
import { GET, PATCH } from "@/app/api/hrm/attendance/overtime/route";

const test = vi.hoisted(() => ({
  admin:true, list:vi.fn(), find:vi.fn(), locked:vi.fn(), update:vi.fn(), flags:vi.fn(),
}));
vi.mock("@/lib/audit", () => ({logAudit:vi.fn()}));
vi.mock("@/modules/hrm/rbac", () => ({
  isHrAdmin:()=>test.admin, isManagerOrHr:()=>true, canAccessEmployeeById:()=>true,
  employeeScopeWhere:()=>({deletedAt:null}), requireHrmActor:()=>({actor:{user:{id:"admin"},employeeId:"self"}}),
}));
vi.mock("@/lib/prisma", () => ({prisma:{
  attendanceRecord:{findMany:test.list,findUnique:test.find},
  payrollRun:{findFirst:test.locked},
  $transaction:(callback:(tx:unknown)=>unknown)=>callback({
    attendanceRecord:{update:test.update}, attendanceFlag:{updateMany:test.flags},
  }),
}}));
const base = {id:"record",employeeId:"staff",employee:{hrmRole:"EMPLOYEE"},date:new Date("2026-12-01"),
  updatedAt:new Date("2026-12-02"), overtimeMinutes:75, overtimeApproved:false};
const decision = (choice:string) => PATCH(new Request("http://localhost/",{method:"PATCH",
  body:JSON.stringify({attendanceRecordId:"record",decision:choice,updatedAt:base.updatedAt})}));
beforeEach(()=>{
  vi.clearAllMocks();
  test.admin=true;
  test.find.mockResolvedValue(base);
  test.locked.mockResolvedValue(null);
  test.update.mockResolvedValue(base);
});
it("does not offer self-review or manager-to-manager review",async()=>{
  test.admin=false;
  test.list.mockResolvedValue([{...base,employeeId:"self"},{...base,employee:{hrmRole:"MANAGER"}},base]);
  const result=await (await GET(new Request("http://localhost/"))).json();
  expect(result.requests.map((r:{canReview:boolean})=>r.canReview)).toEqual([false,false,true]);
});
it("rejects self-approval and locked payroll changes",async()=>{
  test.find.mockResolvedValueOnce({...base,employeeId:"self"});
  expect((await decision("APPROVE")).status).toBe(403);
  test.locked.mockResolvedValue({id:"locked"});
  expect((await decision("REJECT")).status).toBe(409);
  expect(test.update).not.toHaveBeenCalled();
});
it("retains rejected overtime minutes and checks the reviewed version",async()=>{
  expect((await decision("REJECT")).ok).toBe(true);
  expect(test.update.mock.calls[0][0].where.updatedAt).toEqual(base.updatedAt);
  expect(test.update.mock.calls[0][0].data).not.toHaveProperty("overtimeMinutes");
  expect(test.update.mock.calls[0][0].data.overtimeRejectedAt).toBeInstanceOf(Date);
});
it("does not approve an edited request using the old review",async()=>{
  test.update.mockRejectedValueOnce({code:"P2025"});
  expect((await decision("APPROVE")).status).toBe(409);
  expect(test.flags).not.toHaveBeenCalled();
});
it("requires explicit salary and validates employee dates",()=>{
  const person={firstName:"Test",lastName:"Person",email:"test@example.com",phone:"0123456789",
    departmentId:"d",designation:"Manager",shiftId:"s",workLocationId:"w",joiningDate:"2026-01-01"};
  expect(createEmployeeSchema.safeParse(person).success).toBe(false);
  expect(createEmployeeSchema.safeParse({...person,basicSalary:12000}).success).toBe(true);
  expect(createEmployeeSchema.safeParse({...person,basicSalary:12000,dateOfBirth:"2026-02-01"}).success).toBe(false);
});
