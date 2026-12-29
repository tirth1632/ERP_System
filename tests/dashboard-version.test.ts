import { afterEach, expect, it, vi } from "vitest";
import { dashboardVersion } from "@/lib/dashboard-version";
import { getDefaultMatrixForRole } from "@/lib/rbac-matrix";
import type { SessionUser } from "@/lib/rbac";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: query } }));

afterEach(() => { vi.useRealTimers(); });

it("shares counters, skips inaccessible CRM changes and detects edits and deletions", async () => {
  vi.useFakeTimers();
  const matrix = getDefaultMatrixForRole("EMPLOYEE");
  matrix.crm.accessLevel = "NONE";
  const viewer = { id: "me", roleCode: "EMPLOYEE", matrix } as SessionUser;
  const rows = (crm: number, attendance: number) => [
    { name: "Lead", writes: BigInt(crm) }, { name: "AttendanceRecord", writes: BigInt(attendance) },
  ];
  query.mockResolvedValueOnce(rows(1, 1)).mockResolvedValueOnce(rows(2, 1))
    .mockResolvedValueOnce(rows(2, 2)).mockResolvedValueOnce(rows(2, 3));
  const initial = await dashboardVersion(viewer);
  expect(initial).toMatch(/^[a-f0-9]{64}$/);
  expect(await dashboardVersion(viewer)).toBe(initial);
  expect(query).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(2500);
  expect(await dashboardVersion(viewer)).toBe(initial);
  vi.advanceTimersByTime(2500);
  const edited = await dashboardVersion(viewer);
  expect(edited).not.toBe(initial);
  vi.advanceTimersByTime(2500);
  expect(await dashboardVersion(viewer)).not.toBe(edited);
});
