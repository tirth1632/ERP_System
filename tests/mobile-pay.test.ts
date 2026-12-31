import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/hrm/my-pay/route";
import { POST } from "@/app/api/statement/route";

const api = vi.hoisted(() => ({
  actor: vi.fn(), login: vi.fn(), viewer: vi.fn(), link: vi.fn(), slips: vi.fn(), statements: vi.fn(),
  company: vi.fn(), person: vi.fn(),
}));
vi.mock("@/modules/hrm/rbac", () => ({ requireHrmActor: api.actor }));
vi.mock("@/lib/auth", () => ({ auth: api.login }));
vi.mock("@/lib/rbac", () => ({ getCurrentUser: api.viewer, isAdminRole: (u: {roleCode:string}) => u.roleCode === "ADMIN" }));
vi.mock("@/lib/prisma", () => ({
  prisma: { employee: {findFirst:api.link}, payrollItem: {findMany:api.slips} },
  companyDb: api.company,
}));
vi.mock("@/lib/commission", () => ({ statements: api.statements, statementHash: () => "hash" }));

beforeEach(() => {
  vi.resetAllMocks();
  api.actor.mockResolvedValue({ actor: { user: {id:"login"}, employeeId:"staff" } });
  api.link.mockResolvedValue({id:"staff"});
  api.slips.mockResolvedValue([]);
  api.statements.mockResolvedValue([]);
});

it("limits mobile pay to released payslips and commissions linked to the current employee", async () => {
  api.slips.mockResolvedValue([{id:"held",isHeld:true,paidAt:null}]);
  api.statements.mockResolvedValue([{id:"entry",personId:"private",reference:"sale"}]);
  const res = await GET();
  expect(res.headers.get("Cache-Control")).toContain("no-store");
  expect(api.link.mock.calls[0][0].where).toMatchObject({id:"staff",userId:"login",deletedAt:null,status:{not:"EXITED"}});
  expect(api.slips.mock.calls[0][0].where).toEqual({
    employeeId:"staff",payrollRun:{status:{in:["APPROVED","LOCKED","PAID"]}},
  });
  expect(api.statements.mock.calls[0][1]).toEqual({person:{employeeId:"staff"}});
  expect(await res.json()).toEqual({slips:[{id:"held",status:"On hold"}],commissions:[{id:"entry",reference:"sale"}]});
});

it("rejects preview, missing employee and inactive employee sessions before reading pay", async () => {
  api.actor.mockResolvedValueOnce({actor:{user:{isViewAsPreview:true},employeeId:"staff"}})
    .mockResolvedValueOnce({actor:{user:{},employeeId:null}});
  api.link.mockResolvedValue(null);
  for (let i=0;i<3;i++) expect((await GET()).status).toBe(403);
  expect(api.statements).not.toHaveBeenCalled();
  expect(api.slips).not.toHaveBeenCalled();
});

const view = () => POST(new Request("http://localhost/api/statement", {
  method:"POST", body:JSON.stringify({code:"main."+"a".repeat(64)}),
}));

it("does not open a different company from a statement code while signed in", async () => {
  api.login.mockResolvedValue({user:{id:"admin"}});
  api.viewer.mockResolvedValue({company:"branch",roleCode:"ADMIN"});
  expect((await view()).status).toBe(403);
  expect(api.company).not.toHaveBeenCalled();
});

it("keeps external statements separate from signed-in employee accounts", async () => {
  api.company.mockReturnValue({
    commissionPerson:{findUnique:api.person},
    companyProfile:{findUniqueOrThrow:async()=>({companyName:"Main"})},
  });
  api.person.mockResolvedValue({id:"agent",name:"Agent",employeeId:null});
  api.login.mockResolvedValue({user:{id:"login"}});
  api.viewer.mockResolvedValue({company:"main",roleCode:"EMPLOYEE",employeeId:"staff"});
  expect((await view()).status).toBe(403);
  api.login.mockResolvedValue(null);
  expect((await view()).status).toBe(200);
  expect(api.statements).toHaveBeenCalledTimes(1);
  expect(api.statements.mock.calls[0][1]).toEqual({personId:"agent"});
});
