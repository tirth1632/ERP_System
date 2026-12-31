import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/companies/route";
import { choices } from "@/lib/company-access";
import { getDefaultMatrixForRole } from "@/lib/rbac-matrix";
import type { SessionUser } from "@/lib/rbac";

const api = vi.hoisted(() => ({
  current: vi.fn(), identity: vi.fn(), audit: vi.fn(), grant: vi.fn(), spaces: vi.fn(),
  homePermission: vi.fn(), linkedPermission: vi.fn(), account: vi.fn(), update: vi.fn(),
  db: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ switchIdentity: api.identity }));
vi.mock("@/lib/rbac", () => ({ getCurrentUser: api.current }));
vi.mock("@/lib/audit", () => ({ logAudit: api.audit }));
vi.mock("@/lib/prisma", () => ({
  primary: {
    companyGrant: { findUnique: api.grant },
    companySpace: { findMany: api.spaces },
    companyProfile: { findUnique: async () => ({ companyName: "Home" }) },
    modulePermission: { findFirst: api.homePermission },
  },
  companyDb: api.db,
}));

function editor(company = "main") {
  const matrix = getDefaultMatrixForRole("EMPLOYEE");
  matrix.crm.accessLevel = "EDIT";
  return { id: "editor", company, home: "main", matrix,
    roleCode: company === "main" ? "SALES" : "COMPANY_CRM" } as SessionUser;
}
const linked = { id: "editor", roleCode: "COMPANY_CRM", isActive: true, sessionVersion: 3 };
const post = (body: object) => POST(new Request("https://portal.test/api/companies", {
  method: "POST", body: JSON.stringify(body),
}));
const switchTo = (code: string) => post({ action: "switch", code });

beforeEach(() => {
  vi.resetAllMocks();
  api.current.mockResolvedValue(editor());
  api.identity.mockImplementation(async company => ({ user: { company } }));
  api.grant.mockResolvedValue({ company: "north" });
  api.spaces.mockResolvedValue([{code: "north", name: "North"}]);
  api.homePermission.mockResolvedValue({ roleCode: "SALES" });
  api.linkedPermission.mockResolvedValue({ roleCode: "COMPANY_CRM" });
  api.account.mockResolvedValue(linked);
  api.db.mockReturnValue({
    user: { findUnique: api.account, update: api.update },
    modulePermission: { findFirst: api.linkedPermission },
  });
});

it("uses only the signed-in editor's ready grant, even from another linked company", async () => {
  api.current.mockResolvedValue(editor("south"));
  expect((await post({ action: "switch", code: " NORTH ", userId: "other" })).status).toBe(200);
  expect(api.grant).toHaveBeenCalledWith(expect.objectContaining({
    where: { company_userId: { company: "north", userId: "editor" }, space: { ready: true } },
  }));
  expect(api.account).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "editor" } }));
  expect(api.identity).toHaveBeenCalledWith("north", linked);
});

it("can return to the authenticated home without an extra grant", async () => {
  api.current.mockResolvedValue(editor("north"));
  api.account.mockResolvedValue({ ...linked, roleCode: "SALES" });
  expect((await switchTo("main")).status).toBe(200);
  expect(api.grant).not.toHaveBeenCalled();
  expect(api.db).toHaveBeenCalledWith("main");
});

it("rechecks a revoked assignment without opening the requested database", async () => {
  expect((await choices(editor())).map(s => s.code)).toEqual(["main", "north"]);
  api.db.mockClear();
  api.grant.mockResolvedValue(null);
  expect((await switchTo("north")).status).toBe(403);
  expect(api.db).not.toHaveBeenCalled();
  expect(api.identity).not.toHaveBeenCalled();
  expect(api.update).not.toHaveBeenCalled();
});

it.each([
  ["missing", null], ["inactive", { ...linked, isActive: false }],
  ["locked", { ...linked, lockedUntil: new Date(Date.now() + 60000) }],
  ["password reset", { ...linked, mustChangePassword: true }],
  ["exited", { ...linked, employee: { status: "EXITED", exitDate: null } }],
  ["old administrator", { ...linked, roleCode: "ADMIN" }],
])("hides and rejects a %s linked account", async (_, target) => {
  api.account.mockResolvedValue(target);
  expect((await choices(editor())).map(s => s.code)).toEqual(["main"]);
  expect((await switchTo("north")).status).toBe(403);
  expect(api.identity).not.toHaveBeenCalled();
});

it("denies lost edit permission on either side even with a cached EDIT matrix", async () => {
  api.homePermission.mockResolvedValueOnce(null);
  expect((await switchTo("north")).status).toBe(403);
  api.linkedPermission.mockResolvedValue(null);
  expect((await switchTo("north")).status).toBe(403);
  expect(api.identity).not.toHaveBeenCalled();
});

it("does not grant company management or switching from preview or a local login", async () => {
  expect((await GET()).status).toBe(403);
  for (const action of ["create", "grant", "revoke"]) {
    expect((await post({ action, code: "north", name: "North", userId: "other" })).status).toBe(403);
  }
  for (const change of [{ isViewAsPreview: true }, { mustChangePassword: true }, { home: "south" }]) {
    api.current.mockResolvedValue({ ...editor("south"), ...change });
    expect((await switchTo("north")).status).toBe(403);
  }
  expect(api.db).not.toHaveBeenCalled();
});

it("does not record a successful switch if the session update failed", async () => {
  api.identity.mockResolvedValue(null);
  expect((await switchTo("north")).status).toBe(403);
  expect(api.audit).not.toHaveBeenCalled();
});
