import { hasPermission, ownershipWhereFilter } from "@/lib/rbac";
import {
  ApprovalStatus,
  EmployeeStatus,
  ExpenseStatus,
  PayrollRunStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { roundTwo } from "@/modules/hrm/payroll/calculations";
import { HrmActor, canProcessPayments, isAccountantOrHr, isHrAdmin, isManagerOrHr } from "@/modules/hrm/rbac";
import {
  calculateAdvanceSettlement,
  calculateHaversineKm,
  CategoryPolicyRule,
  checkClaimDateWindow,
  checkDistanceMismatch,
  DEFAULT_CATEGORY_RULES,
  DEFAULT_CITY_TIER_RATES,
  DEFAULT_VEHICLE_RATES,
  detectDuplicatesInLines,
  evaluateGradeAdjustedCategoryLimits,
  ExpenseLineMeta,
  PolicyFlagItem,
  resolveEligiblePayrollMonthForClaim,
} from "@/modules/hrm/expenses/calculations";

export async function ensureExpensePolicySettings() {
  return prisma.expensePolicySettings.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      vehicleRatesJson: DEFAULT_VEHICLE_RATES,
      cityTierRatesJson: DEFAULT_CITY_TIER_RATES,
      categoryRulesJson: DEFAULT_CATEGORY_RULES as unknown as Prisma.InputJsonValue,
      departmentBudgetsJson: {
        Sales: 120000,
        Production: 65000,
        "Store & Dispatch": 35000,
        "Accounts & Finance": 25000,
        "Human Resources": 25000,
      },
      changeHistoryJson: [],
    },
  });
}

export interface ExpenseLineDraft {
  lineDate: string;
  category: string;
  amount: number;
  gstAmount?: number;
  vendorName?: string | null;
  description?: string | null;
  paymentMode?: string;
  fieldVisitId?: string | null;
  customerId?: string | null;
  travelAdvanceId?: string | null;
  vehicleType?: string | null;
  odometerStart?: number | null;
  odometerEnd?: number | null;
  claimedKm?: number | null;
  cityTier?: string | null;
  noReceipt?: boolean;
  noReceiptReason?: string | null;
  meta?: ExpenseLineMeta | null;
  receipts?: Array<{ url: string; fileName: string; fileHash: string; mimeType?: string; size?: number }>;
}

/**
 * Auto-runs all Expense Policy checks against live Attendance, Leave, Field Visits & Claim history.
 */
export async function evaluateClaimPolicyChecks(params: {
  employee: { id: string; grade: string | null };
  lines: ExpenseLineDraft[];
  excludeClaimId?: string;
  hasWeekendWorkReason?: boolean;
}) {
  const policy = await ensureExpensePolicySettings();
  const categoryRules = (policy.categoryRulesJson ?? DEFAULT_CATEGORY_RULES) as unknown as Record<
    string,
    CategoryPolicyRule
  >;
  const noReceiptLimit = Number(policy.noReceiptLimit);
  const windowDays = policy.claimWindowDays;
  const distThresh = policy.distanceMismatchPercent;
  const now = new Date();

  const dates = params.lines.map((l) => new Date(`${l.lineDate.slice(0, 10)}T00:00:00Z`));
  const minDate = new Date(Math.min(...dates.map((d) => d.getTime())));
  const maxDate = new Date(Math.max(...dates.map((d) => d.getTime())));
  const monthStart = new Date(Date.UTC(maxDate.getUTCFullYear(), maxDate.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(maxDate.getUTCFullYear(), maxDate.getUTCMonth() + 1, 0));

  const fieldVisitIds = params.lines.map((l) => l.fieldVisitId).filter((x): x is string => Boolean(x));

  const [existingClaims, hashCheckClaims, attendanceRows, leaveRows, holidays, fieldVisits] = await Promise.all([
    prisma.expenseClaim.findMany({
      where: {
        employeeId: params.employee.id,
        status: { notIn: [ExpenseStatus.DRAFT, ExpenseStatus.WITHDRAWN, ExpenseStatus.REJECTED] },
        expenseDate: { gte: monthStart, lte: monthEnd },
        ...(params.excludeClaimId ? { id: { not: params.excludeClaimId } } : {}),
      },
      include: { lines: true },
    }),
    prisma.expenseClaim.findMany({
      where: {
        status: { notIn: [ExpenseStatus.REJECTED, ExpenseStatus.WITHDRAWN] },
        ...(params.excludeClaimId ? { id: { not: params.excludeClaimId } } : {}),
      },
      select: {
        claimNumber: true,
        expenseDate: true,
        amount: true,
        employeeId: true,
        lines: {
          select: {
            lineDate: true,
            amount: true,
            vendorName: true,
            receiptsJson: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 400,
    }),
    prisma.attendanceRecord.findMany({
      where: { employeeId: params.employee.id, date: { gte: minDate, lte: maxDate } },
    }),
    prisma.leaveRequest.findMany({
      where: {
        employeeId: params.employee.id,
        deletedAt: null,
        status: ApprovalStatus.APPROVED,
        fromDate: { lte: maxDate },
        toDate: { gte: minDate },
      },
    }),
    prisma.holiday.findMany({ where: { date: { gte: minDate, lte: maxDate } } }),
    fieldVisitIds.length > 0
      ? prisma.fieldVisit.findMany({
          where: { id: { in: fieldVisitIds } },
          select: { id: true, employeeId: true, visitDate: true, latitude: true, longitude: true, customerName: true },
        })
      : [],
  ]);

  const attMap = new Map(attendanceRows.map((a) => [a.date.toISOString().slice(0, 10), a]));
  const holSet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));
  const fvMap = new Map(fieldVisits.map((fv) => [fv.id, fv]));

  const existingFlatLines = hashCheckClaims.flatMap((c) => {
    if (c.lines.length > 0) {
      return c.lines.map((l) => ({
        lineDate: l.lineDate.toISOString().slice(0, 10),
        amount: Number(l.amount),
        vendorName: c.employeeId === params.employee.id ? l.vendorName : null,
        receiptHashes: Array.isArray(l.receiptsJson)
          ? (l.receiptsJson as Array<{ fileHash?: string }>).map((r) => r.fileHash || "").filter(Boolean)
          : [],
        claimNumber: c.claimNumber,
      }));
    }
    return [
      {
        lineDate: c.expenseDate.toISOString().slice(0, 10),
        amount: Number(c.amount),
        vendorName: null,
        receiptHashes: [],
        claimNumber: c.claimNumber,
      },
    ];
  });

  // Duplicate check across existing claims/receipts
  const dupFlags = detectDuplicatesInLines({
    newLines: params.lines.map((l) => ({
      lineDate: l.lineDate.slice(0, 10),
      amount: l.amount,
      vendorName: l.vendorName ?? null,
      receiptHashes: (l.receipts ?? []).map((r) => r.fileHash).filter(Boolean),
    })),
    existingLines: existingFlatLines,
  });

  const flags: PolicyFlagItem[] = [...dupFlags];
  const computedGpsKmByLine: Array<number | null> = [];

  params.lines.forEach((line, idx) => {
    const lineIso = line.lineDate.slice(0, 10);
    const dObj = new Date(`${lineIso}T00:00:00Z`);

    // 1. Date Window check
    const win = checkClaimDateWindow({ expenseDate: dObj, referenceNow: now, windowDays });
    if (!win.valid) {
      flags.push({
        code: win.reason || "OUTSIDE_WINDOW",
        severity: win.reason === "FUTURE_DATE" ? "BLOCK" : "WARN",
        message:
          win.reason === "FUTURE_DATE"
            ? `Line ${idx + 1}: Expense date ${lineIso} cannot be in the future.`
            : `Line ${idx + 1}: Expense date ${lineIso} is ${win.daysAgo} days old (limit ${windowDays}d).`,
        lineIndex: idx,
      });
    }

    // 2. Category Limits by Grade (including same-day & monthly existing spend)
    const monthExisting = existingClaims
      .flatMap((c) =>
        c.lines.length > 0
          ? c.lines.map((el) => ({ cat: el.category, amt: Number(el.amount), date: el.lineDate.toISOString().slice(0, 10) }))
          : [{ cat: c.category, amt: Number(c.amount), date: c.expenseDate.toISOString().slice(0, 10) }]
      )
      .filter((el) => el.cat === line.category)
      .reduce((s, el) => s + el.amt, 0);
    const dayExisting = existingClaims
      .flatMap((c) =>
        c.lines.length > 0
          ? c.lines.map((el) => ({ cat: el.category, amt: Number(el.amount), date: el.lineDate.toISOString().slice(0, 10) }))
          : [{ cat: c.category, amt: Number(c.amount), date: c.expenseDate.toISOString().slice(0, 10) }]
      )
      .filter((el) => el.cat === line.category && el.date === lineIso)
      .reduce((s, el) => s + el.amt, 0);
    const sameDayInClaimPrior = params.lines
      .slice(0, idx)
      .filter((pl) => pl.category === line.category && pl.lineDate.slice(0, 10) === lineIso)
      .reduce((s, pl) => s + Number(pl.amount || 0), 0);
    const lim = evaluateGradeAdjustedCategoryLimits({
      category: line.category,
      grade: params.employee.grade,
      amount: line.amount,
      dayExistingSpent: dayExisting + sameDayInClaimPrior,
      monthExistingSpent: monthExisting,
      categoryRules,
    });
    if (lim.overPerClaim || lim.overPerDay || lim.overPerMonth) {
      flags.push({
        code: "OVER_CATEGORY_LIMIT",
        severity: lim.severity,
        message: `Line ${idx + 1} (${line.category}): Rs.${line.amount} exceeds ${lim.overPerClaim ? `claim limit Rs.${lim.perClaimLimit}` : lim.overPerDay ? `day limit Rs.${lim.perDayLimit}` : `monthly limit Rs.${lim.perMonthLimit}`} for Grade ${params.employee.grade || "L3"}.`,
        lineIndex: idx,
      });
    }

    // 3. Receipt Check vs noReceiptLimit
    const hasReceipt = (line.receipts?.length ?? 0) > 0;
    const rule = categoryRules[line.category] ?? DEFAULT_CATEGORY_RULES.OTHER;
    if (!hasReceipt && line.amount > noReceiptLimit) {
      flags.push({
        code: "MISSING_RECEIPT",
        severity: "BLOCK",
        message: `Line ${idx + 1}: Receipt is mandatory for expenses above Rs.${noReceiptLimit}.`,
        lineIndex: idx,
      });
    } else if (!hasReceipt && line.amount <= noReceiptLimit && (!line.noReceiptReason || line.noReceiptReason.trim().length < 3)) {
      flags.push({
        code: "MISSING_RECEIPT",
        severity: rule.missingReceiptSeverity === "BLOCK" ? "BLOCK" : "WARN",
        message: `Line ${idx + 1}: Provide a 'No receipt' reason for expenses up to Rs.${noReceiptLimit}.`,
        lineIndex: idx,
      });
    }

    // 4. Attendance / Leave / Holiday / Weekend check
    const att = attMap.get(lineIso);
    const onLeave = leaveRows.some(
      (lr) => lr.fromDate.toISOString().slice(0, 10) <= lineIso && lr.toDate.toISOString().slice(0, 10) >= lineIso
    );
    if (onLeave || att?.status === "ABSENT" || !att) {
      flags.push({
        code: onLeave ? "CLAIM_ON_LEAVE_DAY" : "NO_ATTENDANCE_ON_DATE",
        severity: "WARN",
        message: `Line ${idx + 1}: Employee was ${onLeave ? "on approved Leave" : att?.status === "ABSENT" ? "Marked Absent" : "missing attendance check-in"} on ${lineIso}.`,
        lineIndex: idx,
      });
    }

    const dow = dObj.getUTCDay();
    if ((dow === 0 || holSet.has(lineIso)) && !params.hasWeekendWorkReason) {
      flags.push({
        code: "WEEKEND_OR_HOLIDAY_CLAIM",
        severity: "WARN",
        message: `Line ${idx + 1}: Expense dated ${lineIso} falls on Sunday/Holiday.`,
        lineIndex: idx,
      });
    }

    // 5. Field Visit Link & GPS Distance check
    let gpsRefKm: number | null = null;
    if (line.fieldVisitId) {
      const fv = fvMap.get(line.fieldVisitId);
      if (!fv || fv.employeeId !== params.employee.id || fv.visitDate.toISOString().slice(0, 10) !== lineIso) {
        flags.push({
          code: "FIELD_VISIT_MISMATCH",
          severity: "WARN",
          message: `Line ${idx + 1}: Linked Field Visit does not match claimant or date ${lineIso}.`,
          lineIndex: idx,
        });
      } else if (fv.latitude && fv.longitude && att?.checkInLat && att?.checkInLng) {
        gpsRefKm = roundTwo(
          calculateHaversineKm(
            Number(att.checkInLat),
            Number(att.checkInLng),
            Number(fv.latitude),
            Number(fv.longitude)
          ) * 2
        ); // Round-trip estimate reference
        const distChk = checkDistanceMismatch({
          claimedKm: line.claimedKm ?? null,
          gpsRefKm,
          thresholdPercent: distThresh,
        });
        if (distChk.flagged) {
          flags.push({
            code: "DISTANCE_MISMATCH",
            severity: "WARN",
            message: `Line ${idx + 1}: Claimed ${line.claimedKm} km exceeds GPS round-trip ref (${gpsRefKm} km) by ${distChk.excessPercent}%.`,
            lineIndex: idx,
          });
        }
      }
    }
    computedGpsKmByLine.push(gpsRefKm);

    // 6. Soft round-number check
    if (line.amount >= 500 && line.amount % 500 === 0 && !hasReceipt) {
      flags.push({
        code: "ROUND_NUMBER_PATTERN",
        severity: "INFO",
        message: `Line ${idx + 1}: Exact round figure Rs.${line.amount} without supporting bill.`,
        lineIndex: idx,
      });
    }
  });

  const hasBlockFlags = flags.some((f) => f.severity === "BLOCK");
  return { flags, hasBlockFlags, computedGpsKmByLine, policy };
}

export function expenseCustomerScope(actor: HrmActor) {
  return hasPermission(actor.user, "customers:read")
    ? { deletedAt: null, ...ownershipWhereFilter(actor.user) }
    : { id: { in: [] as string[] } };
}

export function expenseEmployeeScope(actor: HrmActor) {
  if (isAccountantOrHr(actor)) return {};
  const own = { id: actor.employeeId ?? "__none__" };
  if (!actor.employeeId || !isManagerOrHr(actor)) return own;
  return { OR: [
    own,
    { reportingManagerId: { in: [actor.employeeId, ...(actor.actingForHeadEmployeeIds ?? [])] } },
    { departmentId: { in: actor.actingDepartmentIds ?? [] } },
  ] };
}

export async function getExpensesWorkspace(
  actor: HrmActor,
  params: { month?: number; year?: number; statusFilter?: string; departmentId?: string; categoryFilter?: string; employeeId?: string }
) {
  const policy = await ensureExpensePolicySettings();
  const isHr = isHrAdmin(actor);
  const isAcctOrHr = isAccountantOrHr(actor);
  const isMgrOrHr = isManagerOrHr(actor);
  const employeeScope = expenseEmployeeScope(actor);
  const targetVisitEmpId = isHr && params.employeeId ? params.employeeId : actor.employeeId;
  const now = new Date(Date.now() + 19800000);
  const month = params.month || now.getUTCMonth() + 1;
  const year = params.year || now.getUTCFullYear();
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 1));

  const [allEmployees, claimsRaw, advancesRaw, batches, fieldVisits, customers, departments, lockedRuns] = await Promise.all([
    prisma.employee.findMany({
      where: { ...employeeScope, deletedAt: null, status: { not: EmployeeStatus.EXITED } },
      select: { id: true, empCode: true, fullName: true, grade: true },
      orderBy: { empCode: "asc" },
    }),
    prisma.expenseClaim.findMany({
      where: { employee: employeeScope, employeeId: params.employeeId || undefined },
      include: {
        employee: { select: { id: true, empCode: true, fullName: true, grade: true, departmentId: true, department: { select: { name: true } } } },
        manager: { select: { fullName: true } },
        accounts: { select: { fullName: true } },
        fieldVisit: { select: { id: true, visitDate: true, checkInAt: true, customerName: true, address: true, latitude: true, longitude: true } },
        customer: { select: { id: true, companyName: true, customerCode: true } },
        payoutBatch: { select: { batchNumber: true, payoutDate: true, paymentRef: true, paymentMode: true } },
        lines: { orderBy: { lineDate: "asc" } },
      },
      orderBy: [{ createdAt: "desc" }],
    }),
    prisma.travelAdvance.findMany({
      where: { employee: employeeScope, employeeId: params.employeeId || undefined },
      include: {
        employee: { select: { empCode: true, fullName: true, department: { select: { name: true } } } },
        payoutBatch: { select: { batchNumber: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    isAcctOrHr ? prisma.expensePayoutBatch.findMany({ orderBy: { createdAt: "desc" }, take: 20 }) : Promise.resolve([]),
    targetVisitEmpId
      ? prisma.fieldVisit.findMany({
          where: { employeeId: targetVisitEmpId },
          orderBy: { visitDate: "desc" },
          take: 40,
          select: { id: true, employeeId: true, visitDate: true, customerName: true, address: true, customerId: true, latitude: true, longitude: true },
        })
      : Promise.resolve([]),
    prisma.customer.findMany({
      where: expenseCustomerScope(actor),
      select: { id: true, companyName: true, customerCode: true },
      orderBy: { companyName: "asc" },
    }),
    prisma.department.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    prisma.payrollRun.findMany({
      where: { cycleKey: "REGULAR", status: { in: [PayrollRunStatus.LOCKED, PayrollRunStatus.PAID] } },
      select: { month: true, year: true },
    }),
  ]);

  // Outstanding advance balance map per employee
  const advOutByEmp = new Map<string, number>();
  for (const a of advancesRaw) {
    if (a.status === "PAID") {
      const rem = Math.max(0, roundTwo(Number(a.amount) - Number(a.settledAmount) - Number(a.recoveredAmount)));
      if (rem > 0) advOutByEmp.set(a.employeeId, roundTwo((advOutByEmp.get(a.employeeId) ?? 0) + rem));
    }
  }

  const customerIds = new Set(customers.map(c => c.id));
  // Enrich claims
  const claims = claimsRaw
    .filter((c) => (!params.statusFilter || params.statusFilter === "ALL" || c.status === params.statusFilter))
    .filter((c) => (!params.departmentId || params.departmentId === "ALL" || c.employee.departmentId === params.departmentId))
    .filter((c) => (!params.categoryFilter || params.categoryFilter === "ALL" || c.category === params.categoryFilter))
    .map((c) => {
      const amt = Number(c.amount);
      const appAmt = c.approvedAmount !== null ? Number(c.approvedAmount) : amt;
      const flags = Array.isArray(c.policyFlagsJson) ? (c.policyFlagsJson as unknown as PolicyFlagItem[]) : [];
      const empAdvOut = advOutByEmp.get(c.employeeId) ?? 0;
      const settlement = calculateAdvanceSettlement({
        outstandingAdvance: empAdvOut,
        approvedClaimTotal: appAmt,
      });
      const payrollRouting =
        c.status === ExpenseStatus.APPROVED && c.accountsReviewedAt
          ? resolveEligiblePayrollMonthForClaim({ approvedAt: c.accountsReviewedAt, lockedPayrollMonths: lockedRuns })
          : null;

      return {
        id: c.id,
        claimNumber: c.claimNumber,
        employeeId: c.employeeId,
        empCode: c.employee.empCode,
        employeeName: c.employee.fullName,
        employeeGrade: c.employee.grade || "L3",
        departmentName: c.employee.department?.name ?? "Unassigned",
        title: c.title || `${c.category} Claim`,
        category: c.category,
        expenseDate: c.expenseDate.toISOString().slice(0, 10),
        periodFrom: c.periodFrom?.toISOString().slice(0, 10) ?? null,
        periodTo: c.periodTo?.toISOString().slice(0, 10) ?? null,
        amount: amt,
        approvedAmount: appAmt,
        advanceAdjustedAmount: Number(c.advanceAdjustedAmount),
        netPayableAmount: c.netPayableAmount !== null ? Number(c.netPayableAmount) : c.payrollItemId || c.paidAt || c.reversalOfClaimId ? appAmt : settlement.netPayableToEmployee,
        description: c.description,
        receiptUrl: c.receiptUrl,
        fieldVisit: c.fieldVisit
          ? {
              id: c.fieldVisit.id,
              visitDate: c.fieldVisit.visitDate.toISOString().slice(0, 10),
              customerName: c.fieldVisit.customerName,
              address: c.fieldVisit.address,
            }
          : null,
        customer: c.customer && customerIds.has(c.customer.id) ? { id: c.customer.id, companyName: c.customer.companyName, customerCode: c.customer.customerCode } : null,
        status: c.status,
        policyFlags: flags,
        hasBlockFlags: c.hasBlockFlags,
        comments: Array.isArray(c.commentsJson) ? c.commentsJson : [],
        managerName: c.manager?.fullName ?? null,
        managerComment: c.managerComment,
        managerReviewedAt: c.managerReviewedAt?.toISOString().slice(0, 10) ?? null,
        accountsName: c.accounts?.fullName ?? null,
        accountsComment: c.accountsComment,
        accountsReviewedAt: c.accountsReviewedAt?.toISOString().slice(0, 10) ?? null,
        hrComment: c.hrComment,
        hrReviewedAt: c.hrReviewedAt?.toISOString().slice(0, 10) ?? null,
        escalatedAt: c.escalatedAt?.toISOString().slice(0, 10) ?? null,
        submittedAt: c.submittedAt?.toISOString().slice(0, 10) ?? c.createdAt.toISOString().slice(0, 10),
        paidAt: c.paidAt?.toISOString().slice(0, 10) ?? null,
        payoutRef: c.payoutRef,
        payoutMode: c.payoutMode,
        payoutBatchNumber: c.payoutBatch?.batchNumber ?? null,
        payrollItemId: c.payrollItemId,
        payrollRouting,
        reversalOfClaimId: c.reversalOfClaimId,
        reversalReason: c.reversalReason,
        requiresStage3Hr: appAmt > Number(policy.stage3ApprovalLimit),
        settlementPreview: settlement,
        lines: c.lines.map((l) => ({
          id: l.id,
          lineDate: l.lineDate.toISOString().slice(0, 10),
          category: l.category,
          amount: Number(l.amount),
          approvedAmount: l.approvedAmount !== null ? Number(l.approvedAmount) : Number(l.amount),
          gstAmount: Number(l.gstAmount),
          vendorName: l.vendorName,
          description: l.description,
          paymentMode: l.paymentMode,
          fieldVisitId: l.fieldVisitId,
          customerId: l.customerId && customerIds.has(l.customerId) ? l.customerId : null,
          vehicleType: l.vehicleType,
          odometerStart: l.odometerStart !== null ? Number(l.odometerStart) : null,
          odometerEnd: l.odometerEnd !== null ? Number(l.odometerEnd) : null,
          claimedKm: l.claimedKm !== null ? Number(l.claimedKm) : null,
          gpsRefKm: l.gpsRefKm !== null ? Number(l.gpsRefKm) : null,
          perKmRate: l.perKmRate !== null ? Number(l.perKmRate) : null,
          cityTier: l.cityTier,
          noReceiptReason: l.noReceiptReason,
          travelAdvanceId: l.travelAdvanceId,
          meta: (l.metaJson ?? null) as ExpenseLineMeta | null,
          status: l.status,
          decisionReason: l.decisionReason,
          receipts: Array.isArray(l.receiptsJson) ? l.receiptsJson : [],
        })),
      };
    });

  // Lookup check-in coordinates for fieldVisits to surface live Haversine reference km hints
  const fvAttRows =
    fieldVisits.length > 0
      ? await prisma.attendanceRecord.findMany({
          where: {
            employeeId: { in: Array.from(new Set(fieldVisits.map((f) => f.employeeId))) },
            date: { in: fieldVisits.map((f) => f.visitDate) },
          },
          select: { employeeId: true, date: true, checkInLat: true, checkInLng: true },
        })
      : [];
  const fvAttMap = new Map(
    fvAttRows.map((a) => [`${a.employeeId}:${a.date.toISOString().slice(0, 10)}`, a])
  );

  // Dashboard metrics & charts
  const paidThisMonth = claimsRaw
    .filter((c) => c.status === ExpenseStatus.PAID && c.paidAt && c.paidAt >= monthStart && c.paidAt < monthEnd)
    .reduce((s, c) => s + Number(c.netPayableAmount ?? c.approvedAmount ?? c.amount), 0);

  const byCatMap = new Map<string, number>();
  const byDeptMap = new Map<string, number>();
  const byMonthMap = new Map<string, number>();
  const byEmpMap = new Map<string, { name: string; total: number; count: number }>();

  for (const c of claimsRaw.filter((x) => x.status !== ExpenseStatus.REJECTED && x.status !== ExpenseStatus.WITHDRAWN && x.status !== ExpenseStatus.DRAFT)) {
    const val = Number(c.approvedAmount ?? c.amount);
    byCatMap.set(c.category, roundTwo((byCatMap.get(c.category) ?? 0) + val));
    const dName = c.employee.department?.name ?? "Unassigned";
    byDeptMap.set(dName, roundTwo((byDeptMap.get(dName) ?? 0) + val));
    const mKey = c.expenseDate.toISOString().slice(0, 7);
    byMonthMap.set(mKey, roundTwo((byMonthMap.get(mKey) ?? 0) + val));
    const eKey = c.employee.fullName;
    const prevE = byEmpMap.get(eKey) ?? { name: eKey, total: 0, count: 0 };
    prevE.total = roundTwo(prevE.total + val);
    prevE.count += 1;
    byEmpMap.set(eKey, prevE);
  }

  const deptBudgets = (policy.departmentBudgetsJson ?? {}) as Record<string, number>;
  const spendByDepartment = Array.from(byDeptMap.entries()).map(([department, actual]) => ({
    department,
    actual,
    budget: Number(deptBudgets[department] ?? 0),
  }));

  const myOutstandingAdvance = actor.employeeId ? advOutByEmp.get(actor.employeeId) ?? 0 : 0;

  return {
    scope: isAcctOrHr ? ("COMPANY" as const) : isMgrOrHr ? ("TEAM" as const) : ("SELF" as const),
    actorEmployeeId: actor.employeeId,
    actorHrmRole: isHr ? "HR_ADMIN" as const : actor.hrmRole,
    readOnly: Boolean(actor.user.isViewAsPreview),
    canApproveManager: isMgrOrHr,
    canApproveAccounts: canProcessPayments(actor),
    canEditPolicies: isHr && !actor.user.isViewAsPreview,
    dashboard: {
      cards: {
        pendingManager: claimsRaw.filter((c) => c.status === ExpenseStatus.PENDING_MANAGER).length,
        pendingAccounts: claimsRaw.filter((c) => c.status === ExpenseStatus.PENDING_ACCOUNTS || c.status === ExpenseStatus.PENDING_HR).length,
        approvedAwaitingPayout: claimsRaw.filter((c) => c.status === ExpenseStatus.APPROVED && !c.paidAt && !c.payrollItemId && !c.reversalOfClaimId).length,
        paidThisMonth: roundTwo(paidThisMonth),
        policyViolationsFlagged: claimsRaw.filter((c) => Array.isArray(c.policyFlagsJson) && (c.policyFlagsJson as unknown[]).length > 0).length,
      },
      spendByCategory: Array.from(byCatMap.entries()).map(([category, amount]) => ({ category, amount })),
      spendByDepartment,
      spendByMonth: Array.from(byMonthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([monthKey, amount]) => ({ month: monthKey, amount })),
      topClaimants: Array.from(byEmpMap.values()).sort((a, b) => b.total - a.total).slice(0, 6),
    },
    myAdvanceOutstanding: myOutstandingAdvance,
    claims,
    advances: advancesRaw.map((a) => {
      const rem = Math.max(0, roundTwo(Number(a.amount) - Number(a.settledAmount) - Number(a.recoveredAmount)));
      return {
        id: a.id,
        advanceNumber: a.advanceNumber,
        employeeId: a.employeeId,
        empCode: a.employee.empCode,
        employeeName: a.employee.fullName,
        departmentName: a.employee.department?.name ?? "Unassigned",
        amount: Number(a.amount),
        settledAmount: Number(a.settledAmount),
        recoveredAmount: Number(a.recoveredAmount),
        remainingAmount: a.status === ExpenseStatus.PAID ? rem : 0,
        purpose: a.purpose,
        expectedFromDate: a.expectedFromDate.toISOString().slice(0, 10),
        expectedToDate: a.expectedToDate.toISOString().slice(0, 10),
        status: a.status,
        paidAt: a.paidAt?.toISOString().slice(0, 10) ?? null,
        paymentRef: a.paymentRef,
        batchNumber: a.payoutBatch?.batchNumber ?? null,
      };
    }),
    payoutBatches: batches.map((b) => ({
      id: b.id,
      batchNumber: b.batchNumber,
      payoutDate: b.payoutDate.toISOString().slice(0, 10),
      paymentRef: b.paymentRef,
      paymentMode: b.paymentMode,
      totalAmount: Number(b.totalAmount),
      claimCount: b.claimCount,
      advanceCount: b.advanceCount,
      notes: b.notes,
    })),
    masters: {
      employees: allEmployees.map((e) => ({ id: e.id, empCode: e.empCode, fullName: e.fullName, grade: e.grade || "L3" })),
      departments: departments.map((d) => ({ id: d.id, name: d.name })),
      fieldVisits: fieldVisits.map((fv) => {
        const visitDateIso = fv.visitDate.toISOString().slice(0, 10);
        const attRow = fvAttMap.get(`${fv.employeeId}:${visitDateIso}`);
        const gpsRefKm =
          fv.latitude !== null &&
          fv.longitude !== null &&
          attRow?.checkInLat !== null &&
          attRow?.checkInLat !== undefined &&
          attRow?.checkInLng !== null &&
          attRow?.checkInLng !== undefined
            ? roundTwo(
                calculateHaversineKm(
                  Number(attRow.checkInLat),
                  Number(attRow.checkInLng),
                  Number(fv.latitude),
                  Number(fv.longitude)
                ) * 2
              )
            : null;
        return {
          id: fv.id,
          employeeId: fv.employeeId,
          visitDate: visitDateIso,
          customerName: fv.customerName,
          address: fv.address,
          customerId: fv.customerId && customerIds.has(fv.customerId) ? fv.customerId : null,
          latitude: fv.latitude !== null ? Number(fv.latitude) : null,
          longitude: fv.longitude !== null ? Number(fv.longitude) : null,
          gpsRefKm,
        };
      }),
      customers,
    },
    policy: {
      effectiveFrom: policy.effectiveFrom.toISOString().slice(0, 10),
      noReceiptLimit: Number(policy.noReceiptLimit),
      claimWindowDays: policy.claimWindowDays,
      stage3ApprovalLimit: Number(policy.stage3ApprovalLimit),
      autoEscalateDays: policy.autoEscalateDays,
      distanceMismatchPercent: policy.distanceMismatchPercent,
      advanceSettlementDays: policy.advanceSettlementDays,
      vehicleRates: (policy.vehicleRatesJson ?? DEFAULT_VEHICLE_RATES) as Record<string, number>,
      cityTierRates: (policy.cityTierRatesJson ?? DEFAULT_CITY_TIER_RATES) as Record<string, { label: string; lodgingMax: number; daMax: number }>,
      categoryRules: (policy.categoryRulesJson ?? DEFAULT_CATEGORY_RULES) as unknown as Record<string, CategoryPolicyRule>,
      departmentBudgets: deptBudgets,
      changeHistory: Array.isArray(policy.changeHistoryJson) ? policy.changeHistoryJson : [],
    },
  };
}

/**
 * Clean service interface for Payroll to read unpaid approved reimbursements (respecting locked months).
 */
export async function getUnpaidApprovedReimbursementsForPayroll(month: number, year: number) {
  const lockedRuns = await prisma.payrollRun.findMany({
    where: { cycleKey: "REGULAR", status: { in: [PayrollRunStatus.LOCKED, PayrollRunStatus.PAID] } },
    select: { month: true, year: true },
  });
  const approvedClaims = await prisma.expenseClaim.findMany({
    where: { status: ExpenseStatus.APPROVED, paidAt: null, payrollItemId: null },
  });

  return approvedClaims
    .filter((c) => {
      const refDate = c.accountsReviewedAt ?? c.updatedAt;
      const routed = resolveEligiblePayrollMonthForClaim({ approvedAt: refDate, lockedPayrollMonths: lockedRuns });
      return routed.year * 12 + routed.month <= year * 12 + month;
    })
    .map((c) => ({
      claimId: c.id,
      claimNumber: c.claimNumber,
      employeeId: c.employeeId,
      approvedAmount: Number(c.approvedAmount ?? c.amount),
      netPayableAmount: Number(c.netPayableAmount ?? c.approvedAmount ?? c.amount),
    }));
}

/**
 * Clean idempotent helper for Payroll to mark reimbursed claims PAID when payroll locks/pays.
 */
export async function markReimbursementsPaidViaPayroll(
  claimIds: string[],
  payrollItemId: string,
  paymentRef: string
) {
  if (claimIds.length === 0) return 0;
  const res = await prisma.expenseClaim.updateMany({
    where: { id: { in: claimIds }, status: ExpenseStatus.APPROVED, paidAt: null, payrollItemId: null },
    data: {
      status: ExpenseStatus.PAID,
      payrollItemId,
      payoutMode: "PAYROLL",
      payoutRef: paymentRef,
      paidAt: new Date(),
    },
  });
  return res.count;
}

/**
 * Clean service interface for Payroll to check unsettled overdue travel advances for deduction.
 */
export async function getUnsettledTravelAdvancesForPayroll(employeeIds?: string[]) {
  const policy = await ensureExpensePolicySettings();
  const cutoff = new Date(Date.now() - policy.advanceSettlementDays * 86_400_000);
  const rows = await prisma.travelAdvance.findMany({
    where: {
      status: ExpenseStatus.PAID,
      paidAt: { lte: cutoff },
      ...(employeeIds && employeeIds.length > 0 ? { employeeId: { in: employeeIds } } : {}),
    },
  });
  return rows
    .map((a) => ({
      advanceId: a.id,
      advanceNumber: a.advanceNumber,
      employeeId: a.employeeId,
      outstandingAmount: Math.max(0, roundTwo(Number(a.amount) - Number(a.settledAmount) - Number(a.recoveredAmount))),
    }))
    .filter((a) => a.outstandingAmount > 0);
}

/**
 * Clean read interface for Phase 5 HR Analytics & Reports (Expenses spend, ageing, flags, advances, budget vs actual).
 */
export async function getExpensesAnalyticsFeed(actor: HrmActor, params: { from: Date; to: Date; employees?: Set<string> }) {
  const ws = await getExpensesWorkspace(actor, {});
  const fromIso = params.from.toISOString().slice(0, 10);
  const toIso = params.to.toISOString().slice(0, 10);
  const claims = ws.claims.filter((c) => (!params.employees || params.employees.has(c.employeeId)) && c.expenseDate >= fromIso && c.expenseDate <= toIso);
  const nowMs = Date.now();

  const ageingBuckets = { "0-7d": 0, "8-15d": 0, "16-30d": 0, "30d+": 0 };
  for (const c of claims.filter((x) => x.status.startsWith("PENDING"))) {
    const days = Math.max(0, Math.floor((nowMs - new Date(c.expenseDate).getTime()) / 86_400_000));
    if (days <= 7) ageingBuckets["0-7d"] += c.amount;
    else if (days <= 15) ageingBuckets["8-15d"] += c.amount;
    else if (days <= 30) ageingBuckets["16-30d"] += c.amount;
    else ageingBuckets["30d+"] += c.amount;
  }

  const paidAdvances = ws.advances.filter(a => a.status === "PAID" && (!params.employees || params.employees.has(a.employeeId)));
  const byCategory = new Map<string, number>();
  const byDepartment = new Map<string, number>();
  for (const c of claims) {
    if (c.status !== "PAID" && c.status !== "APPROVED") continue;
    byCategory.set(c.category, roundTwo((byCategory.get(c.category) ?? 0) + c.approvedAmount));
    byDepartment.set(c.departmentName, roundTwo((byDepartment.get(c.departmentName) ?? 0) + c.approvedAmount));
  }
  return {
    claims: claims.map((c) => ({
      claimNumber: c.claimNumber,
      employeeId: c.employeeId,
      empCode: c.empCode,
      employeeName: c.employeeName,
      departmentName: c.departmentName,
      customerName: c.customer?.companyName ?? "Internal",
      category: c.category,
      expenseDate: c.expenseDate,
      amount: c.amount,
      approvedAmount: c.approvedAmount,
      status: c.status,
      flagCount: c.policyFlags.length,
    })),
    spendByCategory: Array.from(byCategory, ([category, amount]) => ({ category, amount })),
    spendByDepartment: Array.from(byDepartment, ([department, actual]) => ({ department, actual, budget: ws.policy.departmentBudgets[department] ?? 0 })),
    budgetVsActual: Array.from(new Set([...byDepartment.keys(), ...Object.keys(ws.policy.departmentBudgets ?? {})]), department => ({
      department,
      budget: Number(ws.policy.departmentBudgets[department] ?? 0),
      actual: byDepartment.get(department) ?? 0,
    })),
    ageingBuckets: Object.entries(ageingBuckets).map(([bucket, amount]) => ({ bucket, amount: roundTwo(amount) })),
    outstandingAdvancesTotal: roundTwo(paidAdvances.reduce((s, a) => s + a.remainingAmount, 0)),
    outstandingAdvancesCount: paidAdvances.filter((a) => a.remainingAmount > 0).length,
    flaggedCount: claims.filter((c) => c.policyFlags.length > 0).length,
    reducedOrRejectedCount: claims.filter((c) => c.status === "REJECTED" || (c.approvedAmount > 0 && c.approvedAmount < c.amount)).length,
  };
}
