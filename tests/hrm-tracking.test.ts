import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/hrm/attendance/tracking/route";

const mocks = vi.hoisted(() => ({
  employees: vi.fn(), session: vi.fn(), plan: vi.fn(), create: vi.fn(), admin: false, preview: false,
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  employee: { findMany: mocks.employees },
  attendanceRecord: { findFirst: mocks.session },
  overtimePlan: { findFirst: mocks.plan },
  employeeLocationTrack: { create: mocks.create },
}}));
vi.mock("@/lib/rbac", () => ({ isAdminRole: () => mocks.admin }));
vi.mock("@/modules/hrm/rbac", () => ({ requireHrmActor: () => ({
  actor: { employeeId: "staff", user: { id: "me", isViewAsPreview: mocks.preview } },
}) }));
const ping = () => POST(new Request("http://localhost/", {
  method: "POST", body: JSON.stringify({ latitude: 23, longitude: 72 }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin = mocks.preview = false;
});
it("denies non-admin access to team locations", async () => {
  expect((await GET(new Request("http://localhost/"))).status).toBe(403);
});
it("rejects an Android update from a previous shift", async () => {
  mocks.session.mockResolvedValueOnce({ id: "new", checkInAt: new Date() });
  const response = await POST(new Request("http://localhost/", {
    method: "POST", body: JSON.stringify({ latitude: 23, longitude: 72, sessionId: "old" }),
  }));
  expect(response.status).toBe(403);
  expect(mocks.create).not.toHaveBeenCalled();
});
it("ends sharing at overnight shift end unless approved overtime covers the time", async () => {
  vi.useFakeTimers();
  try {
    const date = new Date("2026-12-26T00:00:00Z");
    const shift = { id: "night", checkInAt: new Date("2026-12-26T16:30:00Z"), date,
      shift: { startTime: "22:00", endTime: "06:00" } };
    const check = async (time: string) => {
      vi.setSystemTime(new Date("2026-12-27T" + time + ":00Z"));
      mocks.session.mockResolvedValueOnce(shift);
      return (await GET(new Request("http://localhost/?session=1"))).json();
    };
    expect(await check("00:29")).toMatchObject({ active: true, sessionId: "night" });
    expect(await check("00:30")).toMatchObject({ active: false });
    expect(mocks.plan.mock.calls[0][0].where).toEqual({ date, status: "APPROVED", employeeId: "staff" });
    mocks.plan.mockResolvedValueOnce({ minutes: 30 }).mockResolvedValueOnce({ minutes: 30 });
    expect(await check("00:59")).toMatchObject({ active: true });
    expect(await check("01:00")).toMatchObject({ active: false });
  } finally { vi.useRealTimers(); }
});
it("blocks location writes without an open shift, consent and employee opt-in", async () => {
  expect((await ping()).status).toBe(403);
  expect(mocks.session.mock.calls[0][0].where).toMatchObject({
    employeeId: "staff", checkOutAt: null, checkInAt: { gte: expect.any(Date), lte: expect.any(Date) },
    employee: { userId: "me", dpdpConsentGiven: true, trackingEnabled: true, deletedAt: null },
  });
  expect(mocks.create).not.toHaveBeenCalled();
});
it("never starts or writes a tracking session during preview", async () => {
  mocks.preview = true;
  expect(await (await GET(new Request("http://localhost/?session=1"))).json()).toEqual({ active: false, started: null });
  expect((await ping()).status).toBe(403);
  expect(mocks.session).not.toHaveBeenCalled();
});
it("rejects invalid calendar dates before loading employees", async () => {
  mocks.admin = true;
  expect((await GET(new Request("http://localhost/?date=2026-02-30"))).status).toBe(400);
});

it("does not keep increasing an incomplete historical shift", async () => {
  mocks.admin = true;
  mocks.employees.mockResolvedValueOnce([{ id: "staff", locationTracks: [],
    attendanceRecords: [{checkInAt: new Date("2021-01-01T05:30:00Z"), checkOutAt: null}] }]);
  const result = await (await GET(new Request("http://localhost/?date=2021-01-01"))).json();
  expect(result.employees[0]).toMatchObject({minutes:null, liveStatus:"OFFLINE"});
});
