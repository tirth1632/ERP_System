import {
  AttendanceFlagStatus,
  AttendanceStatus,
  ApprovalStatus,
  DocumentCategory,
  EmployeeGroup,
  EmployeeStatus,
  EmploymentEventType,
  EmploymentType,
  ExpenseCategory,
  ExpenseStatus,
  FaceEnrollmentStatus,
  FlagGroup,
  FlagSeverity,
  FlagStatus,
  HrmRole,
  LeaveType,
  PayrollRunStatus,
  Prisma,
  PrismaClient,
  PunchType,
  RegularizationRequestType,
  ShiftType,
  WorkLocationType,
} from "@prisma/client";
import {
  DEFAULT_CATEGORY_RULES,
  DEFAULT_CITY_TIER_RATES,
  DEFAULT_VEHICLE_RATES,
} from "../src/modules/hrm/expenses/calculations";
import { getDefaultRuleConfigs } from "../src/modules/hrm/attendance/flags";
import {
  DEFAULT_DPDP_POLICY_TEXT,
  DEFAULT_DPDP_POLICY_VERSION,
} from "../src/modules/hrm/services/face.service";
import { DEFAULT_LEAVE_POLICIES } from "../src/modules/hrm/services/leave.service";
import {
  calculateMonthlyQuotaAllocation,
  getLeaveMonthBounds,
  getLeaveMonthKeyForDate,
  getPrevLeaveMonthKey,
} from "../src/modules/hrm/leave/rules";
import { DEFAULT_SALARY_TEMPLATES } from "../src/modules/hrm/services/payroll.service";
import {
  calculateEsiContribution,
  calculateLoanDeductionForRun,
  calculateMonthlyPayableDays,
  calculateOvertimePay,
  calculatePfContribution,
  calculateProfessionalTax,
  calculateSalarySplitFromGross,
  DEFAULT_GUJARAT_PT_SLABS,
  DEFAULT_STANDARD_PAYROLL_RULES,
  resolvePfWageForPeriod,
  roundTwo,
} from "../src/modules/hrm/payroll/calculations";

function dateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

function addDays(base: Date, days: number): Date {
  const copy = new Date(base);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export async function seedHrm(prisma: PrismaClient) {
  console.log("Seeding HRM module (25 employees + 1 month of demo data)...");

  // 1. Departments
  const deptSpecs = [
    { name: "Plant & Production", code: "PLT" },
    { name: "Sales & Marketing", code: "SLS" },
    { name: "Accounts & Finance", code: "ACC" },
    { name: "Field Technical & Dispatch", code: "FLD" },
  ];
  const deptMap = new Map<string, string>();
  for (const d of deptSpecs) {
    const dept = await prisma.department.upsert({
      where: { code: d.code },
      update: {},
      create: d,
    });
    deptMap.set(d.code, dept.id);
  }

  // 2. Work Locations
  const locSpecs = [
    {
      name: "Ahmedabad Corporate Office",
      code: "HQ-AHD",
      type: WorkLocationType.OFFICE,
      address: "Thakkarbapanagar Cross Road, Ahmedabad",
      city: "Ahmedabad",
      state: "Gujarat",
      latitude: 23.0225,
      longitude: 72.5714,
      radiusMeters: 200,
      selfieRequired: false,
    },
    {
      name: "Thakkarbapanagar Manufacturing Plant",
      code: "PLT-TBN",
      type: WorkLocationType.PLANT,
      address: "216/2/2, Near Shree Ram Park, Thakkarbapanagar",
      city: "Ahmedabad",
      state: "Gujarat",
      latitude: 23.0468,
      longitude: 72.6427,
      radiusMeters: 250,
      selfieRequired: true,
    },
    {
      name: "Naroda Central Godown",
      code: "GDN-NRD",
      type: WorkLocationType.GODOWN,
      address: "GIDC Phase III, Naroda, Ahmedabad",
      city: "Ahmedabad",
      state: "Gujarat",
      latitude: 23.0772,
      longitude: 72.6596,
      radiusMeters: 200,
      selfieRequired: false,
    },
  ];
  const locMap = new Map<string, string>();
  for (const l of locSpecs) {
    const loc = await prisma.workLocation.upsert({
      where: { code: l.code },
      update: {},
      create: l,
    });
    locMap.set(l.code, loc.id);
  }

  // 3. Shifts
  const shiftSpecs = [
    {
      name: "General Office Shift",
      code: "GEN",
      type: ShiftType.GENERAL,
      startTime: "09:30",
      endTime: "18:30",
      graceMinutes: 15,
      halfDayHours: 4.5,
      fullDayHours: 8.5,
      weeklyOffDays: [0],
      secondFourthSatOff: true,
      overtimeEligible: false,
      overtimeMultiplier: 1.0,
    },
    {
      name: "Morning Plant Shift",
      code: "MRN",
      type: ShiftType.MORNING,
      startTime: "07:00",
      endTime: "15:30",
      graceMinutes: 10,
      halfDayHours: 4.0,
      fullDayHours: 8.0,
      weeklyOffDays: [0],
      secondFourthSatOff: false,
      overtimeEligible: true,
      overtimeMultiplier: 2.0,
    },
    {
      name: "Night Plant Shift",
      code: "NGT",
      type: ShiftType.NIGHT,
      startTime: "22:00",
      endTime: "06:30",
      graceMinutes: 10,
      halfDayHours: 4.0,
      fullDayHours: 8.0,
      weeklyOffDays: [0],
      secondFourthSatOff: false,
      overtimeEligible: true,
      overtimeMultiplier: 2.0,
    },
  ];
  const shiftMap = new Map<string, string>();
  for (const s of shiftSpecs) {
    const shift = await prisma.shift.upsert({
      where: { code: s.code },
      update: {},
      create: s,
    });
    shiftMap.set(s.code, shift.id);
  }

  // 4. Payroll Statutory Config & Gujarat PT Slabs
  await prisma.payrollSettings.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      effectiveFrom: new Date("2026-04-01"),
      pfEstablishmentCode: "GJ/AHD/0048291",
      pfWageCeiling: 15000,
      pfEmployeePercent: 12,
      pfEmployerPercent: 12,
      pfComputeOnFullBasic: false,
      esiCode: "37000482910000999",
      esiWageCeiling: 21000,
      esiEmployeePercent: 0.75,
      esiEmployerPercent: 3.25,
      ptState: "Gujarat",
    },
  });

  const existingPt = await prisma.professionalTaxSlab.count();
  if (existingPt === 0) {
    await prisma.professionalTaxSlab.createMany({
      data: [
        { state: "Gujarat", minGross: 0, maxGross: 12000, monthlyTax: 0, effectiveFrom: new Date("2026-04-01") },
        { state: "Gujarat", minGross: 12001, maxGross: null, monthlyTax: 200, effectiveFrom: new Date("2026-04-01") },
      ],
    });
  }

  // 5. Leave Policies (FY Apr-Mar) & Global Leave Settings
  for (const lp of DEFAULT_LEAVE_POLICIES) {
    await prisma.leavePolicy.upsert({
      where: { code: lp.code },
      update: {},
      create: {
        code: lp.code,
        leaveType: lp.leaveType,
        name: lp.name,
        description: lp.description,
        isCustom: false,
        colorHex: lp.colorHex,
        yearlyQuota: lp.yearlyQuota,
        accrualMode: lp.accrualMode,
        accrualPerMonth: lp.accrualPerMonth,
        carryForwardMax: lp.carryForwardMax,
        encashmentAllowed: lp.encashmentAllowed,
        encashmentMax: lp.encashmentMax,
        maxConsecutiveDays: lp.maxConsecutiveDays,
        minNoticeDays: lp.minNoticeDays,
        allowHalfDay: lp.allowHalfDay,
        isPaid: lp.isPaid,
        requiresDocument: lp.requiresDocument,
        documentRequiredAfterDays: lp.documentRequiredAfterDays,
        countSandwichDays: lp.countSandwichDays,
        allowProbation: lp.allowProbation,
        applicableGender: lp.applicableGender,
        proRataEnabled: lp.proRataEnabled,
        effectiveFrom: new Date("2026-04-01"),
      },
    });
  }
  await prisma.leaveSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });

  // 5b. Attendance Settings
  await prisma.attendanceSettings.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      faceMatchThreshold: 0.45,
      maxFaceRetries: 3,
      selfieRetentionDays: 90,
      maxGpsAccuracyMeters: 150,
      maxTravelSpeedKmh: 120,
      dpdpPolicyVersion: DEFAULT_DPDP_POLICY_VERSION,
      dpdpPolicyText: DEFAULT_DPDP_POLICY_TEXT,
    },
  });

  // 6. Seed 25 Employees if not yet seeded
  const existingEmployees = await prisma.employee.count();
  if (existingEmployees > 0) {
    // Ensure today's demo attendance exists if date rolled over
    const todayCheck = dateOnly(new Date());
    const todayAttCount = await prisma.attendanceRecord.count({
      where: { date: todayCheck },
    });
    if (todayAttCount === 0 && todayCheck.getUTCDay() !== 0) {
      const emps = await prisma.employee.findMany({
        where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
        select: { id: true, empGroup: true, status: true, shiftId: true },
        orderBy: { empCode: "asc" },
      });
      await prisma.attendanceRecord.createMany({
        data: emps.map((emp, idx) => {
          let status: AttendanceStatus = AttendanceStatus.PRESENT;
          if (emp.status === EmployeeStatus.ON_LEAVE) status = AttendanceStatus.ON_LEAVE;
          else if (emp.empGroup === EmployeeGroup.FIELD && idx % 3 === 0)
            status = AttendanceStatus.FIELD_VISIT;
          else if (idx === 14) status = AttendanceStatus.ABSENT;
          else if (idx % 11 === 0) status = AttendanceStatus.LATE;
          const hasCheckIn =
            status !== AttendanceStatus.ON_LEAVE && status !== AttendanceStatus.ABSENT;
          return {
            employeeId: emp.id,
            date: todayCheck,
            shiftId: emp.shiftId,
            status,
            checkInAt: hasCheckIn ? new Date(todayCheck.getTime() + 4 * 3600000) : null,
            checkOutAt: hasCheckIn ? new Date(todayCheck.getTime() + 12.5 * 3600000) : null,
            checkInLat: hasCheckIn ? 23.0468 : null,
            checkInLng: hasCheckIn ? 72.6427 : null,
            checkInAddress: hasCheckIn ? "Ahmedabad, Gujarat" : null,
            checkInOutsideGeofence: idx === 8,
            checkInDistanceMeters: idx === 8 ? 420 : hasCheckIn ? 45 : null,
            workMinutes: hasCheckIn ? 480 : 0,
          };
        }),
        skipDuplicates: true,
      });
    }

    // Backfill Phase 2 demo punches, flagged records, and face statuses if none exist yet
    const existingPunches = await prisma.attendancePunch.count();
    if (existingPunches === 0) {
      await prisma.employee.updateMany({
        where: { empCode: { in: ["JI-EMP-012", "JI-EMP-015"] } },
        data: { faceStatus: FaceEnrollmentStatus.NOT_ENROLLED },
      });
      await prisma.employee.updateMany({
        where: { empCode: { notIn: ["JI-EMP-012", "JI-EMP-015", "JI-EMP-025"] } },
        data: { faceStatus: FaceEnrollmentStatus.ENROLLED, faceEnrolledAt: new Date() },
      });
      await prisma.employee.updateMany({
        where: { empCode: "JI-EMP-023" },
        data: { faceStatus: FaceEnrollmentStatus.REENROLL_PENDING },
      });

      const emp002 = await prisma.employee.findUnique({ where: { empCode: "JI-EMP-002" } });
      const emp003 = await prisma.employee.findUnique({ where: { empCode: "JI-EMP-003" } });
      const emp009 = await prisma.employee.findUnique({ where: { empCode: "JI-EMP-009" } });
      const emp010 = await prisma.employee.findUnique({ where: { empCode: "JI-EMP-010" } });
      const emp023 = await prisma.employee.findUnique({ where: { empCode: "JI-EMP-023" } });

      if (emp023) {
        await prisma.faceReenrollRequest.create({
          data: {
            employeeId: emp023.id,
            reason: "Changed spectacles and lighting setup at Naroda Godown",
            status: ApprovalStatus.PENDING,
          },
        });
      }

      const todayRecords = await prisma.attendanceRecord.findMany({
        where: { date: todayCheck },
        select: { id: true, employeeId: true },
      });
      const recByEmp = new Map(todayRecords.map((r) => [r.employeeId, r.id]));
      const now = new Date();

      const demoPunches = [];
      if (emp002) {
        demoPunches.push({
          employeeId: emp002.id,
          attendanceRecordId: recByEmp.get(emp002.id) ?? null,
          punchType: PunchType.CHECK_IN,
          serverTimestamp: new Date(now.getTime() - 4 * 3600000),
          latitude: 23.0226,
          longitude: 72.5715,
          gpsAccuracyMeters: 18,
          address: "Thakkarbapanagar Cross Road, Ahmedabad, Gujarat",
          matchedLocationName: "Ahmedabad Corporate Office",
          matchedDistanceMeters: 16,
          outsideGeofence: false,
          faceMatchScore: 0.78,
          livenessPassed: true,
          deviceInfo: "Chrome Mobile / Android",
          isFlagged: false,
        });
      }
      if (emp003) {
        demoPunches.push({
          employeeId: emp003.id,
          attendanceRecordId: recByEmp.get(emp003.id) ?? null,
          punchType: PunchType.FIELD_VISIT_START,
          serverTimestamp: new Date(now.getTime() - 3 * 3600000),
          latitude: 23.0355,
          longitude: 72.5462,
          gpsAccuracyMeters: 24,
          address: "Navrangpura, Ahmedabad, Gujarat",
          matchedLocationName: "Field Visit",
          matchedDistanceMeters: 2800,
          outsideGeofence: false,
          faceMatchScore: 0.72,
          livenessPassed: true,
          deviceInfo: "PWA / Mobile Safari",
          isFlagged: false,
        });
      }
      if (emp009) {
        demoPunches.push({
          employeeId: emp009.id,
          attendanceRecordId: recByEmp.get(emp009.id) ?? null,
          punchType: PunchType.CHECK_IN,
          serverTimestamp: new Date(now.getTime() - 5 * 3600000),
          latitude: 23.0512,
          longitude: 72.6481,
          gpsAccuracyMeters: 35,
          address: "Near Nikol Ring Road, Ahmedabad, Gujarat",
          matchedLocationName: "Thakkarbapanagar Manufacturing Plant",
          matchedDistanceMeters: 740,
          outsideGeofence: true,
          faceMatchScore: 0.69,
          livenessPassed: true,
          deviceInfo: "Chrome / Android 14",
          isFlagged: true,
          flagReasons: ["OUTSIDE_GEOFENCE"],
          flagStatus: FlagStatus.PENDING,
        });
      }
      if (emp010) {
        demoPunches.push({
          employeeId: emp010.id,
          attendanceRecordId: recByEmp.get(emp010.id) ?? null,
          punchType: PunchType.CHECK_IN,
          serverTimestamp: new Date(now.getTime() - 2 * 3600000),
          latitude: 23.0469,
          longitude: 72.6428,
          gpsAccuracyMeters: 240,
          address: "Thakkarbapanagar, Ahmedabad, Gujarat",
          matchedLocationName: "Thakkarbapanagar Manufacturing Plant",
          matchedDistanceMeters: 22,
          outsideGeofence: false,
          faceMatchScore: 0.34,
          livenessPassed: true,
          deviceInfo: "Chrome / Android",
          isFlagged: true,
          flagReasons: ["FACE_MISMATCH", "LOW_GPS_ACCURACY"],
          flagStatus: FlagStatus.PENDING,
        });
      }
      if (demoPunches.length > 0) {
        await prisma.attendancePunch.createMany({ data: demoPunches });
      }
    }
    await seedFlagEngineDemoData(prisma);
    await seedRegularizationDemoData(prisma);
    await seedLocationTrackingDemoData(prisma);
    await seedPhase3LeaveManagementDemoData(prisma);
    await seedPhase4PayrollDemoData(prisma);
    await seedPhase6ExpensesDemoData(prisma);
    await seedPhase7ReportsDemoData(prisma);
    return;
  }

  const users = await prisma.user.findMany();
  const userByEmail = new Map(users.map((u) => [u.email, u.id]));

  const empRoster: Array<{
    code: string;
    first: string;
    last: string;
    email: string;
    phone: string;
    userEmail?: string;
    dept: string;
    loc: string;
    shift: string;
    group: EmployeeGroup;
    type: EmploymentType;
    status: EmployeeStatus;
    role: HrmRole;
    desig: string;
    grade: string;
    managerCode?: string;
    join: string;
    basic: number;
    hra: number;
    conv: number;
    med: number;
    spec: number;
    aadhaar: string;
    pan: string;
    bankAcc: string;
  }> = [
    { code: "JI-EMP-001", first: "Rajesh", last: "Patel", email: "admin@joyousindustries.in", phone: "+91-9727590994", userEmail: "admin@joyousindustries.in", dept: "SLS", loc: "HQ-AHD", shift: "GEN", group: "OFFICE", type: "PERMANENT", status: "ACTIVE", role: "HR_ADMIN", desig: "Managing Director & HR Head", grade: "L1", join: "2020-04-01", basic: 55000, hra: 22000, conv: 3000, med: 2500, spec: 12500, aadhaar: "452188901122", pan: "AAKPP1387P", bankAcc: "50100234890112" },
    { code: "JI-EMP-002", first: "Neha", last: "Desai", email: "manager@joyousindustries.in", phone: "+91-9825011223", userEmail: "manager@joyousindustries.in", dept: "SLS", loc: "HQ-AHD", shift: "GEN", group: "OFFICE", type: "PERMANENT", status: "ACTIVE", role: "MANAGER", desig: "Regional Sales Manager", grade: "L2", managerCode: "JI-EMP-001", join: "2021-06-15", basic: 38000, hra: 15200, conv: 2500, med: 1500, spec: 7800, aadhaar: "671299012233", pan: "ABCPD4412K", bankAcc: "50100234890223" },
    { code: "JI-EMP-003", first: "Karan", last: "Shah", email: "exec@joyousindustries.in", phone: "+91-9898033445", userEmail: "exec@joyousindustries.in", dept: "SLS", loc: "HQ-AHD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Senior Sales Executive", grade: "L4", managerCode: "JI-EMP-002", join: "2022-09-01", basic: 22000, hra: 8800, conv: 2000, med: 1200, spec: 4000, aadhaar: "812344556677", pan: "BFXPS8821M", bankAcc: "50100234890334" },
    { code: "JI-EMP-004", first: "Priya", last: "Mehta", email: "exec2@joyousindustries.in", phone: "+91-9879055667", userEmail: "exec2@joyousindustries.in", dept: "SLS", loc: "HQ-AHD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Area Sales Executive", grade: "L4", managerCode: "JI-EMP-002", join: "2023-02-10", basic: 20000, hra: 8000, conv: 2000, med: 1000, spec: 3000, aadhaar: "901233445566", pan: "CGMPM3319Q", bankAcc: "50100234890445" },
    { code: "JI-EMP-005", first: "Amit", last: "Joshi", email: "viewer@joyousindustries.in", phone: "+91-9824077889", userEmail: "viewer@joyousindustries.in", dept: "ACC", loc: "HQ-AHD", shift: "GEN", group: "ACCOUNTS", type: "PERMANENT", status: "ACTIVE", role: "ACCOUNTANT", desig: "Senior Accounts Officer", grade: "L3", managerCode: "JI-EMP-001", join: "2021-11-01", basic: 28000, hra: 11200, conv: 1800, med: 1500, spec: 5500, aadhaar: "334455667788", pan: "AFJPJ7741R", bankAcc: "50100234890556" },

    // Plant Manager + Plant Operators (10 Plant total)
    { code: "JI-EMP-006", first: "Mahesh", last: "Prajapati", email: "mahesh.p@joyousindustries.in", phone: "+91-9825410006", dept: "PLT", loc: "PLT-TBN", shift: "MRN", group: "PLANT", type: "PERMANENT", status: "ACTIVE", role: "MANAGER", desig: "Plant Production Manager", grade: "L2", managerCode: "JI-EMP-001", join: "2020-08-10", basic: 36000, hra: 14400, conv: 2000, med: 1500, spec: 6100, aadhaar: "511262237334", pan: "AHMPP1102D", bankAcc: "50100234890667" },
    { code: "JI-EMP-007", first: "Suresh", last: "Thakor", email: "suresh.t@joyousindustries.in", phone: "+91-9825410007", dept: "PLT", loc: "PLT-TBN", shift: "MRN", group: "PLANT", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Mixer Line Supervisor", grade: "L5", managerCode: "JI-EMP-006", join: "2021-03-01", basic: 16000, hra: 6400, conv: 1000, med: 800, spec: 1800, aadhaar: "612273348445", pan: "BDCPT2204N", bankAcc: "50100234890778" },
    { code: "JI-EMP-008", first: "Ramesh", last: "Solanki", email: "ramesh.s@joyousindustries.in", phone: "+91-9825410008", dept: "PLT", loc: "PLT-TBN", shift: "MRN", group: "PLANT", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Batching Machine Operator", grade: "L6", managerCode: "JI-EMP-006", join: "2022-05-12", basic: 12500, hra: 4000, conv: 800, med: 700, spec: 1000, aadhaar: "713284459556", pan: "CCXPS3305L", bankAcc: "50100234890889" },
    { code: "JI-EMP-009", first: "Dinesh", last: "Vaghela", email: "dinesh.v@joyousindustries.in", phone: "+91-9825410009", dept: "PLT", loc: "PLT-TBN", shift: "MRN", group: "PLANT", type: "CONTRACT", status: "ACTIVE", role: "EMPLOYEE", desig: "Bagging & Packing Operator", grade: "L6", managerCode: "JI-EMP-006", join: "2024-01-15", basic: 11500, hra: 3500, conv: 700, med: 500, spec: 800, aadhaar: "814295560667", pan: "DDXPV4406H", bankAcc: "50100234890990" },
    { code: "JI-EMP-010", first: "Mukesh", last: "Rathod", email: "mukesh.r@joyousindustries.in", phone: "+91-9825410010", dept: "PLT", loc: "PLT-TBN", shift: "NGT", group: "PLANT", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Night Shift Line Operator", grade: "L6", managerCode: "JI-EMP-006", join: "2023-07-01", basic: 13000, hra: 4200, conv: 800, med: 700, spec: 1300, aadhaar: "915206671778", pan: "EEXPR5507G", bankAcc: "50100234891001" },
    { code: "JI-EMP-011", first: "Bhavin", last: "Gohil", email: "bhavin.g@joyousindustries.in", phone: "+91-9825410011", dept: "PLT", loc: "PLT-TBN", shift: "MRN", group: "PLANT", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "QC Lab Chemist", grade: "L4", managerCode: "JI-EMP-006", join: "2022-11-20", basic: 18500, hra: 7400, conv: 1200, med: 900, spec: 2000, aadhaar: "216217782889", pan: "FFXPG6608F", bankAcc: "50100234891112" },
    { code: "JI-EMP-012", first: "Kishor", last: "Parmar", email: "kishor.p@joyousindustries.in", phone: "+91-9825410012", dept: "PLT", loc: "PLT-TBN", shift: "NGT", group: "PLANT", type: "CONTRACT", status: "ON_PROBATION", role: "EMPLOYEE", desig: "Epoxy Resin Filling Helper", grade: "L6", managerCode: "JI-EMP-006", join: "2026-09-01", basic: 11000, hra: 3200, conv: 600, med: 500, spec: 700, aadhaar: "317228893990", pan: "GGXPP7709E", bankAcc: "50100234891223" },
    { code: "JI-EMP-013", first: "Jignesh", last: "Makwana", email: "jignesh.m@joyousindustries.in", phone: "+91-9825410013", dept: "PLT", loc: "PLT-TBN", shift: "MRN", group: "PLANT", type: "PERMANENT", status: "ON_LEAVE", role: "EMPLOYEE", desig: "Polymer Silo Technician", grade: "L5", managerCode: "JI-EMP-006", join: "2021-10-05", basic: 14500, hra: 5000, conv: 1000, med: 750, spec: 1250, aadhaar: "418239904001", pan: "HHXPM8810D", bankAcc: "50100234891334" },
    { code: "JI-EMP-014", first: "Pravin", last: "Chavda", email: "pravin.c@joyousindustries.in", phone: "+91-9825410014", dept: "PLT", loc: "PLT-TBN", shift: "NGT", group: "PLANT", type: "CONTRACT", status: "ACTIVE", role: "EMPLOYEE", desig: "Forklift & Material Loader", grade: "L6", managerCode: "JI-EMP-006", join: "2024-04-01", basic: 12000, hra: 3600, conv: 700, med: 500, spec: 700, aadhaar: "519240015112", pan: "IIXPC9911C", bankAcc: "50100234891445" },
    { code: "JI-EMP-015", first: "Harshad", last: "Barot", email: "harshad.b@joyousindustries.in", phone: "+91-9825410015", dept: "PLT", loc: "PLT-TBN", shift: "MRN", group: "PLANT", type: "TRAINEE", status: "ON_PROBATION", role: "EMPLOYEE", desig: "Production Apprentice", grade: "L7", managerCode: "JI-EMP-006", join: "2026-10-01", basic: 10500, hra: 3000, conv: 500, med: 500, spec: 500, aadhaar: "620251126223", pan: "JJXPB0012B", bankAcc: "50100234891556" },

    // Sales & Marketing additions
    { code: "JI-EMP-016", first: "Siddharth", last: "Trivedi", email: "siddharth.t@joyousindustries.in", phone: "+91-9825410016", dept: "SLS", loc: "HQ-AHD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Business Development Officer", grade: "L4", managerCode: "JI-EMP-002", join: "2023-08-01", basic: 21000, hra: 8400, conv: 2200, med: 1000, spec: 3400, aadhaar: "721262237334", pan: "KKXPT1123A", bankAcc: "50100234891667" },
    { code: "JI-EMP-017", first: "Riddhi", last: "Pandya", email: "riddhi.p@joyousindustries.in", phone: "+91-9825410017", dept: "SLS", loc: "HQ-AHD", shift: "GEN", group: "OFFICE", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Inside Sales Coordinator", grade: "L5", managerCode: "JI-EMP-002", join: "2024-03-11", basic: 16500, hra: 6600, conv: 1200, med: 800, spec: 1900, aadhaar: "822273348445", pan: "LLXPP2234Z", bankAcc: "50100234891778" },

    // Accounts & HR additions
    { code: "JI-EMP-018", first: "Kinjal", last: "Bhatt", email: "kinjal.b@joyousindustries.in", phone: "+91-9825410018", dept: "ACC", loc: "HQ-AHD", shift: "GEN", group: "ACCOUNTS", type: "PERMANENT", status: "ACTIVE", role: "HR_ADMIN", desig: "HR & Payroll Executive", grade: "L4", managerCode: "JI-EMP-001", join: "2022-01-17", basic: 24000, hra: 9600, conv: 1500, med: 1000, spec: 3900, aadhaar: "923284459556", pan: "MMXPB3345Y", bankAcc: "50100234891889" },
    { code: "JI-EMP-019", first: "Nirali", last: "Raval", email: "nirali.r@joyousindustries.in", phone: "+91-9825410019", dept: "ACC", loc: "HQ-AHD", shift: "GEN", group: "ACCOUNTS", type: "PERMANENT", status: "ACTIVE", role: "ACCOUNTANT", desig: "GST & Billing Executive", grade: "L5", managerCode: "JI-EMP-005", join: "2023-06-05", basic: 19000, hra: 7600, conv: 1200, med: 800, spec: 2400, aadhaar: "124295560667", pan: "NNXPR4456X", bankAcc: "50100234891990" },

    // Field Technical & Dispatch (6)
    { code: "JI-EMP-020", first: "Chirag", last: "Modi", email: "chirag.m@joyousindustries.in", phone: "+91-9825410020", dept: "FLD", loc: "GDN-NRD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "ACTIVE", role: "MANAGER", desig: "Field Operations & Dispatch Lead", grade: "L3", managerCode: "JI-EMP-001", join: "2021-07-01", basic: 29000, hra: 11600, conv: 2500, med: 1200, spec: 5700, aadhaar: "225206671778", pan: "OOXPM5567W", bankAcc: "50100234892001" },
    { code: "JI-EMP-021", first: "Yash", last: "Kansara", email: "yash.k@joyousindustries.in", phone: "+91-9825410021", dept: "FLD", loc: "GDN-NRD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Technical Applicator (Waterproofing)", grade: "L5", managerCode: "JI-EMP-020", join: "2023-09-15", basic: 17500, hra: 7000, conv: 1800, med: 800, spec: 1900, aadhaar: "326217782889", pan: "PPXPK6678V", bankAcc: "50100234892112" },
    { code: "JI-EMP-022", first: "Hardik", last: "Zala", email: "hardik.z@joyousindustries.in", phone: "+91-9825410022", dept: "FLD", loc: "GDN-NRD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "ACTIVE", role: "EMPLOYEE", desig: "Site Demo Specialist", grade: "L5", managerCode: "JI-EMP-020", join: "2024-02-01", basic: 16000, hra: 6400, conv: 1800, med: 800, spec: 1500, aadhaar: "427228893990", pan: "QQXPZ7789U", bankAcc: "50100234892223" },
    { code: "JI-EMP-023", first: "Rohan", last: "Jadeja", email: "rohan.j@joyousindustries.in", phone: "+91-9825410023", dept: "FLD", loc: "GDN-NRD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "NOTICE_PERIOD", role: "EMPLOYEE", desig: "Dispatch Coordinator", grade: "L5", managerCode: "JI-EMP-020", join: "2022-04-04", basic: 15500, hra: 6200, conv: 1200, med: 800, spec: 1300, aadhaar: "528239904001", pan: "RRXPJ8890T", bankAcc: "50100234892334" },
    { code: "JI-EMP-024", first: "Manish", last: "Dabhi", email: "manish.d@joyousindustries.in", phone: "+91-9825410024", dept: "FLD", loc: "GDN-NRD", shift: "GEN", group: "FIELD", type: "CONTRACT", status: "ACTIVE", role: "EMPLOYEE", desig: "Godown Inventory Assistant", grade: "L6", managerCode: "JI-EMP-020", join: "2024-06-10", basic: 12000, hra: 3800, conv: 800, med: 600, spec: 800, aadhaar: "629240015112", pan: "SSXPD9901S", bankAcc: "50100234892445" },
    { code: "JI-EMP-025", first: "Vivek", last: "Suthar", email: "vivek.s@joyousindustries.in", phone: "+91-9825410025", dept: "SLS", loc: "HQ-AHD", shift: "GEN", group: "FIELD", type: "PERMANENT", status: "EXITED", role: "EMPLOYEE", desig: "Territory Sales Officer", grade: "L4", managerCode: "JI-EMP-002", join: "2021-05-01", basic: 21000, hra: 8400, conv: 2000, med: 1000, spec: 2600, aadhaar: "730251126223", pan: "TTXPS0012R", bankAcc: "50100234892556" },
  ];

  // Pass 1: create employees without reportingManagerId, then link managers in Pass 2
  const empIdByCode = new Map<string, string>();
  const createdEmployees: Array<{ id: string; code: string; group: EmployeeGroup; status: EmployeeStatus; shiftCode: string; basic: number; gross: number }> = [];

  for (const e of empRoster) {
    const gross = e.basic + e.hra + e.conv + e.med + e.spec;
    const esiApp = gross <= 21000;
    const ptApp = gross > 12000;
    const pfEmp = Math.round(Math.min(e.basic, 15000) * 0.12);
    const esiEmployer = esiApp ? Math.round(gross * 0.0325) : 0;
    const ctc = gross + pfEmp + esiEmployer;

    const emp = await prisma.employee.create({
      data: {
        empCode: e.code,
        userId: e.userEmail ? userByEmail.get(e.userEmail) ?? null : null,
        firstName: e.first,
        lastName: e.last,
        fullName: `${e.first} ${e.last}`,
        email: e.email,
        phone: e.phone,
        gender: ["Neha", "Priya", "Riddhi", "Kinjal", "Nirali"].includes(e.first) ? "Female" : "Male",
        bloodGroup: "B+",
        currentAddress: "Ahmedabad, Gujarat",
        permanentAddress: "Ahmedabad, Gujarat",
        emergencyContactName: `Family of ${e.first}`,
        emergencyContactRelation: "Spouse / Parent",
        emergencyContactPhone: "+91-9825099999",
        aadhaarNumber: e.aadhaar,
        panNumber: e.pan,
        uanNumber: `1014${e.aadhaar.slice(0, 8)}`,
        esicNumber: esiApp ? `3700${e.aadhaar.slice(0, 6)}` : null,
        bankName: "HDFC Bank",
        bankAccountNumber: e.bankAcc,
        bankIfsc: "HDFC0000124",
        bankBranch: "Navrangpura, Ahmedabad",
        departmentId: deptMap.get(e.dept) ?? null,
        designation: e.desig,
        grade: e.grade,
        empGroup: e.group,
        employmentType: e.type,
        workLocationId: locMap.get(e.loc) ?? null,
        shiftId: shiftMap.get(e.shift) ?? null,
        status: e.status,
        hrmRole: e.role,
        joiningDate: new Date(e.join),
        probationEndDate: e.status === "ON_PROBATION" ? addDays(new Date(e.join), 180) : null,
        exitDate: e.status === "EXITED" ? addDays(new Date(), -15) : null,
        dpdpConsentGiven: true,
        dpdpConsentAt: new Date(e.join),
        salaryStructures: {
          create: {
            effectiveFrom: new Date(e.join),
            isCurrent: true,
            basic: e.basic,
            hra: e.hra,
            conveyanceAllowance: e.conv,
            medicalAllowance: e.med,
            specialAllowance: e.spec,
            grossMonthly: gross,
            pfApplicable: true,
            esiApplicable: esiApp,
            ptApplicable: ptApp,
            tdsMonthly: gross > 50000 ? 2500 : 0,
            ctcMonthly: ctc,
          },
        },
        history: {
          create: {
            eventType: EmploymentEventType.JOINED,
            effectiveDate: new Date(e.join),
            toValue: e.desig,
            remarks: `Joined Joyous Industries in ${e.dept} department`,
          },
        },
        consentLogs: {
          create: {
            consentVersion: "DPDP-2026-v1",
            consentText:
              "I consent to Joyous Industries capturing my GPS location solely at check-in, check-out, and logged field visits in compliance with India's DPDP Act.",
            accepted: true,
          },
        },
      },
    });

    empIdByCode.set(e.code, emp.id);
    createdEmployees.push({
      id: emp.id,
      code: e.code,
      group: e.group,
      status: e.status,
      shiftCode: e.shift,
      basic: e.basic,
      gross,
    });
  }

  // Pass 2: link reporting managers
  for (const e of empRoster) {
    if (e.managerCode) {
      const empId = empIdByCode.get(e.code);
      const mgrId = empIdByCode.get(e.managerCode);
      if (empId && mgrId) {
        await prisma.employee.update({
          where: { id: empId },
          data: { reportingManagerId: mgrId },
        });
      }
    }
  }

  // 7. Sample Documents for top 3 employees
  const emp1 = empIdByCode.get("JI-EMP-001");
  const emp3 = empIdByCode.get("JI-EMP-003");
  if (emp1 && emp3) {
    await prisma.employeeDocument.createMany({
      data: [
        {
          employeeId: emp1,
          category: DocumentCategory.PAN,
          title: "PAN Card - Rajesh Patel",
          fileUrl: "/api/files/hrm/employees/demo-pan.pdf",
          fileName: "pan-rajesh.pdf",
          mimeType: "application/pdf",
        },
        {
          employeeId: emp3,
          category: DocumentCategory.OFFER_LETTER,
          title: "Appointment & Offer Letter - Karan Shah",
          fileUrl: "/api/files/hrm/employees/demo-offer.pdf",
          fileName: "offer-karan.pdf",
          mimeType: "application/pdf",
        },
      ],
    });
  }

  // 8. Leave Balances for FY 2026-27 (initialized richly below in seedPhase3LeaveManagementDemoData)
  const fyYear = "2026-27";

  // 9. 30 Days of Attendance Data (including Today)
  const today = dateOnly(new Date());
  const attendanceRows = [];
  for (let offset = 29; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const isSunday = day.getUTCDay() === 0;

    for (let idx = 0; idx < createdEmployees.length; idx++) {
      const emp = createdEmployees[idx];
      if (emp.status === EmployeeStatus.EXITED) continue;

      let status: AttendanceStatus = AttendanceStatus.PRESENT;
      let workMinutes = 510;
      let overtimeMinutes = 0;
      let outsideGeofence = false;

      if (isSunday) {
        status = AttendanceStatus.WEEKLY_OFF;
        workMinutes = 0;
      } else if (emp.status === EmployeeStatus.ON_LEAVE && offset <= 2) {
        status = AttendanceStatus.ON_LEAVE;
        workMinutes = 0;
      } else if (emp.group === EmployeeGroup.FIELD && (idx + offset) % 3 === 0) {
        status = AttendanceStatus.FIELD_VISIT;
        workMinutes = 495;
      } else if ((idx + offset) % 11 === 0) {
        status = AttendanceStatus.LATE;
        workMinutes = 470;
      } else if (offset === 0 && idx === 14) {
        status = AttendanceStatus.ABSENT;
        workMinutes = 0;
      } else if (emp.group === EmployeeGroup.PLANT && (idx + offset) % 4 === 0) {
        overtimeMinutes = 90;
      }

      if (offset === 0 && idx === 8) {
        outsideGeofence = true;
      }

      const checkInAt =
        status === AttendanceStatus.WEEKLY_OFF ||
        status === AttendanceStatus.ON_LEAVE ||
        status === AttendanceStatus.ABSENT
          ? null
          : new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 4, status === AttendanceStatus.LATE ? 25 : 0));

      const checkOutAt =
        checkInAt && offset > 0
          ? new Date(checkInAt.getTime() + (workMinutes + overtimeMinutes) * 60000)
          : null;

      attendanceRows.push({
        employeeId: emp.id,
        date: day,
        shiftId: shiftMap.get(emp.shiftCode) ?? null,
        status,
        checkInAt,
        checkInLat: checkInAt ? 23.0468 : null,
        checkInLng: checkInAt ? 72.6427 : null,
        checkInAddress: checkInAt ? "Ahmedabad, Gujarat" : null,
        checkInOutsideGeofence: outsideGeofence,
        checkInDistanceMeters: outsideGeofence ? 420 : checkInAt ? 45 : null,
        checkOutAt,
        workMinutes,
        overtimeMinutes,
      });
    }
  }
  await prisma.attendanceRecord.createMany({ data: attendanceRows });

  // 10. Leave Management, Field Visits & Expense Claims
  const empMgr = empIdByCode.get("JI-EMP-002")!;
  const empKaran = empIdByCode.get("JI-EMP-003")!;
  const empPriya = empIdByCode.get("JI-EMP-004")!;
  void fyYear;
  await seedPhase3LeaveManagementDemoData(prisma);

  const fv = await prisma.fieldVisit.create({
    data: {
      employeeId: empKaran,
      visitDate: today,
      latitude: 23.0258,
      longitude: 72.5873,
      address: "C.G. Road, Navrangpura, Ahmedabad",
      customerName: "Shreeji Ceramica & Hardware",
      purpose: "Joyo Fix T3 6003 Grey Bulk Quote Follow-up",
      notes: "Met Harshadbhai; requested 300 bags delivery schedule.",
    },
  });

  await prisma.expenseClaim.createMany({
    data: [
      {
        claimNumber: "JI-EXP-0001",
        employeeId: empKaran,
        category: ExpenseCategory.FUEL,
        expenseDate: addDays(today, -2),
        amount: 1450,
        description: "Ahmedabad - Sanand - Bavla dealer visits (145 km)",
        fieldVisitId: fv.id,
        status: ExpenseStatus.PENDING_MANAGER,
      },
      {
        claimNumber: "JI-EXP-0002",
        employeeId: empPriya,
        category: ExpenseCategory.CLIENT_MEETING,
        expenseDate: addDays(today, -5),
        amount: 920,
        description: "Builder site meeting refreshments",
        status: ExpenseStatus.PENDING_ACCOUNTS,
        managerId: empMgr,
        managerReviewedAt: addDays(today, -3),
      },
    ],
  });

  // 11. Sample Payroll Run (Previous Month - APPROVED)
  const prevMonthDate = new Date(today.getUTCFullYear(), today.getUTCMonth() - 1, 1);
  const pMonth = prevMonthDate.getUTCMonth() + 1;
  const pYear = prevMonthDate.getUTCFullYear();

  const activeForPay = createdEmployees.filter((e) => e.status !== EmployeeStatus.EXITED);
  let totalGross = 0;
  let totalDed = 0;
  let totalNet = 0;

  const payrollItemsData = activeForPay.map((e) => {
    const pfEmp = Math.round(Math.min(e.basic, 15000) * 0.12);
    const esiEmp = e.gross <= 21000 ? Math.round(e.gross * 0.0075) : 0;
    const pt = e.gross > 12000 ? 200 : 0;
    const tds = e.gross > 50000 ? 2500 : 0;
    const ded = pfEmp + esiEmp + pt + tds;
    const net = e.gross - ded;
    totalGross += e.gross;
    totalDed += ded;
    totalNet += net;

    return {
      employeeId: e.id,
      workingDays: 26,
      presentDays: 26,
      paidLeaveDays: 0,
      lopDays: 0,
      overtimeHours: 0,
      basicEarned: e.basic,
      hraEarned: Math.round(e.gross - e.basic),
      allowancesEarned: 0,
      grossEarnings: e.gross,
      pfEmployee: pfEmp,
      pfEmployer: pfEmp,
      esiEmployee: esiEmp,
      esiEmployer: e.gross <= 21000 ? Math.round(e.gross * 0.0325) : 0,
      professionalTax: pt,
      tds,
      totalDeductions: ded,
      netPay: net,
    };
  });

  await prisma.payrollRun.create({
    data: {
      month: pMonth,
      year: pYear,
      status: PayrollRunStatus.APPROVED,
      totalEmployees: payrollItemsData.length,
      totalGross,
      totalDeductions: totalDed,
      totalNetPay: totalNet,
      approvedById: emp1 ?? null,
      items: { create: payrollItemsData },
    },
  });

  await seedFlagEngineDemoData(prisma);
  await seedRegularizationDemoData(prisma);
  await seedLocationTrackingDemoData(prisma);
  await seedPhase4PayrollDemoData(prisma);
  await seedPhase6ExpensesDemoData(prisma);
  await seedPhase7ReportsDemoData(prisma);

  console.log(`Seeded ${createdEmployees.length} HRM employees + 30 days demo data.`);
}

async function seedFlagEngineDemoData(prisma: PrismaClient) {
  // 1. Ensure all 39 AttendanceFlagRuleConfig rules are seeded
  const defaultRules = getDefaultRuleConfigs();
  await prisma.attendanceFlagRuleConfig.createMany({
    data: defaultRules.map((r) => ({
      code: r.code,
      group: r.group as FlagGroup,
      name: r.name,
      description: r.description,
      enabled: r.enabled,
      severity: r.defaultSeverity as FlagSeverity,
      thresholds: r.thresholds as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });

  // 2. Seed one shared kiosk allow-list device
  await prisma.sharedKioskDevice.upsert({
    where: { deviceId: "kiosk-plant-gate-01" },
    update: {},
    create: {
      deviceId: "kiosk-plant-gate-01",
      name: "Thakkarbapanagar Plant Main Gate Kiosk",
    },
  });

  const hasDemoSentinel = await prisma.attendanceFlag.count({
    where: { code: "SAME_DEVICE_MULTIPLE_EMPLOYEES" },
  });
  if (hasDemoSentinel > 0) return;

  const employees = await prisma.employee.findMany({
    where: { deletedAt: null },
    select: { id: true, empCode: true, fullName: true, shiftId: true },
  });
  const byCode = new Map(employees.map((e) => [e.empCode, e]));
  const fallbackEmp = employees[0];
  if (!fallbackEmp) return;

  const emp = (code: string) => byCode.get(code) ?? fallbackEmp;
  const now = new Date();
  const today = dateOnly(now);
  const yesterday = addDays(today, -1);

  // Clean up any pre-seed test flags and ensure prior-day records have checkOutAt set
  await prisma.attendanceFlag.deleteMany({});
  await prisma.attendanceRecord.updateMany({
    where: { date: { lt: today }, checkInAt: { not: null }, checkOutAt: null },
    data: {
      needsRegularization: false,
      checkOutAt: new Date(yesterday.getTime() + 13 * 3600_000),
    },
  });

  const recCache = new Map<string, string>();
  async function getOrCreateRec(employeeId: string, d: Date, shiftId: string | null) {
    const key = `${employeeId}:${d.toISOString()}`;
    const hit = recCache.get(key);
    if (hit) return hit;
    const rec = await prisma.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId, date: d } },
      update: {},
      create: {
        employeeId,
        date: d,
        shiftId,
        status: AttendanceStatus.PRESENT,
        checkInAt: new Date(d.getTime() + 4 * 3600_000),
      },
    });
    recCache.set(key, rec.id);
    return rec.id;
  }

  // Night shift punch (JI-EMP-014 Pravin Chavda, Night Shift 22:00-06:00)
  const nightEmp = emp("JI-EMP-014");
  const nightRecId = await getOrCreateRec(nightEmp.id, today, nightEmp.shiftId);
  const nightOddPunch = await prisma.attendancePunch.create({
    data: {
      employeeId: nightEmp.id,
      attendanceRecordId: nightRecId,
      punchType: PunchType.CHECK_IN,
      serverTimestamp: new Date(today.getTime() + 8 * 3600_000), // ~13:30 IST (odd hours for 22:00-06:00 shift)
      latitude: 23.0468,
      longitude: 72.6427,
      gpsAccuracyMeters: 18,
      matchedLocationName: "Thakkarbapanagar Manufacturing Plant",
      faceMatchScore: 0.71,
      livenessPassed: true,
      deviceId: "dev-night-014",
      isFlagged: true,
      flagReasons: ["ODD_HOURS_PUNCH"],
      flagStatus: FlagStatus.PENDING,
    },
  });

  // Shared-device punches across 2 employees within 7 days (JI-EMP-007 & JI-EMP-008)
  const devEmpA = emp("JI-EMP-007");
  const devEmpB = emp("JI-EMP-008");
  const devRecA = await getOrCreateRec(devEmpA.id, today, devEmpA.shiftId);
  const devRecB = await getOrCreateRec(devEmpB.id, today, devEmpB.shiftId);
  const sharedDeviceId = "dev-shared-unofficial-99";
  await prisma.attendancePunch.create({
    data: {
      employeeId: devEmpA.id,
      attendanceRecordId: devRecA,
      punchType: PunchType.CHECK_IN,
      serverTimestamp: new Date(now.getTime() - 3 * 3600_000),
      latitude: 23.0468,
      longitude: 72.6427,
      gpsAccuracyMeters: 15,
      matchedLocationName: "Thakkarbapanagar Manufacturing Plant",
      faceMatchScore: 0.77,
      livenessPassed: true,
      deviceId: sharedDeviceId,
    },
  });
  const sharedPunchB = await prisma.attendancePunch.create({
    data: {
      employeeId: devEmpB.id,
      attendanceRecordId: devRecB,
      punchType: PunchType.CHECK_IN,
      serverTimestamp: new Date(now.getTime() - 2.5 * 3600_000),
      latitude: 23.0468,
      longitude: 72.6427,
      gpsAccuracyMeters: 15,
      matchedLocationName: "Thakkarbapanagar Manufacturing Plant",
      faceMatchScore: 0.74,
      livenessPassed: true,
      deviceId: sharedDeviceId,
      isFlagged: true,
      flagReasons: ["SAME_DEVICE_MULTIPLE_EMPLOYEES"],
      flagStatus: FlagStatus.PENDING,
    },
  });

  // Create punch to anchor remaining single-punch demo flags
  const dinesh = emp("JI-EMP-009");
  const mukesh = emp("JI-EMP-010");
  const suresh = emp("JI-EMP-007");
  const bhavin = emp("JI-EMP-011");
  const karan = emp("JI-EMP-003");
  const priya = emp("JI-EMP-004");
  const kishor = emp("JI-EMP-012");
  const harshad = emp("JI-EMP-015");
  const hrAdmin = emp("JI-EMP-001");

  const dineshRec = await getOrCreateRec(dinesh.id, today, dinesh.shiftId);
  const mukeshRec = await getOrCreateRec(mukesh.id, today, mukesh.shiftId);
  const bhavinRec = await getOrCreateRec(bhavin.id, yesterday, bhavin.shiftId);
  const karanRec = await getOrCreateRec(karan.id, today, karan.shiftId);
  const priyaRec = await getOrCreateRec(priya.id, today, priya.shiftId);

  const demoSpecs: Array<{
    code: string;
    group: FlagGroup;
    severity: FlagSeverity;
    status: AttendanceFlagStatus;
    employeeId: string;
    punchId?: string | null;
    attendanceRecordId?: string | null;
    summary: string;
    advisoryLabel?: string;
    reasonCode?: string;
    comment?: string;
    resolvedById?: string;
  }> = [
    // Face & identity (10)
    {
      code: "FACE_MISMATCH",
      group: "FACE",
      severity: "HIGH",
      status: "OPEN",
      employeeId: mukesh.id,
      attendanceRecordId: mukeshRec,
      summary: "Face score 0.34, threshold 0.45",
    },
    {
      code: "BORDERLINE_FACE_MATCH",
      group: "FACE",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: bhavin.id,
      attendanceRecordId: bhavinRec,
      summary: "Borderline score 0.48 (threshold 0.45); 3 times in 7 days (escalated to Medium)",
    },
    {
      code: "LIVENESS_FAILED",
      group: "FACE",
      severity: "HIGH",
      status: "OPEN",
      employeeId: emp("JI-EMP-016").id,
      summary: "Liveness failed: No head turn or blink detected (motionScore 1.1)",
    },
    {
      code: "MULTIPLE_FACES",
      group: "FACE",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: priya.id,
      attendanceRecordId: priyaRec,
      summary: "2 face(s) detected with confidence > 0.7",
    },
    {
      code: "NO_FACE_DETECTED",
      group: "FACE",
      severity: "LOW",
      status: "INFO",
      employeeId: emp("JI-EMP-017").id,
      summary: "0 faces detected (attempt 3 of 3)",
    },
    {
      code: "LOW_FACE_QUALITY",
      group: "FACE",
      severity: "LOW",
      status: "INFO",
      employeeId: bhavin.id,
      attendanceRecordId: bhavinRec,
      summary: "Low face quality: blur 14.5 < 22, face area 16.0% < 20%",
    },
    {
      code: "FACE_MATCHES_OTHER_EMPLOYEE",
      group: "FACE",
      severity: "HIGH",
      status: "OPEN",
      employeeId: devEmpB.id,
      attendanceRecordId: devRecB,
      summary: "Matched Suresh Thakor at 0.68 vs own score 0.49",
    },
    {
      code: "REPEATED_FACE_FAILURES",
      group: "FACE",
      severity: "HIGH",
      status: "OPEN",
      employeeId: mukesh.id,
      attendanceRecordId: mukeshRec,
      summary: "3 failed face attempt(s) today (limit 3)",
    },
    {
      code: "NOT_ENROLLED",
      group: "FACE",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: kishor.id,
      summary: "Employee biometric status is NOT_ENROLLED",
    },
    {
      code: "STALE_ENROLLMENT",
      group: "FACE",
      severity: "LOW",
      status: "INFO",
      employeeId: emp("JI-EMP-023").id,
      summary: "Enrollment age 13.2 months exceeds 12 months (recommend re-enrollment)",
    },

    // Location (9)
    {
      code: "LOCATION_UNAVAILABLE",
      group: "LOCATION",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: emp("JI-EMP-021").id,
      summary: "GPS location unavailable (GPS permission denied)",
    },
    {
      code: "LOW_GPS_ACCURACY",
      group: "LOCATION",
      severity: "MEDIUM",
      status: "APPROVED",
      employeeId: mukesh.id,
      attendanceRecordId: mukeshRec,
      summary: "GPS accuracy 240 m, max allowed 100 m",
      reasonCode: "GPS_DRIFT_CONFIRMED",
      comment: "Indoor shed poor GPS signal verified",
      resolvedById: hrAdmin.id,
    },
    {
      code: "OUTSIDE_GEOFENCE",
      group: "LOCATION",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: dinesh.id,
      attendanceRecordId: dineshRec,
      summary: "Distance 740 m, radius 250 m, GPS accuracy 35 m (Thakkarbapanagar Manufacturing Plant)",
    },
    {
      code: "BORDERLINE_GEOFENCE",
      group: "LOCATION",
      severity: "LOW",
      status: "INFO",
      employeeId: emp("JI-EMP-022").id,
      summary: "Distance 230 m, radius 200 m, GPS accuracy 45 m (possible GPS drift)",
    },
    {
      code: "MOCK_LOCATION_SUSPECTED",
      group: "LOCATION",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: emp("JI-EMP-024").id,
      advisoryLabel: "Suspected",
      summary: "Suspected mock location: 4 watchPosition readings identical to 6 decimals; GPS timestamp 48s older than server clock",
    },
    {
      code: "IMPOSSIBLE_TRAVEL",
      group: "LOCATION",
      severity: "HIGH",
      status: "REJECTED",
      employeeId: emp("JI-EMP-020").id,
      summary: "Travelled 112.0 km in 25 min (269 km/h, limit 120 km/h)",
      reasonCode: "PROXY_OR_SPOOF_CONFIRMED",
      comment: "Surat & Ahmedabad punch 25m apart rejected",
      resolvedById: hrAdmin.id,
    },
    {
      code: "IDENTICAL_COORDINATES",
      group: "LOCATION",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: emp("JI-EMP-024").id,
      summary: "Exact coordinates repeated 4 time(s) in 7 days outside geofence (limit 3)",
    },
    {
      code: "SAME_LOCATION_AS_OTHERS",
      group: "LOCATION",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: devEmpA.id,
      attendanceRecordId: devRecA,
      summary: "3 different employees punched within 20 m in 10 min outside geofence",
    },
    {
      code: "VPN_OR_IP_MISMATCH",
      group: "LOCATION",
      severity: "LOW",
      status: "INFO",
      employeeId: karan.id,
      attendanceRecordId: karanRec,
      advisoryLabel: "Best-effort IP check",
      summary: "IP 104.16.10.2 matches datacenter/VPN (Cloudflare WARP / Proxy)",
    },

    // Time & shift (9)
    {
      code: "LATE_ARRIVAL",
      group: "TIME_SHIFT",
      severity: "LOW",
      status: "INFO",
      employeeId: emp("JI-EMP-011").id,
      attendanceRecordId: bhavinRec,
      summary: "Checked in 25 min after 07:00 (grace 10 min)",
    },
    {
      code: "EARLY_LEAVE",
      group: "TIME_SHIFT",
      severity: "LOW",
      status: "INFO",
      employeeId: nightEmp.id,
      attendanceRecordId: nightRecId,
      summary: "Checked out 35 min before night shift end 06:00 (grace 15 min)",
    },
    {
      code: "MISSING_CHECKOUT",
      group: "TIME_SHIFT",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: priya.id,
      attendanceRecordId: priyaRec,
      summary: "Check-in recorded without check-out after 4h post-shift window (needs regularization)",
    },
    {
      code: "MISSING_CHECKIN",
      group: "TIME_SHIFT",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: emp("JI-EMP-018").id,
      summary: "Check-out attempted with no prior check-in in the active shift window",
    },
    {
      code: "DUPLICATE_PUNCH",
      group: "TIME_SHIFT",
      severity: "LOW",
      status: "AUTO_RESOLVED",
      employeeId: emp("JI-EMP-002").id,
      summary: "Repeated CHECK_IN within 42s (auto-ignored; limit 2 min)",
    },
    {
      code: "ODD_HOURS_PUNCH",
      group: "TIME_SHIFT",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: nightEmp.id,
      punchId: nightOddPunch.id,
      attendanceRecordId: nightRecId,
      summary: "Punch is 7.5h outside Night Shift 22:00-06:00 (limit 3h)",
    },
    {
      code: "EXCESSIVE_HOURS",
      group: "TIME_SHIFT",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: suresh.id,
      attendanceRecordId: devRecA,
      summary: "Worked 13.4h today, exceeds 12h limit",
    },
    {
      code: "SHORT_HOURS",
      group: "TIME_SHIFT",
      severity: "LOW",
      status: "INFO",
      employeeId: harshad.id,
      summary: "Worked 3.2h, below 4.0h half-day minimum",
    },
    {
      code: "OVERTIME_PENDING_APPROVAL",
      group: "TIME_SHIFT",
      severity: "LOW",
      status: "INFO",
      employeeId: dinesh.id,
      attendanceRecordId: dineshRec,
      summary: "110 min overtime recorded (awaiting manager approval for payroll)",
    },

    // Policy & conflicts (5)
    {
      code: "PUNCH_ON_LEAVE",
      group: "POLICY",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: emp("JI-EMP-013").id,
      summary: "Employee has an approved leave request covering today",
    },
    {
      code: "PUNCH_ON_HOLIDAY_OR_WEEKLY_OFF",
      group: "POLICY",
      severity: "MEDIUM",
      status: "APPROVED",
      employeeId: bhavin.id,
      attendanceRecordId: bhavinRec,
      summary: "Punched on weekly off with no approved work order / comp-off",
      reasonCode: "APPROVED_SHIFT_CHANGE",
      comment: "Urgent QC lab testing approved",
      resolvedById: hrAdmin.id,
    },
    {
      code: "WRONG_LOCATION_FOR_ROLE",
      group: "POLICY",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: emp("JI-EMP-019").id,
      summary: "Punched at Naroda Central Godown, which is not in employee's allowed locations",
    },
    {
      code: "MANUAL_EDIT_BY_ADMIN",
      group: "POLICY",
      severity: "LOW",
      status: "INFO",
      employeeId: bhavin.id,
      attendanceRecordId: bhavinRec,
      summary: "Manual edit by admin (Biometric sync fix): ABSENT -> PRESENT",
    },
    {
      code: "REGULARIZATION_PENDING",
      group: "POLICY",
      severity: "LOW",
      status: "INFO",
      employeeId: priya.id,
      attendanceRecordId: priyaRec,
      summary: "Open regularization request exists for this date",
    },

    // Device & security (6) + extra Mediums on Dinesh (JI-EMP-009) for 30d Pattern Alert (3+)
    {
      code: "NEW_DEVICE",
      group: "DEVICE",
      severity: "LOW",
      status: "INFO",
      employeeId: karan.id,
      attendanceRecordId: karanRec,
      summary: "New untrusted device ID (dev-karan-new...); HR can mark trusted",
    },
    {
      code: "MULTIPLE_DEVICES_SAME_DAY",
      group: "DEVICE",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: dinesh.id,
      attendanceRecordId: dineshRec,
      summary: "2 distinct devices used today (allowed 1)",
    },
    {
      code: "SAME_DEVICE_MULTIPLE_EMPLOYEES",
      group: "DEVICE",
      severity: "HIGH",
      status: "OPEN",
      employeeId: devEmpB.id,
      punchId: sharedPunchB.id,
      attendanceRecordId: devRecB,
      summary: "Device ID dev-shared-unofficial-99 used by 2 different employees in 7 days (limit 1)",
    },
    {
      code: "CLOCK_TAMPERING",
      group: "DEVICE",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: dinesh.id,
      attendanceRecordId: dineshRec,
      summary: "Client clock differs by 18.5 min from server IST clock (max 5 min; server time saved)",
    },
    {
      code: "ROOTED_OR_EMULATOR",
      group: "DEVICE",
      severity: "LOW",
      status: "INFO",
      employeeId: emp("JI-EMP-022").id,
      advisoryLabel: "Hint only — not definitive proof",
      summary: "Device hint (not proof): software WebGL renderer (Google SwiftShader)",
    },
    {
      code: "OFFLINE_PUNCH_SYNCED",
      group: "DEVICE",
      severity: "MEDIUM",
      status: "OPEN",
      employeeId: karan.id,
      attendanceRecordId: karanRec,
      summary: "Queued offline at client and synced 28 min later (requires manager approval)",
    },
  ];

  // Add 3 extra approved OUTSIDE_GEOFENCE historical flags so Weekly Report demonstrates threshold tuning suggestion
  for (let i = 1; i <= 3; i++) {
    demoSpecs.push({
      code: "OUTSIDE_GEOFENCE",
      group: "LOCATION",
      severity: "MEDIUM",
      status: "APPROVED",
      employeeId: emp(`JI-EMP-00${i}`).id,
      summary: `Distance ${215 + i * 10} m, radius 200 m, GPS accuracy 35 m`,
      reasonCode: "GPS_DRIFT_CONFIRMED",
      comment: "Parking lot outside office gate",
      resolvedById: hrAdmin.id,
    });
  }

  for (const spec of demoSpecs) {
    await prisma.attendanceFlag.create({
      data: {
        employeeId: spec.employeeId,
        punchId: spec.punchId ?? null,
        attendanceRecordId: spec.attendanceRecordId ?? null,
        code: spec.code,
        group: spec.group,
        severity: spec.severity,
        status: spec.status,
        reasonCode: spec.reasonCode ?? null,
        comment: spec.comment ?? null,
        resolvedById: spec.resolvedById ?? null,
        resolvedAt: spec.resolvedById ? now : null,
        evidence: {
          summary: spec.summary,
          ...(spec.advisoryLabel ? { advisoryLabel: spec.advisoryLabel } : {}),
        },
      },
    });
  }

  // Mark High-flagged attendance records as payrollBlocked and missing checkout as needsRegularization
  await prisma.attendanceRecord.updateMany({
    where: { id: { in: [mukeshRec, devRecB] } },
    data: { payrollBlocked: true },
  });
  await prisma.attendanceRecord.update({
    where: { id: priyaRec },
    data: { needsRegularization: true },
  });
}

async function seedRegularizationDemoData(prisma: PrismaClient) {
  const existingCount = await prisma.attendanceRegularization.count();
  const legacyStageCount = await prisma.attendanceRegularization.count({
    where: { approvalStage: { in: ["MANAGER_APPROVAL", "HR_APPROVAL"] } },
  });
  if (existingCount >= 8 && legacyStageCount === 0) return;

  const employees = await prisma.employee.findMany({
    where: { deletedAt: null },
    select: { id: true, empCode: true, shiftId: true },
  });
  const byCode = new Map(employees.map((e) => [e.empCode, e]));
  const hrAdmin = byCode.get("JI-EMP-001") ?? employees[0];
  const mgrSales = byCode.get("JI-EMP-002") ?? hrAdmin;
  const karan = byCode.get("JI-EMP-003") ?? hrAdmin;
  const priya = byCode.get("JI-EMP-004") ?? hrAdmin;
  const mgrPlant = byCode.get("JI-EMP-006") ?? hrAdmin;
  const suresh = byCode.get("JI-EMP-007") ?? hrAdmin;
  const dinesh = byCode.get("JI-EMP-009") ?? hrAdmin;
  if (!hrAdmin || !karan || !priya) return;

  const missingFlag = await prisma.attendanceFlag.findFirst({
    where: { code: "MISSING_CHECKOUT", status: "OPEN" },
    include: { attendanceRecord: { select: { date: true } } },
    orderBy: { createdAt: "desc" },
  });

  const now = new Date();
  const today = dateOnly(now);
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const istTime = (d: Date, hh: number, mm: number) =>
    new Date(d.getTime() + hh * 3600_000 + mm * 60_000 - 19_800_000);

  const ensureAtt = async (employeeId: string, d: Date, shiftId: string | null) => {
    const rec = await prisma.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId, date: d } },
      update: {},
      create: {
        employeeId,
        date: d,
        shiftId,
        status: AttendanceStatus.PRESENT,
        checkInAt: istTime(d, 9, 45),
      },
    });
    return rec.id;
  };

  // Clear older <8 partial rows if re-seeding cleanly
  await prisma.attendanceRegularization.deleteMany({});

  const missingDate = missingFlag?.attendanceRecord?.date
    ? dateOnly(missingFlag.attendanceRecord.date)
    : missingFlag?.createdAt
    ? dateOnly(missingFlag.createdAt)
    : addDays(today, -1);
  const priyaAttId =
    missingFlag?.attendanceRecordId ??
    (await ensureAtt(missingFlag?.employeeId ?? priya.id, missingDate, priya.shiftId));

  const d0 = monthStart;
  const d1 = addDays(monthStart, 1);
  const d2 = addDays(monthStart, 2);
  const d3 = today;
  const dOverWindow = addDays(today, -12);
  const dCancel = addDays(today, -3);
  const dEsc = addDays(today, -2);

  await prisma.attendanceRegularization.createMany({
    data: [
      // 1. Linked directly to open MISSING_CHECKOUT flag
      {
        employeeId: missingFlag?.employeeId ?? priya.id,
        attendanceId: priyaAttId,
        linkedFlagId: missingFlag?.id ?? null,
        date: missingDate,
        requestType: RegularizationRequestType.MISSED_CHECK_OUT,
        requestedStatus: AttendanceStatus.PRESENT,
        requestedCheckIn: istTime(missingDate, 9, 30),
        requestedCheckOut: istTime(missingDate, 18, 35),
        originalStatus: AttendanceStatus.HALF_DAY,
        originalCheckIn: istTime(missingDate, 9, 30),
        originalCheckOut: null,
        reason: "Missed evening check-out punch after dealer visit finished past 6:30 PM.",
        status: ApprovalStatus.PENDING,
        approvalStage: "MANAGER_PENDING",
        requiresHrApproval: false,
      },
      // 2. Auto-escalated to HR after 3 days pending
      {
        employeeId: karan.id,
        attendanceId: await ensureAtt(karan.id, dEsc, karan.shiftId),
        date: dEsc,
        requestType: RegularizationRequestType.FIELD_CLIENT_VISIT,
        requestedStatus: AttendanceStatus.FIELD_VISIT,
        requestedCheckIn: istTime(dEsc, 10, 0),
        requestedCheckOut: istTime(dEsc, 18, 45),
        originalStatus: AttendanceStatus.ABSENT,
        reason: "Full-day client site trials at Sanand industrial estate; battery died before punch-out.",
        status: ApprovalStatus.PENDING,
        approvalStage: "HR_PENDING",
        requiresHrApproval: true,
        escalatedToHrAt: addDays(now, -1),
        escalationReason: "Auto-escalated to HR after 3 days pending without manager action.",
        createdAt: addDays(now, -4),
      },
      // 3. Approved this month (counts toward Karan's monthly cap #1)
      {
        employeeId: karan.id,
        attendanceId: await ensureAtt(karan.id, d0, karan.shiftId),
        date: d0,
        requestType: RegularizationRequestType.GPS_NETWORK_ISSUE,
        requestedStatus: AttendanceStatus.PRESENT,
        requestedCheckIn: istTime(d0, 9, 32),
        requestedCheckOut: istTime(d0, 18, 30),
        originalStatus: AttendanceStatus.PRESENT,
        originalCheckIn: istTime(d0, 9, 32),
        reason: "Cellular dead zone near GIDC depot delayed GPS lock during morning check-in.",
        status: ApprovalStatus.APPROVED,
        approvalStage: "COMPLETED",
        approverId: mgrSales.id,
        approverComment: "Confirmed arrival with regional dispatch supervisor.",
        reviewedAt: addDays(now, -3),
        createdAt: addDays(now, -4),
      },
      // 4. Approved this month (counts toward Karan's monthly cap #2)
      {
        employeeId: karan.id,
        attendanceId: await ensureAtt(karan.id, d1, karan.shiftId),
        date: d1,
        requestType: RegularizationRequestType.LATE_EARLY_CORRECTION,
        requestedStatus: AttendanceStatus.PRESENT,
        requestedCheckIn: istTime(d1, 9, 30),
        requestedCheckOut: istTime(d1, 18, 40),
        originalStatus: AttendanceStatus.LATE,
        originalCheckIn: istTime(d1, 10, 10),
        reason: "Morning customer drop-off on way to corporate office.",
        status: ApprovalStatus.APPROVED,
        approvalStage: "COMPLETED",
        approverId: mgrSales.id,
        approverComment: "Approved — pre-approved morning client visit.",
        reviewedAt: addDays(now, -2),
        createdAt: addDays(now, -3),
      },
      // 5. Rejected with required reason code (counts toward Karan's monthly submissions #3)
      {
        employeeId: karan.id,
        attendanceId: await ensureAtt(karan.id, d2, karan.shiftId),
        date: d2,
        requestType: RegularizationRequestType.ON_DUTY_OUTDOOR,
        requestedStatus: AttendanceStatus.PRESENT,
        requestedCheckIn: istTime(d2, 9, 30),
        requestedCheckOut: istTime(d2, 18, 30),
        originalStatus: AttendanceStatus.ABSENT,
        reason: "On-duty vendor meeting outside city limits.",
        status: ApprovalStatus.REJECTED,
        approvalStage: "COMPLETED",
        approverId: mgrSales.id,
        rejectionReasonCode: "NO_SUPPORTING_PROOF",
        approverComment: "Please attach travel slip or vendor acknowledgment email.",
        reviewedAt: addDays(now, -1),
        createdAt: addDays(now, -2),
      },
      // 6. Over Monthly Cap (4th request in same month for Karan -> cap is 3)
      {
        employeeId: karan.id,
        attendanceId: await ensureAtt(karan.id, d3, karan.shiftId),
        date: d3,
        requestType: RegularizationRequestType.MISSED_CHECK_IN,
        requestedStatus: AttendanceStatus.PRESENT,
        requestedCheckIn: istTime(d3, 9, 35),
        requestedCheckOut: istTime(d3, 18, 30),
        originalStatus: AttendanceStatus.ABSENT,
        reason: "Monthly cap reached demo: app update logged me out at gate check-in.",
        status: ApprovalStatus.PENDING,
        approvalStage: "MANAGER_PENDING",
        requiresHrApproval: true,
        isOverCap: true,
        escalationReason: "Monthly cap reached (4 requests this month, cap is 3); requires HR approval.",
      },
      // 7. Over 7-day Window + L1 Manager approved -> awaiting L2 HR final approval
      {
        employeeId: suresh.id,
        attendanceId: await ensureAtt(suresh.id, dOverWindow, suresh.shiftId),
        date: dOverWindow,
        requestType: RegularizationRequestType.FACE_RECOGNITION_FAILED,
        requestedStatus: AttendanceStatus.PRESENT,
        requestedCheckIn: istTime(dOverWindow, 7, 55),
        requestedCheckOut: istTime(dOverWindow, 16, 10),
        originalStatus: AttendanceStatus.ABSENT,
        reason: "Low light near Plant Gate kiosk caused 3 face recognition retries to fail.",
        status: ApprovalStatus.PENDING,
        approvalStage: "HR_PENDING",
        requiresHrApproval: true,
        isOverWindow: true,
        managerApprovedById: mgrPlant.id,
        managerApprovedAt: addDays(now, -1),
        managerComment: "Supervisor verified Suresh worked full Morning shift on Mixer Line.",
        escalatedToHrAt: addDays(now, -1),
        escalationReason: "Request date is 12 day(s) old (window is 7 days); requires HR approval.",
      },
      // 8. Cancelled by employee
      {
        employeeId: dinesh.id,
        attendanceId: await ensureAtt(dinesh.id, dCancel, dinesh.shiftId),
        date: dCancel,
        requestType: RegularizationRequestType.WORK_ON_HOLIDAY_OFF,
        requestedStatus: AttendanceStatus.PRESENT,
        requestedCheckIn: istTime(dCancel, 8, 0),
        requestedCheckOut: istTime(dCancel, 15, 0),
        originalStatus: AttendanceStatus.WEEKLY_OFF,
        reason: "Withdrawn request — opted for Comp-Off balance instead.",
        status: ApprovalStatus.CANCELLED,
        approvalStage: "COMPLETED",
      },
    ],
  });
}

async function seedLocationTrackingDemoData(prisma: PrismaClient) {
  const todayStart = dateOnly(new Date());
  const dayStartUtc = new Date(todayStart.getTime() - 330 * 60_000);
  const telemetryCount = await prisma.employeeLocationTrack.count({
    where: {
      capturedAt: { gte: dayStartUtc },
      batteryLevel: { not: null },
    },
  });
  if (telemetryCount >= 10) return;

  await prisma.employeeLocationTrack.deleteMany({
    where: {
      capturedAt: { gte: dayStartUtc },
      batteryLevel: null,
    },
  });

  const employees = await prisma.employee.findMany({
    where: { deletedAt: null },
    select: { id: true, empCode: true, userId: true },
  });
  const fallbackUser = await prisma.user.findFirst({ select: { id: true } });
  if (!fallbackUser) return;

  const byCode = new Map(employees.map((e) => [e.empCode, e]));
  const emp = (code: string) => byCode.get(code);
  const now = Date.now();
  const agoMins = (m: number) => new Date(now - m * 60_000);

  const specs: Array<{
    code: string;
    lat: number;
    lng: number;
    acc: number;
    addr: string;
    eventType: "LOGIN" | "HEARTBEAT";
    minsAgo: number;
    deviceType: string;
    batteryLevel: number;
    isCharging: boolean;
    networkType: string;
    signalBars: number;
  }> = [
    // Karan Shah (Field Sales - Mobile)
    { code: "JI-EMP-003", lat: 23.0225, lng: 72.5714, acc: 18, addr: "Ahmedabad Corporate Office, Ashram Rd", eventType: "LOGIN", minsAgo: 210, deviceType: "Mobile", batteryLevel: 94, isCharging: false, networkType: "Wi-Fi (4G)", signalBars: 4 },
    { code: "JI-EMP-003", lat: 23.0365, lng: 72.5612, acc: 22, addr: "Navrangpura Crossroads, Ahmedabad", eventType: "HEARTBEAT", minsAgo: 145, deviceType: "Mobile", batteryLevel: 82, isCharging: false, networkType: "Cellular (4G)", signalBars: 3 },
    { code: "JI-EMP-003", lat: 23.0124, lng: 72.5238, acc: 16, addr: "Prahlad Nagar Industrial Hub, Ahmedabad", eventType: "HEARTBEAT", minsAgo: 70, deviceType: "Mobile", batteryLevel: 68, isCharging: false, networkType: "Cellular (4G)", signalBars: 4 },
    { code: "JI-EMP-003", lat: 22.9896, lng: 72.4951, acc: 14, addr: "Sarkhej-Sanand Highway, Sanand Circle", eventType: "HEARTBEAT", minsAgo: 4, deviceType: "Mobile", batteryLevel: 54, isCharging: false, networkType: "Cellular (4G)", signalBars: 3 },
    // Priya Mehta (Area Sales - Mobile)
    { code: "JI-EMP-004", lat: 23.0225, lng: 72.5714, acc: 20, addr: "Ahmedabad Corporate Office", eventType: "LOGIN", minsAgo: 195, deviceType: "Mobile", batteryLevel: 88, isCharging: false, networkType: "Cellular (4G)", signalBars: 4 },
    { code: "JI-EMP-004", lat: 23.0772, lng: 72.6596, acc: 19, addr: "Naroda Central Godown, GIDC Naroda", eventType: "HEARTBEAT", minsAgo: 95, deviceType: "Mobile", batteryLevel: 49, isCharging: false, networkType: "Cellular (3G)", signalBars: 2 },
    { code: "JI-EMP-004", lat: 23.0411, lng: 72.6345, acc: 15, addr: "Bapunagar Dealer Point, Ahmedabad", eventType: "HEARTBEAT", minsAgo: 8, deviceType: "Mobile", batteryLevel: 31, isCharging: false, networkType: "Cellular (4G)", signalBars: 4 },
    // Mahesh Prajapati (Plant Manager - Laptop)
    { code: "JI-EMP-006", lat: 23.0468, lng: 72.6427, acc: 12, addr: "Thakkarbapanagar Manufacturing Plant", eventType: "LOGIN", minsAgo: 240, deviceType: "Laptop", batteryLevel: 76, isCharging: true, networkType: "Wi-Fi (4G)", signalBars: 4 },
    { code: "JI-EMP-006", lat: 23.0471, lng: 72.6431, acc: 11, addr: "Thakkarbapanagar Plant — Production Wing", eventType: "HEARTBEAT", minsAgo: 6, deviceType: "Laptop", batteryLevel: 98, isCharging: true, networkType: "Wi-Fi (4G)", signalBars: 4 },
    // Neha Desai (Sales Manager - Laptop)
    { code: "JI-EMP-002", lat: 23.0227, lng: 72.5718, acc: 15, addr: "Ahmedabad Corporate Office — 2nd Floor", eventType: "LOGIN", minsAgo: 205, deviceType: "Laptop", batteryLevel: 65, isCharging: false, networkType: "Wi-Fi (4G)", signalBars: 4 },
    { code: "JI-EMP-002", lat: 23.0224, lng: 72.5712, acc: 14, addr: "Ahmedabad Corporate Office", eventType: "HEARTBEAT", minsAgo: 32, deviceType: "Laptop", batteryLevel: 42, isCharging: false, networkType: "Wi-Fi (4G)", signalBars: 3 },
    // Amit Joshi (Accounts - Laptop)
    { code: "JI-EMP-005", lat: 23.0225, lng: 72.5715, acc: 19, addr: "Ahmedabad Corporate Office — Accounts Bay", eventType: "LOGIN", minsAgo: 225, deviceType: "Laptop", batteryLevel: 85, isCharging: true, networkType: "Wi-Fi (4G)", signalBars: 4 },
    { code: "JI-EMP-005", lat: 23.0226, lng: 72.5715, acc: 17, addr: "Ahmedabad Corporate Office — Accounts Bay", eventType: "HEARTBEAT", minsAgo: 115, deviceType: "Laptop", batteryLevel: 100, isCharging: true, networkType: "Wi-Fi (4G)", signalBars: 4 },
    // Suresh Thakor (Plant Supervisor - Mobile)
    { code: "JI-EMP-007", lat: 23.0466, lng: 72.6425, acc: 21, addr: "Thakkarbapanagar Manufacturing Plant", eventType: "LOGIN", minsAgo: 250, deviceType: "Mobile", batteryLevel: 60, isCharging: false, networkType: "Cellular (4G)", signalBars: 3 },
    { code: "JI-EMP-007", lat: 23.0469, lng: 72.6429, acc: 18, addr: "Mixer Line B, Thakkarbapanagar Plant", eventType: "HEARTBEAT", minsAgo: 11, deviceType: "Mobile", batteryLevel: 18, isCharging: false, networkType: "Cellular (3G)", signalBars: 2 },
  ];

  const rows = specs
    .map((s) => {
      const e = emp(s.code);
      if (!e) return null;
      return {
        userId: e.userId ?? fallbackUser.id,
        employeeId: e.id,
        latitude: s.lat,
        longitude: s.lng,
        accuracyMeters: s.acc,
        address: s.addr,
        eventType: s.eventType,
        deviceInfo: `${s.deviceType} (${s.networkType})`,
        deviceType: s.deviceType,
        batteryLevel: s.batteryLevel,
        isCharging: s.isCharging,
        networkType: s.networkType,
        signalBars: s.signalBars,
        capturedAt: agoMins(s.minsAgo),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (rows.length > 0) {
    await prisma.employeeLocationTrack.createMany({ data: rows });
  }
}

async function seedPhase3LeaveManagementDemoData(prisma: PrismaClient) {
  const today = dateOnly(new Date());
  const monthKey = getLeaveMonthKeyForDate(today);
  const prevMonthKey = getPrevLeaveMonthKey(monthKey);
  const monthLabel = getLeaveMonthBounds(monthKey).label;

  // 1. Ensure all 6 built-in policies + 1 Custom leave policy (Marriage Leave) + LeaveSettings + Holidays
  for (const lp of DEFAULT_LEAVE_POLICIES) {
    await prisma.leavePolicy.upsert({
      where: { code: lp.code },
      update: {
        colorHex: lp.colorHex,
        yearlyQuota: lp.yearlyQuota,
        accrualMode: lp.accrualMode,
        accrualPerMonth: lp.accrualPerMonth,
        carryForwardMax: lp.carryForwardMax,
        encashmentAllowed: lp.encashmentAllowed,
        encashmentMax: lp.encashmentMax,
        maxConsecutiveDays: lp.maxConsecutiveDays,
        minNoticeDays: lp.minNoticeDays,
        allowHalfDay: lp.allowHalfDay,
        documentRequiredAfterDays: lp.documentRequiredAfterDays,
        countSandwichDays: lp.countSandwichDays,
        allowProbation: lp.allowProbation,
      },
      create: {
        code: lp.code,
        leaveType: lp.leaveType,
        name: lp.name,
        description: lp.description,
        isCustom: false,
        colorHex: lp.colorHex,
        yearlyQuota: lp.yearlyQuota,
        accrualMode: lp.accrualMode,
        accrualPerMonth: lp.accrualPerMonth,
        carryForwardMax: lp.carryForwardMax,
        encashmentAllowed: lp.encashmentAllowed,
        encashmentMax: lp.encashmentMax,
        maxConsecutiveDays: lp.maxConsecutiveDays,
        minNoticeDays: lp.minNoticeDays,
        allowHalfDay: lp.allowHalfDay,
        isPaid: lp.isPaid,
        requiresDocument: lp.requiresDocument,
        documentRequiredAfterDays: lp.documentRequiredAfterDays,
        countSandwichDays: lp.countSandwichDays,
        allowProbation: lp.allowProbation,
        applicableGender: lp.applicableGender,
        proRataEnabled: lp.proRataEnabled,
        effectiveFrom: new Date("2026-04-01"),
      },
    });
  }

  await prisma.leavePolicy.upsert({
    where: { code: "MARRIAGE" },
    update: {
      yearlyQuota: 12,
      accrualMode: "MONTHLY",
      accrualPerMonth: 1,
      carryForwardMax: 0,
      encashmentAllowed: false,
      encashmentMax: 0,
      allowHalfDay: false,
      countSandwichDays: false,
      proRataEnabled: false,
    },
    create: {
      code: "MARRIAGE",
      leaveType: LeaveType.CUSTOM,
      name: "Marriage Leave",
      description: "Special paid leave for employee wedding.",
      isCustom: true,
      colorHex: "#ec4899",
      yearlyQuota: 12,
      accrualMode: "MONTHLY",
      accrualPerMonth: 1,
      carryForwardMax: 0,
      encashmentAllowed: false,
      encashmentMax: 0,
      maxConsecutiveDays: 5,
      minNoticeDays: 14,
      allowHalfDay: false,
      isPaid: true,
      requiresDocument: true,
      documentRequiredAfterDays: 0,
      countSandwichDays: false,
      allowProbation: false,
      applicableGender: "ALL",
      proRataEnabled: false,
      effectiveFrom: new Date("2026-04-01"),
    },
  });

  // Normalize any custom policies to monthly refresh (zero carry-forward)
  await prisma.leavePolicy.updateMany({
    where: { isCustom: true, deletedAt: null },
    data: {
      accrualMode: "MONTHLY",
      carryForwardMax: 0,
      encashmentAllowed: false,
      encashmentMax: 0,
      allowHalfDay: false,
      countSandwichDays: false,
    },
  });
  await prisma.leavePolicy.updateMany({
    where: { isCustom: true, deletedAt: null, accrualPerMonth: 0, yearlyQuota: { gt: 0 } },
    data: { accrualPerMonth: 1, yearlyQuota: 12 },
  });

  await prisma.leaveSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });

  // Set realistic minimum staffing thresholds per department
  await prisma.department.updateMany({
    where: { code: "PLT" },
    data: { minStaffingCount: 8, minStaffingPercent: 75 },
  });
  await prisma.department.updateMany({
    where: { code: "SLS" },
    data: { minStaffingCount: 3, minStaffingPercent: 60 },
  });

  // FY 2026-27 Holiday calendar
  const holidaySpecs = [
    { name: "Gujarat Foundation Day / Labour Day", date: "2026-05-01" },
    { name: "Independence Day", date: "2026-08-15" },
    { name: "Janmashtami", date: "2026-09-04" },
    { name: "Gandhi Jayanti", date: "2026-10-02" },
    { name: "Diwali", date: "2026-11-08" },
    { name: "Christmas Day", date: "2026-12-25" },
    { name: "Uttarayan (Makar Sankranti)", date: "2027-01-14" },
    { name: "Republic Day", date: "2027-01-26" },
    { name: "Holi / Dhuleti", date: "2027-03-22" },
  ];
  const existingHols = await prisma.holiday.count();
  if (existingHols === 0) {
    await prisma.holiday.createMany({
      data: holidaySpecs.map((h) => ({
        name: h.name,
        date: new Date(`${h.date}T00:00:00Z`),
        isOptional: false,
      })),
    });
  }

  const [policies, activeEmployees] = await Promise.all([
    prisma.leavePolicy.findMany({ where: { isActive: true, deletedAt: null } }),
    prisma.employee.findMany({
      where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
      orderBy: { empCode: "asc" },
    }),
  ]);
  const polByCode = new Map(policies.map((p) => [p.code, p]));
  const empByCode = new Map(activeEmployees.map((e) => [e.empCode, e]));

  // Clean up legacy FY ("2025-26" / "2026-27") seeded balances & ledgers so the monthly cycle is authoritative
  const legacyFyCount = await prisma.leaveBalance.count({
    where: { fyYear: { in: ["2025-26", "2026-27"] } },
  });
  if (legacyFyCount > 0) {
    await prisma.leaveBalance.deleteMany({
      where: { fyYear: { in: ["2025-26", "2026-27"] } },
    });
    await prisma.leaveLedger.deleteMany({
      where: { fyYear: { in: ["2025-26", "2026-27"] } },
    });
  }
  const legacyRequests = await prisma.leaveRequest.findMany({
    where: { fyYear: { in: ["2025-26", "2026-27"] } },
    select: { id: true, fromDate: true },
  });
  for (const lr of legacyRequests) {
    await prisma.leaveRequest.update({
      where: { id: lr.id },
      data: { fyYear: getLeaveMonthKeyForDate(lr.fromDate) },
    });
  }

  // Upgrade fractional / half-day leave rows from prior runs to whole integers
  const halfDayRequests = await prisma.leaveRequest.findMany({
    where: { OR: [{ isHalfDay: true }, { days: { lt: 1 } }] },
    select: { id: true },
  });
  for (const hr of halfDayRequests) {
    await prisma.leaveRequest.update({
      where: { id: hr.id },
      data: {
        fromDayPart: "FULL",
        toDayPart: "FULL",
        days: 1,
        paidDays: 1,
        lopDays: 0,
        calendarDays: 1,
        isHalfDay: false,
        halfDaySession: null,
        reason: "Dental & medical checkup",
      },
    });
    await prisma.leaveRequestDay.updateMany({
      where: { leaveRequestId: hr.id },
      data: { dayPart: "FULL", dayValue: 1, isPaid: true, isLop: false },
    });
  }

  const fractionalCycleCheck = await prisma.leaveBalance.findFirst({
    where: {
      fyYear: { in: [prevMonthKey, monthKey] },
      OR: [
        { policyCode: "SICK", allocated: { not: 1 } },
        { policyCode: "EARNED", allocated: { not: 2 } },
        { opening: { gt: 0 } },
        { carriedForward: { gt: 0 } },
      ],
    },
    select: { id: true },
  });
  if (fractionalCycleCheck || halfDayRequests.length > 0) {
    await prisma.leaveBalance.deleteMany({
      where: { fyYear: { in: [prevMonthKey, monthKey] } },
    });
    await prisma.leaveLedger.deleteMany({
      where: {
        fyYear: { in: [prevMonthKey, monthKey] },
        entryType: { not: "COMP_OFF_CREDIT" },
      },
    });
  }

  const reqCount = await prisma.leaveRequest.count();
  const compOffCount = await prisma.compOffCredit.count();

  // Upgrade cleanly: clear older starter leave requests if upgrading from Phase 1/2 (< 12)
  if (reqCount < 12) {
    await prisma.leaveRequest.deleteMany({});
  }

  const dStr = (offset: number) => addDays(today, offset);
  const nextWeekday = (startOffset: number, dowTarget: number) => {
    for (let i = startOffset; i < startOffset + 10; i++) {
      const d = addDays(today, i);
      if (d.getUTCDay() === dowTarget) return d;
    }
    return addDays(today, startOffset);
  };

  const empMgrSls = empByCode.get("JI-EMP-002")?.id;
  const empMgrPlt = empByCode.get("JI-EMP-006")?.id;
  const empHr = empByCode.get("JI-EMP-001")?.id;

  const cas = polByCode.get("CASUAL")!;
  const sick = polByCode.get("SICK")!;
  const earned = polByCode.get("EARNED")!;
  const unpaid = polByCode.get("UNPAID")!;
  const compOffPol = polByCode.get("COMP_OFF")!;
  const marriagePol = polByCode.get("MARRIAGE")!;

  const reqSpecs: Array<{
    code: string;
    pol: typeof cas;
    from: Date;
    to: Date;
    fromDayPart?: string;
    toDayPart?: string;
    days: number;
    paidDays: number;
    lopDays: number;
    isHalfDay?: boolean;
    halfDaySession?: string | null;
    reason: string;
    attachmentUrl?: string | null;
    status: ApprovalStatus;
    approvalStage: string;
    requiresHrApproval?: boolean;
    escalationReason?: string | null;
    approverId?: string | null;
    approverComment?: string | null;
    rejectionReasonCode?: string | null;
    cancellationStatus?: string;
    cancellationReason?: string | null;
  }> = [
    // 1. Overlapping team request #1 (Sales - Karan Shah)
    {
      code: "JI-EMP-003",
      pol: cas,
      from: dStr(3),
      to: dStr(4),
      days: 2,
      paidDays: 2,
      lopDays: 0,
      reason: "Family function in Vadodara",
      status: ApprovalStatus.PENDING,
      approvalStage: "MANAGER_PENDING",
      approverId: empMgrSls,
    },
    // 2. Overlapping team request #2 (Sales - Siddharth Trivedi overlapping Karan's dates!)
    {
      code: "JI-EMP-016",
      pol: cas,
      from: dStr(4),
      to: dStr(5),
      days: 2,
      paidDays: 2,
      lopDays: 0,
      reason: "Personal vehicle registration at RTO",
      status: ApprovalStatus.PENDING,
      approvalStage: "MANAGER_PENDING",
      approverId: empMgrSls,
    },
    // 3. Full-day Sick leave request (Priya Mehta - 1d Sick)
    {
      code: "JI-EMP-004",
      pol: sick,
      from: dStr(1),
      to: dStr(1),
      days: 1,
      paidDays: 1,
      lopDays: 0,
      reason: "Dental & medical checkup",
      status: ApprovalStatus.PENDING,
      approvalStage: "MANAGER_PENDING",
      approverId: empMgrSls,
    },
    // 4. Sick leave > 2 days WITH medical document (Bhavin Gohil - APPROVED)
    {
      code: "JI-EMP-011",
      pol: sick,
      from: dStr(-8),
      to: dStr(-6),
      days: 3,
      paidDays: 3,
      lopDays: 0,
      reason: "Viral fever recovery with doctor rest prescription",
      attachmentUrl: "/api/files/hrm/demo/medical-certificate-bhavin.pdf",
      status: ApprovalStatus.APPROVED,
      approvalStage: "COMPLETED",
      approverId: empMgrPlt,
      approverComment: "Medical certificate verified; rest well",
    },
    // 5. Over-quota request auto-converted to LOP (Dinesh Vaghela: 4d requested when 1d paid left -> 1P + 3L)
    {
      code: "JI-EMP-009",
      pol: cas,
      from: dStr(6),
      to: dStr(9),
      days: 4,
      paidDays: 1,
      lopDays: 3,
      reason: "Hometown agricultural work (excess converted to LOP)",
      status: ApprovalStatus.PENDING,
      approvalStage: "MANAGER_PENDING",
      approverId: empMgrPlt,
    },
    // 6. Approved multi-day Earned Leave active today (Jignesh Makwana)
    {
      code: "JI-EMP-013",
      pol: earned,
      from: dStr(-2),
      to: dStr(0),
      days: 3,
      paidDays: 3,
      lopDays: 0,
      reason: "Outstation personal travel",
      status: ApprovalStatus.APPROVED,
      approvalStage: "COMPLETED",
      approverId: empMgrPlt,
      approverComment: "Approved with handover to Suresh",
    },
    // 7. Long (>5d) Earned leave auto-escalated to HR (Suresh Thakor)
    {
      code: "JI-EMP-007",
      pol: earned,
      from: dStr(10),
      to: dStr(16),
      days: 6,
      paidDays: 6,
      lopDays: 0,
      reason: "Annual family pilgrimage trip",
      status: ApprovalStatus.PENDING,
      approvalStage: "HR_PENDING",
      requiresHrApproval: true,
      escalationReason: "DURATION_OVER_5D",
      approverId: empHr,
    },
    // 8. Cancelled leave request (Amit Joshi - previously approved & cancelled)
    {
      code: "JI-EMP-005",
      pol: cas,
      from: dStr(12),
      to: dStr(13),
      days: 2,
      paidDays: 2,
      lopDays: 0,
      reason: "Tax seminar attendance",
      status: ApprovalStatus.CANCELLED,
      approvalStage: "CANCELLED",
      cancellationStatus: "CANCELLED",
      cancellationReason: "Seminar rescheduled to next quarter",
      approverId: empHr,
    },
    // 9. Explicit Unpaid Leave / LOP in current month (Pravin Chavda - APPROVED)
    {
      code: "JI-EMP-014",
      pol: unpaid,
      from: dStr(-4),
      to: dStr(-3),
      days: 2,
      paidDays: 0,
      lopDays: 2,
      reason: "Urgent personal emergency",
      status: ApprovalStatus.APPROVED,
      approvalStage: "COMPLETED",
      approverId: empMgrPlt,
      approverComment: "Approved under LOP",
    },
    // 10. Approved future leave with PENDING_CANCELLATION request (Ramesh Solanki)
    {
      code: "JI-EMP-008",
      pol: cas,
      from: dStr(15),
      to: dStr(16),
      days: 2,
      paidDays: 2,
      lopDays: 0,
      reason: "School admission visit",
      status: ApprovalStatus.APPROVED,
      approvalStage: "COMPLETED",
      approverId: empMgrPlt,
      approverComment: "Approved",
      cancellationStatus: "PENDING_CANCELLATION",
      cancellationReason: "School date shifted to Saturday",
    },
    // 11. Rejected leave with reason code (Mukesh Rathod)
    {
      code: "JI-EMP-010",
      pol: cas,
      from: dStr(2),
      to: dStr(3),
      days: 2,
      paidDays: 2,
      lopDays: 0,
      reason: "Personal errands",
      status: ApprovalStatus.REJECTED,
      approvalStage: "REJECTED",
      approverId: empMgrPlt,
      rejectionReasonCode: "TEAM_UNDERSTAFFED",
      approverComment: "Night shift already short by 2 operators on those dates",
    },
    // 12. Monday/Friday short leave + Custom Marriage leave (Riddhi Pandya & Suresh/Amit)
    {
      code: "JI-EMP-017",
      pol: cas,
      from: nextWeekday(-14, 1), // Recent Monday
      to: nextWeekday(-14, 1),
      days: 1,
      paidDays: 1,
      lopDays: 0,
      reason: "Extended weekend travel",
      status: ApprovalStatus.APPROVED,
      approvalStage: "COMPLETED",
      approverId: empMgrSls,
      approverComment: "Approved",
    },
    {
      code: "JI-EMP-016",
      pol: marriagePol,
      from: dStr(20),
      to: dStr(24),
      days: 5,
      paidDays: 5,
      lopDays: 0,
      reason: "Own wedding ceremony",
      attachmentUrl: "/api/files/hrm/demo/wedding-card-siddharth.pdf",
      status: ApprovalStatus.APPROVED,
      approvalStage: "COMPLETED",
      approverId: empMgrSls,
      approverComment: "Congratulations! Approved",
    },
  ];

  if (reqCount < 12) {
    for (const spec of reqSpecs) {
      const empId = empByCode.get(spec.code)?.id;
      if (!empId) continue;

      const reqMonthKey = getLeaveMonthKeyForDate(spec.from);
      const created = await prisma.leaveRequest.create({
        data: {
          employeeId: empId,
          policyId: spec.pol.id,
          policyCode: spec.pol.code,
          leaveType: spec.pol.leaveType,
          fyYear: reqMonthKey,
          fromDate: spec.from,
          toDate: spec.to,
          fromDayPart: spec.fromDayPart ?? "FULL",
          toDayPart: spec.toDayPart ?? "FULL",
          calendarDays: spec.days,
          days: spec.days,
          paidDays: spec.paidDays,
          lopDays: spec.lopDays,
          isHalfDay: Boolean(spec.isHalfDay),
          halfDaySession: spec.halfDaySession ?? null,
          reason: spec.reason,
          attachmentUrl: spec.attachmentUrl ?? null,
          status: spec.status,
          approvalStage: spec.approvalStage,
          requiresHrApproval: Boolean(spec.requiresHrApproval),
          escalationReason: spec.escalationReason ?? null,
          escalatedToHrAt: spec.requiresHrApproval ? new Date() : null,
          approverId: spec.approverId ?? null,
          approverComment: spec.approverComment ?? null,
          rejectionReasonCode: spec.rejectionReasonCode ?? null,
          reviewedAt: spec.status === ApprovalStatus.APPROVED || spec.status === ApprovalStatus.REJECTED ? new Date() : null,
          cancellationStatus: spec.cancellationStatus ?? "NONE",
          cancellationReason: spec.cancellationReason ?? null,
          cancelledAt: spec.status === ApprovalStatus.CANCELLED ? new Date() : null,
        },
      });

      // Create LeaveRequestDay rows
      const totalDaysLoop = Math.max(
        1,
        Math.round((spec.to.getTime() - spec.from.getTime()) / 86_400_000) + 1
      );
      const dayRows = [];
      let remPaid = spec.paidDays;
      for (let k = 0; k < totalDaysLoop; k++) {
        const d = addDays(spec.from, k);
        const val = spec.isHalfDay ? 0.5 : 1;
        const isPaid = spec.pol.isPaid && remPaid >= val;
        if (isPaid) remPaid = Math.max(0, remPaid - val);
        dayRows.push({
          leaveRequestId: created.id,
          employeeId: empId,
          date: d,
          dayPart: spec.isHalfDay ? spec.halfDaySession || "FIRST_HALF" : "FULL",
          dayValue: spec.isHalfDay ? 0.5 : 1,
          isCounted: true,
          isPaid,
          isLop: !isPaid,
        });
      }
      await prisma.leaveRequestDay.createMany({ data: dayRows });
    }
  }

  // Ensure Monthly LeaveBalances for previous month and active month across all active employees
  const cycleKeys = [prevMonthKey, monthKey];
  const cycleRequests = await prisma.leaveRequest.findMany({
    where: {
      deletedAt: null,
      fyYear: { in: cycleKeys },
      status: { in: [ApprovalStatus.APPROVED, ApprovalStatus.PENDING] },
    },
    select: {
      employeeId: true,
      policyCode: true,
      fyYear: true,
      status: true,
      days: true,
      paidDays: true,
    },
  });

  const usageMap = new Map<string, { used: number; pending: number }>();
  for (const r of cycleRequests) {
    const k = `${r.employeeId}:${r.policyCode}:${r.fyYear}`;
    const cur = usageMap.get(k) ?? { used: 0, pending: 0 };
    if (r.status === ApprovalStatus.APPROVED) {
      cur.used += r.policyCode === "UNPAID" ? Number(r.days) : Number(r.paidDays);
    } else if (r.status === ApprovalStatus.PENDING) {
      cur.pending += Number(r.paidDays);
    }
    usageMap.set(k, cur);
  }

  const targetBalanceCodes = ["CASUAL", "SICK", "EARNED", "COMP_OFF", "UNPAID", "MARRIAGE"];
  for (const mKey of cycleKeys) {
    const isCurr = mKey === monthKey;
    for (let i = 0; i < activeEmployees.length; i++) {
      const emp = activeEmployees[i];
      for (const code of targetBalanceCodes) {
        const pol = polByCode.get(code);
        if (!pol) continue;
        const existing = await prisma.leaveBalance.findUnique({
          where: {
            employeeId_policyCode_fyYear: { employeeId: emp.id, policyCode: code, fyYear: mKey },
          },
        });
        if (!existing) {
          const mq = calculateMonthlyQuotaAllocation({
            yearlyQuota: Number(pol.yearlyQuota),
            accrualPerMonth: Number(pol.accrualPerMonth),
            joiningDate: emp.joiningDate,
            monthKey: mKey,
            proRataEnabled: pol.proRataEnabled,
          });
          const compOffBonus =
            isCurr &&
            code === "COMP_OFF" &&
            ["JI-EMP-007", "JI-EMP-008", "JI-EMP-011"].includes(emp.empCode)
              ? 1
              : 0;
          const opening = 0;
          const totalAlloc = mq.quota + compOffBonus;
          const reqUsage = usageMap.get(`${emp.id}:${code}:${mKey}`) ?? { used: 0, pending: 0 };
          const used = code === "UNPAID" ? reqUsage.used : Math.min(reqUsage.used, totalAlloc);
          const pending =
            code === "UNPAID"
              ? reqUsage.pending
              : Math.min(reqUsage.pending, Math.max(0, totalAlloc - used));
          const avail =
            code === "UNPAID" ? 0 : Math.max(0, totalAlloc - used - pending);

          await prisma.leaveBalance.create({
            data: {
              employeeId: emp.id,
              policyId: pol.id,
              policyCode: code,
              leaveType: pol.leaveType,
              fyYear: mKey,
              opening,
              carriedForward: opening,
              allocated: totalAlloc,
              accrued: totalAlloc,
              used,
              pending,
              available: avail,
            },
          });
        }
      }
    }
  }

  // Comp-Off Credits (3 credits: 2 active + 1 expiring soon)
  if (compOffCount === 0) {
    const coSpecs = [
      { code: "JI-EMP-007", workedOffset: -12, expOffset: 48, days: 1, reason: "Sunday Plant Boiler Preventive Maintenance" },
      { code: "JI-EMP-008", workedOffset: -20, expOffset: 40, days: 1, reason: "Holiday Emergency Dispatch Loading" },
      { code: "JI-EMP-011", workedOffset: -50, expOffset: 10, days: 1, reason: "Sunday QC Batch Testing Shift" },
    ];
    for (const co of coSpecs) {
      const empId = empByCode.get(co.code)?.id;
      if (!empId) continue;
      const credit = await prisma.compOffCredit.create({
        data: {
          employeeId: empId,
          workedDate: dStr(co.workedOffset),
          sourceType: "ATTENDANCE_RECORD",
          days: co.days,
          remainingDays: co.days,
          reason: co.reason,
          expiresAt: dStr(co.expOffset),
          status: "ACTIVE",
        },
      });
      await prisma.leaveLedger.create({
        data: {
          employeeId: empId,
          policyId: compOffPol.id,
          policyCode: "COMP_OFF",
          leaveType: LeaveType.COMP_OFF,
          fyYear: monthKey,
          entryType: "COMP_OFF_CREDIT",
          days: co.days,
          balanceAfter: co.days,
          reason: co.reason,
          referenceType: "COMP_OFF_CREDIT",
          referenceId: credit.id,
        },
      });
    }
  }

  // Monthly Ledger entries for sample employees if empty for active month
  const monthLedgerCount = await prisma.leaveLedger.count({ where: { fyYear: monthKey } });
  if (monthLedgerCount === 0) {
    const sampleEmps = activeEmployees.slice(0, 8);
    const entries = [];
    for (const emp of sampleEmps) {
      entries.push({
        employeeId: emp.id,
        policyId: cas.id,
        policyCode: "CASUAL",
        leaveType: LeaveType.CASUAL,
        fyYear: monthKey,
        entryType: "OPENING",
        days: 1,
        balanceAfter: 1,
        reason: `${monthLabel} Casual Leave monthly allocation`,
        referenceType: "MONTHLY_ALLOCATION",
      });
      entries.push({
        employeeId: emp.id,
        policyId: earned.id,
        policyCode: "EARNED",
        leaveType: LeaveType.EARNED,
        fyYear: monthKey,
        entryType: "ACCRUAL",
        days: 2,
        balanceAfter: 2,
        reason: `${monthLabel} Earned Leave monthly refresh`,
        referenceType: "MONTHLY_ACCRUAL_JOB",
      });
    }
    if (entries.length > 0) {
      await prisma.leaveLedger.createMany({ data: entries });
    }
  }
}

async function seedPhase4PayrollDemoData(prisma: PrismaClient) {
  await prisma.payrollSettings.upsert({
    where: { id: "default" },
    update: {
      pfWageCeiling: 25000,
      hourlyRateFormula: "GROSS_26_8",
      hourlyRateDivisorDays: 26,
      hourlyRateDivisorHours: 8,
      varianceAlertPercent: 20,
    },
    create: {
      id: "default",
      pfWageCeiling: 25000,
      hourlyRateFormula: "GROSS_26_8",
      hourlyRateDivisorDays: 26,
      hourlyRateDivisorHours: 8,
      varianceAlertPercent: 20,
    },
  });

  for (const tpl of DEFAULT_SALARY_TEMPLATES) {
    await prisma.salaryTemplate.upsert({
      where: { grade: tpl.grade },
      update: {},
      create: tpl,
    });
  }

  const activeEmployees = await prisma.employee.findMany({
    where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
    include: {
      salaryStructures: { where: { isCurrent: true }, take: 1 },
    },
    orderBy: { empCode: "asc" },
  });
  const byCode = new Map(activeEmployees.map((e) => [e.empCode, e]));

  // 1. Ensure SalaryStructure exists (with valid >=50% Basic default split) for all 24 active employees
  for (const emp of activeEmployees) {
    if (emp.salaryStructures.length === 0) {
      const split = calculateSalarySplitFromGross({ grossMonthly: 24000 });
      const pfEr = Math.round(Math.min(split.basic, 25000) * 0.12);
      await prisma.salaryStructure.create({
        data: {
          employeeId: emp.id,
          effectiveFrom: emp.joiningDate,
          isCurrent: true,
          basic: split.basic,
          hra: split.hra,
          conveyanceAllowance: split.conveyanceAllowance,
          medicalAllowance: split.medicalAllowance,
          specialAllowance: split.specialAllowance,
          grossMonthly: split.grossMonthly,
          pfApplicable: true,
          pfOnFullBasic: false,
          esiApplicable: split.grossMonthly <= 21000,
          ptApplicable: true,
          ctcMonthly: split.grossMonthly + pfEr,
          templateGrade: emp.grade || "L4",
          revisionReason: "Initial onboarding structure",
        },
      });
    }
  }

  const now = new Date();
  const curMonth = now.getUTCMonth() + 1;
  const curYear = now.getUTCFullYear();
  const prevDate = new Date(Date.UTC(curYear, curMonth - 2, 1));
  const pMonth = prevDate.getUTCMonth() + 1;
  const pYear = prevDate.getUTCFullYear();

  // 2. Ensure previous month PayrollRun is APPROVED (locked/read-only, with EPS/EPF split & employerCost)
  const prevRun = await prisma.payrollRun.findUnique({
    where: { month_year_cycleKey: { month: pMonth, year: pYear, cycleKey: "REGULAR" } },
    include: { items: true },
  });
  if (prevRun && prevRun.status !== PayrollRunStatus.APPROVED && prevRun.status !== PayrollRunStatus.PAID) {
    const emp1 = byCode.get("JI-EMP-001")?.id ?? null;
    const emp5 = byCode.get("JI-EMP-005")?.id ?? null;
    let totalErCost = 0;
    for (const it of prevRun.items) {
      const pfPeriod = resolvePfWageForPeriod({
        earnedBasic: Number(it.basicEarned),
        pfOnFullBasic: false,
        month: pMonth,
        year: pYear,
        ceilingBeforeSep17: DEFAULT_STANDARD_PAYROLL_RULES.pfCeilingBeforeSep17,
        ceilingFromSep17: DEFAULT_STANDARD_PAYROLL_RULES.pfCeilingFromSep17,
      });
      const pfEr = Number(it.pfEmployer);
      const eps = Math.min(pfEr, Math.round(pfPeriod.epsWage * 0.0833));
      const epf = Math.max(0, pfEr - eps);
      const erCost = Number(it.grossEarnings) + pfEr + Number(it.esiEmployer);
      totalErCost += erCost;
      await prisma.payrollItem.update({
        where: { id: it.id },
        data: { pfEmployerEps: eps, pfEmployerEpf: epf, employerCost: erCost },
      });
    }
    await prisma.payrollRun.update({
      where: { id: prevRun.id },
      data: {
        status: PayrollRunStatus.APPROVED,
        lockedAt: prevRun.lockedAt ?? new Date(Date.UTC(curYear, curMonth - 1, 2)),
        accountantConfirmedById: emp5,
        accountantConfirmedAt: new Date(Date.UTC(curYear, curMonth - 1, 2)),
        approvedById: emp1,
        totalEmployerCost: totalErCost,
        label: `Regular ${String(pMonth).padStart(2, "0")}/${pYear}`,
      },
    });
  }

  // Check if current month Draft Run already seeded
  const existingCurDraft = await prisma.payrollRun.findUnique({
    where: { month_year_cycleKey: { month: curMonth, year: curYear, cycleKey: "REGULAR" } },
  });
  if (existingCurDraft) return;

  // 3. Configure realistic warning / test cases for the Draft Run:
  // a) Missing bank detail: JI-EMP-012
  const emp12 = byCode.get("JI-EMP-012");
  if (emp12) {
    await prisma.employee.update({
      where: { id: emp12.id },
      data: { bankAccountNumber: null, bankIfsc: null, uanNumber: null },
    });
  }
  // b) Mid-month joiner (16th of current month): JI-EMP-015
  const emp15 = byCode.get("JI-EMP-015");
  if (emp15) {
    await prisma.employee.update({
      where: { id: emp15.id },
      data: { joiningDate: new Date(Date.UTC(curYear, curMonth - 1, 16)) },
    });
  }
  // c) Mid-month leaver (exitDate 18th of current month): JI-EMP-024
  const emp24 = byCode.get("JI-EMP-024");
  if (emp24) {
    await prisma.employee.update({
      where: { id: emp24.id },
      data: {
        status: EmployeeStatus.NOTICE_PERIOD,
        exitDate: new Date(Date.UTC(curYear, curMonth - 1, 18)),
      },
    });
  }
  // d) Approved overtime case: JI-EMP-007 (180 mins = 3h @ 2x)
  const emp07 = byCode.get("JI-EMP-007");
  if (emp07) {
    await prisma.attendanceRecord.updateMany({
      where: {
        employeeId: emp07.id,
        overtimeMinutes: { gt: 0 },
      },
      data: { overtimeApproved: true, overtimeApprovedById: byCode.get("JI-EMP-006")?.id ?? null },
    });
  }
  // e) Active Employee Loan: JI-EMP-008
  const emp08 = byCode.get("JI-EMP-008");
  if (emp08) {
    const loanCount = await prisma.employeeLoanAdvance.count({ where: { employeeId: emp08.id } });
    if (loanCount === 0) {
      await prisma.employeeLoanAdvance.create({
        data: {
          employeeId: emp08.id,
          type: "LOAN",
          amount: 24000,
          monthlyEmi: 4000,
          recoveredAmount: 0,
          remainingAmount: 24000,
          issuedDate: new Date(Date.UTC(curYear, curMonth - 1, 1)),
          startMonth: curMonth,
          startYear: curYear,
          approvalStatus: ApprovalStatus.APPROVED,
          approvedById: byCode.get("JI-EMP-001")?.id ?? null,
          approvedAt: new Date(),
          reason: "Home repair medical & family loan",
          status: "ACTIVE",
        },
      });
    }
  }
  // f) Tax declaration + CRM incentive: JI-EMP-003 (Karan Shah)
  const emp03 = byCode.get("JI-EMP-003");
  if (emp03) {
    await prisma.taxDeclaration.upsert({
      where: { employeeId_fyYear: { employeeId: emp03.id, fyYear: "2026-27" } },
      update: {},
      create: {
        employeeId: emp03.id,
        fyYear: "2026-27",
        taxRegime: "OLD",
        section80C: 120000,
        section80D: 25000,
        hraRentPaid: 144000,
        homeLoanInterest: 0,
        otherDeductions: 0,
        status: "VERIFIED",
      },
    });
    const incExists = await prisma.incentiveBonusEntry.count({
      where: { employeeId: emp03.id, month: curMonth, year: curYear },
    });
    if (incExists === 0) {
      await prisma.incentiveBonusEntry.create({
        data: {
          employeeId: emp03.id,
          month: curMonth,
          year: curYear,
          category: "SALES_INCENTIVE",
          sourceType: "CRM_WON_VALUE",
          crmWonValue: 450000,
          incentivePercent: 2.0,
          amount: 9000,
          description: "CRM Sales Incentive (2% on Rs.4,50,000 confirmed orders)",
          status: ApprovalStatus.APPROVED,
        },
      });
    }
  }

  // 4. Reload updated employees + create current month DRAFT PayrollRun with warnings
  const refreshedEmps = await prisma.employee.findMany({
    where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
    include: {
      shift: true,
      salaryStructures: { where: { isCurrent: true }, take: 1 },
    },
    orderBy: { empCode: "asc" },
  });

  const [loans, incentives, prevItems, attRecords] = await Promise.all([
    prisma.employeeLoanAdvance.findMany({
      where: { status: "ACTIVE", approvalStatus: ApprovalStatus.APPROVED },
    }),
    prisma.incentiveBonusEntry.findMany({
      where: { month: curMonth, year: curYear, status: ApprovalStatus.APPROVED, payrollItemId: null },
    }),
    prevRun ? Promise.resolve(prevRun.items) : Promise.resolve([]),
    prisma.attendanceRecord.findMany({
      where: {
        date: {
          gte: new Date(Date.UTC(curYear, curMonth - 1, 1)),
          lte: new Date(Date.UTC(curYear, curMonth, 0)),
        },
        overtimeApproved: true,
        overtimeMinutes: { gt: 0 },
      },
    }),
  ]);

  const prevNetMap = new Map(prevItems.map((i) => [i.employeeId, Number(i.netPay)]));
  const otMinsByEmp = new Map<string, number>();
  for (const r of attRecords) {
    otMinsByEmp.set(r.employeeId, (otMinsByEmp.get(r.employeeId) ?? 0) + r.overtimeMinutes);
  }
  const incByEmp = new Map<string, number>();
  for (const inc of incentives) {
    incByEmp.set(inc.employeeId, (incByEmp.get(inc.employeeId) ?? 0) + Number(inc.amount));
  }

  let sumGross = 0;
  let sumDed = 0;
  let sumNet = 0;
  let sumErCost = 0;
  const draftItemsData = [];

  for (const emp of refreshedEmps) {
    const struct = emp.salaryStructures[0];
    if (!struct) continue;

    const lopDays = emp.empCode === "JI-EMP-014" ? 2 : 0;
    const payable = calculateMonthlyPayableDays({
      month: curMonth,
      year: curYear,
      joiningDate: emp.joiningDate,
      exitDate: emp.exitDate,
      lopDays,
    });

    const basicEarned = Math.round(Number(struct.basic) * payable.payFactor);
    const hraEarned = Math.round(Number(struct.hra) * payable.payFactor);
    const allowancesEarned = Math.round(
      (Number(struct.conveyanceAllowance) +
        Number(struct.medicalAllowance) +
        Number(struct.specialAllowance) +
        Number(struct.otherAllowances)) *
        payable.payFactor
    );
    const pf = calculatePfContribution({
      pfApplicable: struct.pfApplicable,
      pfOnFullBasic: struct.pfOnFullBasic,
      earnedBasic: basicEarned,
      month: curMonth,
      year: curYear,
      ceilingBeforeSep17: DEFAULT_STANDARD_PAYROLL_RULES.pfCeilingBeforeSep17,
      ceilingFromSep17: DEFAULT_STANDARD_PAYROLL_RULES.pfCeilingFromSep17,
      employeePercent: DEFAULT_STANDARD_PAYROLL_RULES.pfEmployeePercent,
      employerPercent: DEFAULT_STANDARD_PAYROLL_RULES.pfEmployerPercent,
      edliPercent: DEFAULT_STANDARD_PAYROLL_RULES.pfEdliPercent,
      adminPercent: DEFAULT_STANDARD_PAYROLL_RULES.pfAdminPercent,
    });
    const ot = calculateOvertimePay({
      approvedOvertimeMinutes: otMinsByEmp.get(emp.id) ?? 0,
      grossMonthly: Number(struct.grossMonthly),
      basicMonthly: Number(struct.basic),
      calendarDaysInMonth: payable.calendarDays,
      empGroup: emp.empGroup,
      employmentType: emp.employmentType,
      overtimeEligible: true,
      shiftDivisorDays: DEFAULT_STANDARD_PAYROLL_RULES.overtimeDivisorDays,
      shiftDivisorHours: DEFAULT_STANDARD_PAYROLL_RULES.overtimeDivisorHours,
      shiftMultiplier: DEFAULT_STANDARD_PAYROLL_RULES.overtimeMultiplier,
    });
    const bonus = incByEmp.get(emp.id) ?? 0;
    const grossEarnings = basicEarned + hraEarned + allowancesEarned + ot.overtimePay + bonus;

    const esi = calculateEsiContribution({
      esiApplicable: struct.esiApplicable,
      structureGrossMonthly: Number(struct.grossMonthly),
      earnedGrossForEsi: grossEarnings,
      wasEligibleEarlierInPeriod: false,
    });
    const pt = calculateProfessionalTax({
      ptApplicable: struct.ptApplicable,
      earnedGross: grossEarnings,
      slabs: DEFAULT_GUJARAT_PT_SLABS,
    });
    const tds = grossEarnings > 50000 ? 2500 : 0;
    const empLoans = loans
      .filter((l) => l.employeeId === emp.id)
      .map((l) => ({
        id: l.id,
        type: l.type,
        monthlyEmi: Number(l.monthlyEmi),
        remainingAmount: Number(l.remainingAmount),
        startMonth: l.startMonth,
        startYear: l.startYear,
        status: l.status,
        approvalStatus: l.approvalStatus,
      }));
    const loanCalc = calculateLoanDeductionForRun({
      loans: empLoans,
      month: curMonth,
      year: curYear,
    });

    const totalDed =
      pf.pfEmployee + esi.esiEmployee + pt + tds + loanCalc.totalDeduction;
    const netPay = grossEarnings - totalDed;
    const erCost =
      grossEarnings +
      pf.pfEmployerTotal +
      pf.pfEmployerEdli +
      pf.pfEmployerAdmin +
      esi.esiEmployer;

    const prevNet = prevNetMap.get(emp.id);
    const variancePercent =
      prevNet && prevNet > 0 ? roundTwo(((netPay - prevNet) / prevNet) * 100) : null;

    const warnings: string[] = [];
    if (!emp.bankAccountNumber || !emp.bankIfsc) warnings.push("MISSING_BANK_DETAILS");
    if (struct.pfApplicable && !emp.uanNumber) warnings.push("MISSING_UAN");
    if (payable.isMidMonthJoiner) warnings.push("MID_MONTH_JOINER_PRORATED");
    if (payable.isMidMonthLeaver) warnings.push("MID_MONTH_LEAVER_PRORATED");
    if (variancePercent !== null && Math.abs(variancePercent) > 20) {
      warnings.push(`HIGH_MOM_VARIANCE_${variancePercent > 0 ? "+" : ""}${variancePercent}%`);
    }

    const isHeld = emp.empCode === "JI-EMP-014";
    const holdReason = isHeld ? "Pending gate asset verification" : null;

    sumGross += grossEarnings;
    sumDed += totalDed;
    sumNet += netPay;
    sumErCost += erCost;

    draftItemsData.push({
      employeeId: emp.id,
      workingDays: payable.calendarDays,
      presentDays: payable.paidDays,
      paidLeaveDays: 0,
      lopDays: payable.lopDays,
      overtimeHours: ot.overtimeHours,
      basicEarned,
      hraEarned,
      allowancesEarned,
      overtimePay: ot.overtimePay,
      incentiveBonus: bonus,
      grossEarnings,
      pfEmployee: pf.pfEmployee,
      pfEmployer: pf.pfEmployerTotal,
      pfEmployerEps: pf.pfEmployerEps,
      pfEmployerEpf: pf.pfEmployerEpf,
      esiEmployee: esi.esiEmployee,
      esiEmployer: esi.esiEmployer,
      professionalTax: pt,
      tds,
      loanEmiDeducted: loanCalc.totalDeduction,
      totalDeductions: totalDed,
      netPay,
      employerCost: erCost,
      variancePercent,
      isHeld,
      holdReason,
      warningsJson: warnings as Prisma.InputJsonValue,
    });
  }

  await prisma.payrollRun.create({
    data: {
      month: curMonth,
      year: curYear,
      runType: "REGULAR",
      cycleKey: "REGULAR",
      label: `Draft ${String(curMonth).padStart(2, "0")}/${curYear}`,
      status: PayrollRunStatus.DRAFT,
      totalEmployees: draftItemsData.length,
      totalGross: sumGross,
      totalDeductions: sumDed,
      totalNetPay: sumNet,
      totalEmployerCost: sumErCost,
      items: { create: draftItemsData },
    },
  });
}

async function seedPhase6ExpensesDemoData(prisma: PrismaClient) {
  await prisma.expensePolicySettings.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      vehicleRatesJson: DEFAULT_VEHICLE_RATES as unknown as Prisma.InputJsonValue,
      cityTierRatesJson: DEFAULT_CITY_TIER_RATES as unknown as Prisma.InputJsonValue,
      categoryRulesJson: DEFAULT_CATEGORY_RULES as unknown as Prisma.InputJsonValue,
      departmentBudgetsJson: {
        Sales: 120000,
        Production: 65000,
        "Store & Dispatch": 35000,
        "Accounts & Finance": 25000,
        "Human Resources": 25000,
      } as Prisma.InputJsonValue,
      changeHistoryJson: [] as Prisma.InputJsonValue,
    },
  });

  const existingBatch = await prisma.expensePayoutBatch.findFirst({ where: { batchNumber: "PAY-EXP-2026-101" } });
  const emps = await prisma.employee.findMany({ where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } }, orderBy: { empCode: "asc" } });
  if (emps.length < 6) return;

  const salesEmp = emps.find((e) => e.empGroup === EmployeeGroup.FIELD) ?? emps[2];
  const mgrEmp = emps.find((e) => e.hrmRole === HrmRole.MANAGER) ?? emps[1];
  const acctEmp = emps.find((e) => e.hrmRole === HrmRole.ACCOUNTANT) ?? emps[4];
  const fv = await prisma.fieldVisit.findFirst({ orderBy: { visitDate: "desc" } });
  const cust = await prisma.customer.findFirst({ where: { deletedAt: null } });
  const now = new Date();
  const d = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);

  // 1 Payout Batch
  const batch =
    existingBatch ??
    (await prisma.expensePayoutBatch.create({
      data: {
        batchNumber: "PAY-EXP-2026-101",
        payoutDate: d(3),
        paymentRef: "NEFT-HDFC-261203-041",
        paymentMode: "BANK_BATCH",
        totalAmount: 14850,
        claimCount: 3,
        advanceCount: 1,
        notes: "Monthly Vendor & Tour Reimbursement Settlement Batch #1",
      },
    }));

  // 2 Open Travel Advances
  const existingAdvCount = await prisma.travelAdvance.count();
  if (existingAdvCount < 2) {
    await prisma.travelAdvance.upsert({
      where: { advanceNumber: "ADV-2026-0201" },
      update: {},
      create: {
        advanceNumber: "ADV-2026-0201",
        employeeId: salesEmp.id,
        amount: 6000,
        settledAmount: 1800,
        purpose: "Saurashtra Dealer Visit & Sample Demo Tour",
        expectedFromDate: d(12),
        expectedToDate: d(9),
        status: ExpenseStatus.PAID,
        paidAt: d(13),
        paymentRef: "NEFT-HDFC-261203-041",
        payoutBatchId: batch.id,
      },
    });
    await prisma.travelAdvance.upsert({
      where: { advanceNumber: "ADV-2026-0202" },
      update: {},
      create: {
        advanceNumber: "ADV-2026-0202",
        employeeId: emps[3].id,
        amount: 4500,
        settledAmount: 0,
        purpose: "Vadodara & Ankleshwar Industrial Client Visit",
        expectedFromDate: d(4),
        expectedToDate: d(2),
        status: ExpenseStatus.PAID,
        paidAt: d(5),
        paymentRef: "UPI-JI-261201-77",
      },
    });
  }

  // 15 Expense Claims across all statuses & edge cases
  const hasSeed15 = await prisma.expenseClaim.findUnique({ where: { claimNumber: "EXP-2026-6001" } });
  if (!hasSeed15) {
    const demoSpecs: Array<{
      num: string;
      empId: string;
      title: string;
      cat: ExpenseCategory;
      daysAgo: number;
      amt: number;
      appAmt: number;
      status: ExpenseStatus;
      flags: Array<{ code: string; severity: string; message: string }>;
      vendor: string;
      receiptHash?: string;
      fvId?: string | null;
      custId?: string | null;
      lineStatus?: string;
      lineReason?: string;
      km?: number;
      gpsKm?: number;
      paid?: boolean;
    }> = [
      { num: "EXP-2026-6001", empId: salesEmp.id, title: "Field Visit Fuel — Nikol to Sanand Dealer", cat: ExpenseCategory.FUEL, daysAgo: 2, amt: 620, appAmt: 620, status: ExpenseStatus.PENDING_MANAGER, flags: [], vendor: "IndianOil Highway Pump", receiptHash: "hash-6001", fvId: fv?.id ?? null, custId: cust?.id ?? null, km: 62, gpsKm: 54 },
      { num: "EXP-2026-6002", empId: emps[3].id, title: "Duplicate Receipt Test Bill (HPCL)", cat: ExpenseCategory.FUEL, daysAgo: 3, amt: 1450, appAmt: 1450, status: ExpenseStatus.PENDING_MANAGER, flags: [{ code: "DUPLICATE_RECEIPT_HASH", severity: "WARN", message: "Receipt matches already-submitted receipt in EXP-2026-6003." }], vendor: "HPCL Sarkhej", receiptHash: "dup-bill-sha256-8881", custId: cust?.id ?? null },
      { num: "EXP-2026-6003", empId: emps[3].id, title: "Sarkhej Dealer Fuel Refill (Original)", cat: ExpenseCategory.FUEL, daysAgo: 6, amt: 1450, appAmt: 1450, status: ExpenseStatus.APPROVED, flags: [], vendor: "HPCL Sarkhej", receiptHash: "dup-bill-sha256-8881", custId: cust?.id ?? null },
      { num: "EXP-2026-6004", empId: salesEmp.id, title: "Over-Limit Hotel Stay in Mumbai", cat: ExpenseCategory.LODGING, daysAgo: 4, amt: 14500, appAmt: 14500, status: ExpenseStatus.PENDING_ACCOUNTS, flags: [{ code: "OVER_CATEGORY_LIMIT", severity: "WARN", message: "Line 1 (LODGING): Rs.14500 exceeds claim limit for Grade." }], vendor: "Hotel Grand Mumbai", receiptHash: "hash-6004", custId: cust?.id ?? null },
      { num: "EXP-2026-6005", empId: emps[5].id, title: "Client Lunch Without Receipt (Over Rs.200)", cat: ExpenseCategory.FOOD, daysAgo: 1, amt: 680, appAmt: 680, status: ExpenseStatus.PENDING_MANAGER, flags: [{ code: "MISSING_RECEIPT", severity: "WARN", message: "Receipt required above Rs.200." }], vendor: "Sankalp Restaurant" },
      { num: "EXP-2026-6006", empId: salesEmp.id, title: "Reduced-Amount Dealer Dinner Approval", cat: ExpenseCategory.CLIENT_MEETING, daysAgo: 7, amt: 3400, appAmt: 2400, status: ExpenseStatus.APPROVED, flags: [], vendor: "Courtyard Dining", receiptHash: "hash-6006", custId: cust?.id ?? null, lineStatus: "REDUCED", lineReason: "Capped alcohol/extra guests per company policy" },
      { num: "EXP-2026-6007", empId: emps[2].id, title: "Sample Tile Adhesive Courier Dispatch", cat: ExpenseCategory.COURIER_POSTAGE, daysAgo: 8, amt: 1240, appAmt: 1240, status: ExpenseStatus.PAID, flags: [], vendor: "BlueDart Express", receiptHash: "hash-6007", custId: cust?.id ?? null, paid: true },
      { num: "EXP-2026-6008", empId: emps[6].id, title: "Plant Packaging Consumables Emergency", cat: ExpenseCategory.OTHER, daysAgo: 9, amt: 2850, appAmt: 2850, status: ExpenseStatus.PAID, flags: [], vendor: "Naroda Hardware Mart", receiptHash: "hash-6008", paid: true },
      { num: "EXP-2026-6009", empId: salesEmp.id, title: "Highway Toll & Parking Pass (Bharuch)", cat: ExpenseCategory.PARKING_TOLL, daysAgo: 10, amt: 760, appAmt: 760, status: ExpenseStatus.PAID, flags: [], vendor: "NHAI FASTag", receiptHash: "hash-6009", paid: true },
      { num: "EXP-2026-6010", empId: emps[7].id, title: "Outstation Demo Material Bulk Kit", cat: ExpenseCategory.SAMPLE_MATERIAL, daysAgo: 3, amt: 28500, appAmt: 28500, status: ExpenseStatus.PENDING_HR, flags: [{ code: "OVER_CATEGORY_LIMIT", severity: "WARN", message: "Requires Stage 3 HR/Admin approval (> Rs.25,000)." }], vendor: "Joyous Demo Depot", receiptHash: "hash-6010", custId: cust?.id ?? null },
      { num: "EXP-2026-6011", empId: emps[8].id, title: "Train Ticket Surat Client Follow-up", cat: ExpenseCategory.TRAVEL, daysAgo: 5, amt: 1120, appAmt: 1120, status: ExpenseStatus.SENT_BACK, flags: [], vendor: "IRCTC", receiptHash: "hash-6011" },
      { num: "EXP-2026-6012", empId: emps[2].id, title: "Mobile & Field Data Recharge", cat: ExpenseCategory.COMMUNICATION, daysAgo: 2, amt: 599, appAmt: 599, status: ExpenseStatus.DRAFT, flags: [], vendor: "Jio Business", receiptHash: "hash-6012" },
      { num: "EXP-2026-6013", empId: emps[9].id, title: "Unapproved Personal Cab Expense", cat: ExpenseCategory.TRAVEL, daysAgo: 11, amt: 1950, appAmt: 0, status: ExpenseStatus.REJECTED, flags: [{ code: "NO_ATTENDANCE_ON_DATE", severity: "WARN", message: "No field visit or attendance logged on claim date." }], vendor: "Uber India" },
      { num: "EXP-2026-6014", empId: emps[4].id, title: "Withdrawn Duplicate Draft Claim", cat: ExpenseCategory.FOOD, daysAgo: 4, amt: 320, appAmt: 320, status: ExpenseStatus.WITHDRAWN, flags: [], vendor: "Havmor" },
      { num: "EXP-2026-6015", empId: emps[5].id, title: "Clean Office Stationery & Courier Pack", cat: ExpenseCategory.COURIER_POSTAGE, daysAgo: 1, amt: 480, appAmt: 480, status: ExpenseStatus.PENDING_MANAGER, flags: [], vendor: "DTDC Express", receiptHash: "hash-6015" },
    ];

    for (const spec of demoSpecs) {
      await prisma.expenseClaim.create({
        data: {
          claimNumber: spec.num,
          employeeId: spec.empId,
          title: spec.title,
          category: spec.cat,
          expenseDate: d(spec.daysAgo),
          amount: spec.amt,
          approvedAmount: spec.appAmt,
          netPayableAmount: spec.appAmt,
          description: spec.title,
          fieldVisitId: spec.fvId ?? null,
          customerId: spec.custId ?? null,
          policyFlagsJson: spec.flags as unknown as Prisma.InputJsonValue,
          hasBlockFlags: false,
          status: spec.status,
          submittedAt: spec.status !== ExpenseStatus.DRAFT ? d(spec.daysAgo) : null,
          escalatedAt: spec.num === "EXP-2026-6004" ? d(1) : null,
          managerId: spec.status === ExpenseStatus.PENDING_ACCOUNTS || spec.status === ExpenseStatus.PENDING_HR || spec.status === ExpenseStatus.APPROVED || spec.status === ExpenseStatus.PAID ? mgrEmp.id : null,
          managerReviewedAt: spec.status !== ExpenseStatus.PENDING_MANAGER && spec.status !== ExpenseStatus.DRAFT ? d(Math.max(0, spec.daysAgo - 1)) : null,
          accountsId: spec.status === ExpenseStatus.APPROVED || spec.status === ExpenseStatus.PAID ? acctEmp.id : null,
          accountsReviewedAt: spec.status === ExpenseStatus.APPROVED || spec.status === ExpenseStatus.PAID ? d(Math.max(0, spec.daysAgo - 1)) : null,
          paidAt: spec.paid ? d(3) : null,
          payoutRef: spec.paid ? "NEFT-HDFC-261203-041" : null,
          payoutMode: spec.paid ? "BANK_BATCH" : null,
          payoutBatchId: spec.paid ? batch.id : null,
          lines: {
            create: [
              {
                lineDate: d(spec.daysAgo),
                category: spec.cat,
                amount: spec.amt,
                approvedAmount: spec.appAmt,
                vendorName: spec.vendor,
                description: spec.title,
                fieldVisitId: spec.fvId ?? null,
                customerId: spec.custId ?? null,
                claimedKm: spec.km ?? null,
                gpsRefKm: spec.gpsKm ?? null,
                perKmRate: spec.km ? 10 : null,
                status: spec.lineStatus || (spec.status === ExpenseStatus.REJECTED ? "REJECTED" : spec.status === ExpenseStatus.APPROVED || spec.status === ExpenseStatus.PAID ? "APPROVED" : "PENDING"),
                decisionReason: spec.lineReason ?? null,
                receiptsJson: spec.receiptHash
                  ? ([{ url: `/api/files/hrm/employees/${spec.empId}/expenses/${spec.num}.jpg`, fileName: `${spec.num}.jpg`, fileHash: spec.receiptHash }] as unknown as Prisma.InputJsonValue)
                  : ([] as unknown as Prisma.InputJsonValue),
              },
            ],
          },
        },
      });
    }
  }
}

async function seedPhase7ReportsDemoData(prisma: PrismaClient) {
  await prisma.hrReportSettings.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      minGroupSizeForAnonymity: 5,
      monthlyOvertimeLimitHours: 48,
      largeExportRowThreshold: 200,
      payrollMonthlyBudget: 760000,
    },
  });

  // 1. Set sanctionedStrength on active departments for vacancy tracking
  const strengthMap: Record<string, number> = {
    SLS: 7,
    PRD: 9,
    STR: 4,
    ACC: 4,
    ADM: 2,
    FLD: 7,
  };
  const depts = await prisma.department.findMany();
  for (const dep of depts) {
    if (dep.sanctionedStrength === null && strengthMap[dep.code]) {
      await prisma.department.update({
        where: { id: dep.id },
        data: { sanctionedStrength: strengthMap[dep.code] },
      });
    }
  }

  const adminUser = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" } });
  const activeEmps = await prisma.employee.findMany({
    where: { deletedAt: null, status: { not: EmployeeStatus.EXITED } },
    select: { id: true },
  });
  const empCount = activeEmps.length || 24;

  // 2. Backfill 12 months of historical PAID PayrollRuns + HrReportDailySummary for trend charts
  const now = new Date();
  const curY = now.getUTCFullYear();
  const curM = now.getUTCMonth();

  for (let i = 11; i >= 0; i--) {
    const dt = new Date(Date.UTC(curY, curM - i, 1));
    const m = dt.getUTCMonth() + 1;
    const y = dt.getUTCFullYear();

    const existingRun = await prisma.payrollRun.findUnique({
      where: { month_year_cycleKey: { month: m, year: y, cycleKey: "REGULAR" } },
    });

    const baseGross = 612000 + (11 - i) * 7500;
    const erCost = Math.round(baseGross * 0.085);
    const ded = Math.round(baseGross * 0.095);
    const net = baseGross - ded;

    if (!existingRun && i > 0) {
      await prisma.payrollRun.create({
        data: {
          month: m,
          year: y,
          runType: "REGULAR",
          cycleKey: "REGULAR",
          label: `Regular Payroll — ${String(m).padStart(2, "0")}/${y}`,
          status: PayrollRunStatus.PAID,
          totalEmployees: empCount,
          totalGross: baseGross,
          totalDeductions: ded,
          totalNetPay: net,
          totalEmployerCost: erCost,
          lockedAt: new Date(Date.UTC(y, m, 2)),
          paidAt: new Date(Date.UTC(y, m, 5)),
          paymentDate: new Date(Date.UTC(y, m, 5)),
          paymentRef: `NEFT-JI-${y}${String(m).padStart(2, "0")}`,
        },
      });
    }

    const grossForCache = existingRun ? Number(existingRun.totalGross) : baseGross;
    const netForCache = existingRun ? Number(existingRun.totalNetPay) : net;
    const erForCache = existingRun ? Number(existingRun.totalEmployerCost) : erCost;

    await prisma.hrReportDailySummary.upsert({
      where: { summaryMonth_summaryYear_departmentKey: { summaryMonth: m, summaryYear: y, departmentKey: "ALL" } },
      update: {},
      create: {
        summaryMonth: m,
        summaryYear: y,
        departmentKey: "ALL",
        headcountTotal: Math.max(18, empCount - Math.floor(i / 4)),
        activeCount: Math.max(18, empCount - Math.floor(i / 4)),
        joinersCount: i % 3 === 0 ? 2 : 1,
        leaversCount: i % 4 === 1 ? 1 : 0,
        attritionRate: i % 4 === 1 ? 4.17 : 0,
        presentDays: empCount * 22 - (i % 5) * 3,
        absentDays: 14 + (i % 6) * 2,
        lateDays: 18 + (i % 4) * 3,
        overtimeHours: 92 + (i % 5) * 14,
        overtimeCost: (92 + (i % 5) * 14) * 245,
        payrollGross: grossForCache,
        payrollNet: netForCache,
        payrollEmployerCost: erForCache,
        expenseSpend: 28000 + (i % 5) * 4200,
        generatedAt: now,
      },
    });
  }

  // 3. Seed Saved Filter Views, Custom Reports & Scheduled Reports
  if (!adminUser) return;
  const existingCustom = await prisma.hrCustomReport.findFirst({ where: { name: "Active Workforce Roster by Location" } });
  if (!existingCustom) {
    await prisma.hrSavedReportView.createMany({
      data: [
        { name: "This FY — Full Company", ownerId: adminUser.id, filtersJson: { preset: "THIS_FY" }, isShared: true },
        { name: "Last Month — Plant Operations", ownerId: adminUser.id, filtersJson: { preset: "LAST_MONTH" }, isShared: true },
      ],
    });
    await prisma.hrCustomReport.createMany({
      data: [
        {
          name: "Active Workforce Roster by Location",
          description: "Whitelisted directory export grouped by location",
          dataSource: "EMPLOYEES",
          columnsJson: ["empCode", "fullName", "departmentName", "locationName", "employmentType", "grade"],
          filtersJson: { preset: "THIS_MONTH" },
          groupBy: "locationName",
          chartType: "BAR",
          visibility: "ROLE_SHARED",
          createdById: adminUser.id,
        },
        {
          name: "Monthly Payroll Summary & Deductions",
          description: "Restricted to HR Admin & Accountant roles",
          dataSource: "PAYROLL_SUMMARY",
          columnsJson: ["empCode", "employeeName", "departmentName", "grossEarnings", "totalDeductions", "netPay"],
          filtersJson: { preset: "THIS_MONTH" },
          groupBy: "departmentName",
          chartType: "BAR",
          visibility: "PRIVATE",
          createdById: adminUser.id,
        },
      ],
    });
    const sched = await prisma.hrScheduledReport.create({
      data: {
        name: "Weekly HR Executive Digest",
        reportKey: "OVERVIEW",
        frequency: "WEEKLY",
        format: "EXCEL",
        filtersJson: { preset: "THIS_MONTH" },
        recipientUserIdsJson: [adminUser.id],
        isActive: true,
        createdById: adminUser.id,
        lastRunAt: new Date(now.getTime() - 2 * 86_400_000),
        nextRunAt: new Date(now.getTime() + 5 * 86_400_000),
      },
    });
    await prisma.hrScheduledReportRun.create({
      data: {
        scheduleId: sched.id,
        status: "SUCCESS",
        rowCount: 12,
        deliveredCount: 1,
        skippedCount: 0,
        ranAt: new Date(now.getTime() - 2 * 86_400_000),
      },
    });
  }
}
