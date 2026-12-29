import { AttendanceStatus } from "@prisma/client";
import { z } from "zod";

const IST = 330 * 60_000;

export function istInput(instant: string | null) {
  return instant ? new Date(Date.parse(instant) + IST).toISOString().slice(0, 16) : "";
}

export function punchInstant(input: string, original: string | null) {
  if (input === istInput(original)) return original;
  return input ? new Date(input + ":00+05:30").toISOString() : null;
}

export function istDayRange(date: Date) {
  const start = date.getTime() - IST;
  return { gte: new Date(start), lt: new Date(start + 86400000) };
}

export const adminEditSchema = z.object({
  attendanceRecordId: z.string().min(1),
  updatedAt: z.string().datetime().optional(),
  status: z.nativeEnum(AttendanceStatus),
  checkInAt: z.string().datetime({ offset: true }).nullable().optional(),
  checkOutAt: z.string().datetime({ offset: true }).nullable().optional(),
  workMinutes: z.number().int().min(0).max(1440).optional(),
  overtimeMinutes: z.number().int().min(0).max(1440).optional(),
  remarks: z.string().max(500).optional().nullable(),
  editReason: z.string().trim().min(3, "Enter an audit reason of at least three characters").max(500),
});

export function validateTimes(day: Date, start: Date | null, end: Date | null) {
  const range = istDayRange(day);
  if (start && (start < range.gte || start >= range.lt)) return "Check-in must fall on the attendance date in IST";
  if (end && !start) return "A check-out requires a check-in";
  if (start && end && end <= start) return "Check-out must follow check-in";
  if (start && end && +end - +start > 86400000) return "A shift cannot exceed 24 hours";
  return null;
}

export function validateMinutes(work: number, overtime: number, start: Date | null, end: Date | null) {
  if (overtime > work) return "OT minutes cannot exceed total work minutes";
  if (start && end && work > Math.ceil((+end - +start) / 60000)) {
    return "Work minutes cannot exceed elapsed time between check-in and check-out";
  }
  return null;
}
