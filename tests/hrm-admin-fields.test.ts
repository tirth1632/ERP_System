import { it, expect } from "vitest";
import { adminEditSchema, validateMinutes, istInput, punchInstant, istDayRange, validateTimes } from "@/modules/hrm/attendance/admin-fields";

const day = new Date("2026-12-26");
it("limits map punches to exactly one IST calendar date", () => {
  const { gte, lt } = istDayRange(day);
  expect(gte.toISOString()).toBe("2026-12-25T18:30:00.000Z");
  expect(lt.toISOString()).toBe("2026-12-26T18:30:00.000Z");
});
it("preserves original precision when the admin edits remarks", () => {
  const time = "2026-12-26T04:00:42.555Z";
  expect(istInput(time)).toBe("2026-12-26T09:30");
  expect(punchInstant(istInput(time), time)).toBe(time);
  expect(punchInstant("2026-12-26T09:31", time)).toBe("2026-12-26T04:01:00.000Z");
  expect(punchInstant("",time)).toBeNull();
});
it("allows overnight shifts and rejects invalid check-in or checkout order", () => {
  const start = new Date("2026-12-26T22:00:00+05:30");
  const end = new Date("2026-12-27T06:00:00+05:30");
  expect(validateTimes(day,start,end)).toBeNull();
  expect(validateTimes(day,start,start)).toBeTruthy();
  expect(validateTimes(day,end,null)).toBeTruthy();
  expect(validateTimes(day,null,end)).toBeTruthy();
  expect(validateTimes(day,start,new Date(+start+86400001))).toBeTruthy();
});
it("checks status, audit reason, timestamps and numeric bounds", () => {
  const valid = { attendanceRecordId:"x", status:"WEEKLY_OFF", editReason:"Roster correction" };
  expect(adminEditSchema.safeParse(valid).success).toBe(true);
  for(const fields of [{status:"WRONG"},{editReason:"   "},{checkInAt:"bad"},{workMinutes:-1},{overtimeMinutes:1441},{workMinutes:1.5}]) {
    expect(adminEditSchema.safeParse({...valid,...fields}).success).toBe(false);
  }
});

it("counts OT inside work minutes and allows unpaid breaks", () => {
  const start = new Date("2026-12-26T04:00:00Z");
  const end = new Date("2026-12-26T12:30:00Z");
  expect(validateMinutes(480, 0, start, end)).toBeNull();
  expect(validateMinutes(510, 30, start, end)).toBeNull();
  expect(validateMinutes(511, 30, start, end)).toBeTruthy();
  expect(validateMinutes(60, 65, null, null)).toBeTruthy();
});
