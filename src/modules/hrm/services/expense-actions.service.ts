import {
  ExpenseCategory,
  ExpenseStatus,
  HrmRole,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { HrmActor, isAccountantOrHr, isHrAdmin } from "@/modules/hrm/rbac";
import { roundTwo } from "@/modules/hrm/payroll/calculations";
import { assertExportRateLimit } from "@/modules/hrm/services/payroll-exports.service";
import { buildTablePdf, buildTableWorkbookXml } from "@/modules/hrm/payroll/pdf-zip";
import {
  calculateAdvanceSettlement,
  calculateMileageAmount,
  canActorApproveExpense,
  canPayExpenseClaim,
  computeApprovedClaimTotals,
  shouldEscalateExpenseClaim,
} from "@/modules/hrm/expenses/calculations";
import {
  ensureExpensePolicySettings,
  evaluateClaimPolicyChecks,
  ExpenseLineDraft,
  getExpensesWorkspace,
} from "@/modules/hrm/services/expenses.service";

async function notifyUsers(
  userIds: Array<string | null | undefined>,
  payload: { title: string; message: string; type: string }
) {
  const uniq = Array.from(new Set(userIds.filter((u): u is string => Boolean(u))));
  if (uniq.length === 0) return;
  await Promise.all(
    uniq.map((userId) =>
      prisma.notification.create({
        data: {
          userId,
          title: payload.title,
          message: payload.message,
          type: payload.type,
          link: "/hrm?tab=expenses",
        },
      })
    )
  );
}

export async function createOrUpdateExpenseClaim(
  actor: HrmActor,
  input: {
    id?: string;
    employeeId?: string;
    title: string;
    submit: boolean;
    lines: ExpenseLineDraft[];
    hasWeekendWorkReason?: boolean;
  },
  request?: Request
) {
  const targetEmpId = isHrAdmin(actor) && input.employeeId ? input.employeeId : actor.employeeId;
  if (!targetEmpId) throw new Error("Employee profile required to submit expense claims.");
  if (!input.lines || input.lines.length === 0) throw new Error("At least one expense line item is required.");

  const emp = await prisma.employee.findUnique({
    where: { id: targetEmpId },
    select: { id: true, empCode: true, fullName: true, grade: true, userId: true, reportingManager: { select: { id: true, userId: true } } },
  });
  if (!emp) throw new Error("Employee not found.");

  const policy = await ensureExpensePolicySettings();
  const vehicleRates = (policy.vehicleRatesJson ?? {}) as Record<string, number>;

  // Recompute per-km amounts strictly server-side if vehicle/odometer/km supplied
  const normalizedLines = input.lines.map((l) => {
    let amt = Number(l.amount || 0);
    let perKmRate: number | null = null;
    let distKm = l.claimedKm ?? null;
    if ((l.category === "FUEL" || l.category === "TRAVEL") && l.vehicleType && (l.claimedKm || (l.odometerEnd && l.odometerStart))) {
      const m = calculateMileageAmount({
        odometerStart: l.odometerStart,
        odometerEnd: l.odometerEnd,
        claimedKm: l.claimedKm,
        vehicleType: l.vehicleType,
        vehicleRates,
      });
      amt = m.amount;
      perKmRate = m.ratePerKm;
      distKm = m.distanceKm;
    }
    return { ...l, amount: amt, perKmRate, claimedKm: distKm };
  });

  const policyEval = await evaluateClaimPolicyChecks({
    employee: { id: emp.id, grade: emp.grade },
    lines: normalizedLines,
    excludeClaimId: input.id,
    hasWeekendWorkReason: input.hasWeekendWorkReason,
  });

  if (input.submit && policyEval.hasBlockFlags) {
    const blocks = policyEval.flags.filter((f) => f.severity === "BLOCK").map((f) => f.message).join(" ");
    throw new Error(`Submission blocked by policy checks: ${blocks}`);
  }

  const totalAmount = roundTwo(normalizedLines.reduce((s, l) => s + l.amount, 0));
  const primaryLine = normalizedLines[0];
  const nextStatus = input.submit ? ExpenseStatus.PENDING_MANAGER : ExpenseStatus.DRAFT;

  const lineCreateData = normalizedLines.map((l, idx) => ({
    lineDate: new Date(`${l.lineDate.slice(0, 10)}T00:00:00Z`),
    category: l.category as ExpenseCategory,
    amount: l.amount,
    approvedAmount: l.amount,
    gstAmount: Number(l.gstAmount ?? 0),
    vendorName: l.vendorName?.trim() || null,
    description: l.description.trim(),
    paymentMode: l.paymentMode || "PERSONAL_CARD",
    fieldVisitId: l.fieldVisitId || null,
    customerId: l.customerId || null,
    vehicleType: l.vehicleType || null,
    odometerStart: l.odometerStart ?? null,
    odometerEnd: l.odometerEnd ?? null,
    claimedKm: l.claimedKm ?? null,
    gpsRefKm: policyEval.computedGpsKmByLine[idx] ?? null,
    perKmRate: l.perKmRate ?? null,
    cityTier: l.cityTier || null,
    status: "PENDING",
    receiptsJson: (l.receipts ?? []) as unknown as Prisma.InputJsonValue,
  }));

  let saved;
  if (input.id) {
    const existing = await prisma.expenseClaim.findUnique({ where: { id: input.id } });
    if (!existing) throw new Error("Claim not found.");
    if (existing.employeeId !== emp.id && !isHrAdmin(actor)) throw new Error("FORBIDDEN");
    if (
      existing.status !== ExpenseStatus.DRAFT &&
      existing.status !== ExpenseStatus.PENDING_MANAGER &&
      existing.status !== ExpenseStatus.SENT_BACK
    ) {
      throw new Error("Only Draft, Pending Manager, or Sent-Back claims can be edited.");
    }

    saved = await prisma.$transaction(async (tx) => {
      await tx.expenseClaimLine.deleteMany({ where: { claimId: existing.id } });
      return tx.expenseClaim.update({
        where: { id: existing.id },
        data: {
          title: input.title.trim(),
          category: primaryLine.category as ExpenseCategory,
          expenseDate: new Date(`${primaryLine.lineDate.slice(0, 10)}T00:00:00Z`),
          amount: totalAmount,
          approvedAmount: totalAmount,
          description: primaryLine.description.trim(),
          receiptUrl: primaryLine.receipts?.[0]?.url || existing.receiptUrl,
          fieldVisitId: primaryLine.fieldVisitId || null,
          customerId: primaryLine.customerId || null,
          policyFlagsJson: policyEval.flags as unknown as Prisma.InputJsonValue,
          hasBlockFlags: policyEval.hasBlockFlags,
          status: nextStatus,
          submittedAt: input.submit ? new Date() : existing.submittedAt,
          lines: { create: lineCreateData },
        },
      });
    });
  } else {
    const cnt = await prisma.expenseClaim.count();
    const claimNumber = `EXP-${new Date().getUTCFullYear()}-${String(cnt + 1001).padStart(4, "0")}`;
    saved = await prisma.expenseClaim.create({
      data: {
        claimNumber,
        employeeId: emp.id,
        title: input.title.trim(),
        category: primaryLine.category as ExpenseCategory,
        expenseDate: new Date(`${primaryLine.lineDate.slice(0, 10)}T00:00:00Z`),
        amount: totalAmount,
        approvedAmount: totalAmount,
        description: primaryLine.description.trim(),
        receiptUrl: primaryLine.receipts?.[0]?.url || null,
        fieldVisitId: primaryLine.fieldVisitId || null,
        customerId: primaryLine.customerId || null,
        policyFlagsJson: policyEval.flags as unknown as Prisma.InputJsonValue,
        hasBlockFlags: policyEval.hasBlockFlags,
        status: nextStatus,
        submittedAt: input.submit ? new Date() : null,
        commentsJson: [
          {
            id: `c-${Date.now()}`,
            actorName: actor.user.name,
            role: actor.hrmRole,
            action: input.submit ? "SUBMITTED" : "SAVED_DRAFT",
            text: `${input.title.trim()} (${normalizedLines.length} items, Rs.${totalAmount})`,
            createdAt: new Date().toISOString(),
          },
        ] as unknown as Prisma.InputJsonValue,
        lines: { create: lineCreateData },
      },
    });
  }

  if (input.submit && emp.reportingManager?.userId) {
    await notifyUsers([emp.reportingManager.userId], {
      title: `Expense Claim Submitted: ${emp.fullName}`,
      message: `${saved.claimNumber} (${saved.title}) for Rs.${totalAmount.toLocaleString("en-IN")} awaiting Manager approval.`,
      type: "EXPENSE_SUBMITTED",
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: input.id ? "UPDATE" : "CREATE",
    entityType: "ExpenseClaim",
    entityId: saved.id,
    after: { claimNumber: saved.claimNumber, status: saved.status, amount: totalAmount, flagsCount: policyEval.flags.length },
    request,
  });

  return saved;
}

export async function reviewExpenseClaim(
  actor: HrmActor,
  input: {
    claimId: string;
    decision: "APPROVE" | "REJECT" | "SEND_BACK" | "WITHDRAW";
    comment?: string;
    lineDecisions?: Array<{ lineId: string; status: "APPROVED" | "REDUCED" | "REJECTED"; approvedAmount?: number; reason?: string }>;
  },
  request?: Request
) {
  const claim = await prisma.expenseClaim.findUnique({
    where: { id: input.claimId },
    include: {
      employee: { select: { id: true, fullName: true, userId: true } },
      lines: true,
    },
  });
  if (!claim) throw new Error("Claim not found.");

  if (input.decision === "WITHDRAW") {
    if (claim.employeeId !== actor.employeeId && !isHrAdmin(actor)) throw new Error("FORBIDDEN");
    if (claim.status !== ExpenseStatus.PENDING_MANAGER && claim.status !== ExpenseStatus.DRAFT && claim.status !== ExpenseStatus.SENT_BACK) {
      throw new Error("Only Draft, Sent-Back, or Pending Manager claims can be withdrawn.");
    }
    const w = await prisma.expenseClaim.update({
      where: { id: claim.id },
      data: { status: ExpenseStatus.WITHDRAWN, withdrawnAt: new Date() },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "UPDATE",
      entityType: "ExpenseClaim",
      entityId: claim.id,
      before: { status: claim.status },
      after: { status: ExpenseStatus.WITHDRAWN },
      request,
    });
    return w;
  }

  if (claim.paidAt || claim.status === ExpenseStatus.PAID) {
    throw new Error("Paid claims are immutable. Use a post-payment reversal adjustment instead.");
  }

  const policy = await ensureExpensePolicySettings();

  // Compute approved amount from line decisions (or full)
  if (input.lineDecisions && input.lineDecisions.length > 0) {
    for (const ld of input.lineDecisions) {
      const origLine = claim.lines.find((l) => l.id === ld.lineId);
      if (!origLine) continue;
      if ((ld.status === "REDUCED" || ld.status === "REJECTED") && (!ld.reason || ld.reason.trim().length < 3)) {
        throw new Error("A written reason is required when reducing or rejecting a claim line.");
      }
      await prisma.expenseClaimLine.update({
        where: { id: ld.lineId },
        data: {
          status: ld.status,
          approvedAmount: ld.status === "REJECTED" ? 0 : ld.approvedAmount ?? Number(origLine.amount),
          decisionReason: ld.reason?.trim() || null,
        },
      });
    }
  }

  const freshLines = await prisma.expenseClaimLine.findMany({ where: { claimId: claim.id } });
  const totals =
    freshLines.length > 0
      ? computeApprovedClaimTotals(
          freshLines.map((l) => ({
            claimedAmount: Number(l.amount),
            approvedAmount: l.approvedAmount !== null ? Number(l.approvedAmount) : Number(l.amount),
            status: l.status,
          }))
        )
      : { claimedTotal: Number(claim.amount), approvedTotal: Number(claim.approvedAmount ?? claim.amount), reducedCount: 0, rejectedCount: 0 };

  const guard = canActorApproveExpense({
    actorEmployeeId: actor.employeeId,
    claimEmployeeId: claim.employeeId,
    actorHrmRole: actor.hrmRole,
    claimStatus: claim.status,
    requiresStage3Hr: totals.approvedTotal > Number(policy.stage3ApprovalLimit),
  });
  if (!guard.allowed) throw new Error(guard.reason || "FORBIDDEN");

  if ((input.decision === "REJECT" || input.decision === "SEND_BACK") && (!input.comment || input.comment.trim().length < 3)) {
    throw new Error("A reason / comment is required to reject or send back an expense claim.");
  }

  const nextStatus =
    input.decision === "REJECT"
      ? ExpenseStatus.REJECTED
      : input.decision === "SEND_BACK"
      ? ExpenseStatus.SENT_BACK
      : (guard.nextStatus as ExpenseStatus);

  const prevComments = Array.isArray(claim.commentsJson) ? (claim.commentsJson as Array<Record<string, unknown>>) : [];
  const nextComments = [
    ...prevComments,
    {
      id: `c-${Date.now()}`,
      actorName: actor.user.name,
      role: actor.hrmRole,
      action: input.decision,
      text: input.comment?.trim() || `${input.decision} (Approved Rs.${totals.approvedTotal})`,
      createdAt: new Date().toISOString(),
    },
  ];

  const isStage1 = claim.status === ExpenseStatus.PENDING_MANAGER;
  const isStage2 = claim.status === ExpenseStatus.PENDING_ACCOUNTS;
  const isStage3 = claim.status === ExpenseStatus.PENDING_HR;

  const updated = await prisma.expenseClaim.update({
    where: { id: claim.id },
    data: {
      status: nextStatus,
      approvedAmount: nextStatus === ExpenseStatus.REJECTED ? 0 : totals.approvedTotal,
      commentsJson: nextComments as unknown as Prisma.InputJsonValue,
      ...(isStage1
        ? {
            managerId: actor.employeeId,
            managerComment: input.comment?.trim() || null,
            managerReviewedAt: new Date(),
          }
        : {}),
      ...(isStage2
        ? {
            accountsId: actor.employeeId,
            accountsComment: input.comment?.trim() || null,
            accountsReviewedAt: new Date(),
          }
        : {}),
      ...(isStage3
        ? {
            hrId: actor.user.id,
            hrComment: input.comment?.trim() || null,
            hrReviewedAt: new Date(),
          }
        : {}),
    },
  });

  if (nextStatus === ExpenseStatus.PENDING_ACCOUNTS) {
    const accountsUsers = await prisma.employee.findMany({
      where: { hrmRole: HrmRole.ACCOUNTANT, userId: { not: null }, deletedAt: null },
      select: { userId: true },
    });
    await notifyUsers(
      accountsUsers.map((a) => a.userId),
      {
        title: `Expense Ready for Accounts Review: ${claim.claimNumber}`,
        message: `${claim.employee.fullName} (Rs.${totals.approvedTotal.toLocaleString("en-IN")}) approved by Manager.`,
        type: "EXPENSE_PENDING_ACCOUNTS",
      }
    );
  } else {
    await notifyUsers([claim.employee.userId], {
      title: `Expense Claim ${nextStatus}: ${claim.claimNumber}`,
      message: `${claim.title || claim.category}: ${input.comment?.trim() || `Approved for Rs.${totals.approvedTotal.toLocaleString("en-IN")}`}`,
      type: `EXPENSE_${nextStatus}`,
    });
  }

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "ExpenseClaim",
    entityId: updated.id,
    before: { status: claim.status, approvedAmount: Number(claim.approvedAmount ?? claim.amount) },
    after: { status: updated.status, approvedAmount: totals.approvedTotal, comment: input.comment },
    request,
  });

  return updated;
}

export async function bulkApproveCleanClaims(actor: HrmActor, claimIds: string[], request?: Request) {
  let approvedCount = 0;
  for (const id of claimIds) {
    const claim = await prisma.expenseClaim.findUnique({ where: { id } });
    if (!claim) continue;
    const flags = Array.isArray(claim.policyFlagsJson) ? (claim.policyFlagsJson as unknown[]) : [];
    if (flags.length > 0) continue; // Only clean zero-flag claims allowed in bulk
    await reviewExpenseClaim(actor, { claimId: id, decision: "APPROVE", comment: "Bulk clean approval" }, request);
    approvedCount += 1;
  }
  return { approvedCount };
}

export async function requestOrProcessTravelAdvance(
  actor: HrmActor,
  input: {
    action: "REQUEST" | "APPROVE" | "REJECT";
    advanceId?: string;
    amount?: number;
    purpose?: string;
    expectedFromDate?: string;
    expectedToDate?: string;
    comment?: string;
  },
  request?: Request
) {
  if (input.action === "REQUEST") {
    if (!actor.employeeId) throw new Error("Employee profile required.");
    const cnt = await prisma.travelAdvance.count();
    const advanceNumber = `ADV-${new Date().getUTCFullYear()}-${String(cnt + 201).padStart(4, "0")}`;
    const created = await prisma.travelAdvance.create({
      data: {
        advanceNumber,
        employeeId: actor.employeeId,
        amount: Number(input.amount || 0),
        purpose: (input.purpose || "Outstation travel advance").trim(),
        expectedFromDate: new Date(`${(input.expectedFromDate || new Date().toISOString().slice(0, 10)).slice(0, 10)}T00:00:00Z`),
        expectedToDate: new Date(`${(input.expectedToDate || new Date().toISOString().slice(0, 10)).slice(0, 10)}T00:00:00Z`),
        status: ExpenseStatus.PENDING_MANAGER,
      },
    });
    await logAudit({
      actorId: actor.user.id,
      action: "CREATE",
      entityType: "TravelAdvance",
      entityId: created.id,
      after: { advanceNumber, amount: Number(created.amount) },
      request,
    });
    return created;
  }

  if (!input.advanceId) throw new Error("advanceId is required.");
  const adv = await prisma.travelAdvance.findUnique({ where: { id: input.advanceId } });
  if (!adv) throw new Error("Travel advance not found.");

  const guard = canActorApproveExpense({
    actorEmployeeId: actor.employeeId,
    claimEmployeeId: adv.employeeId,
    actorHrmRole: actor.hrmRole,
    claimStatus: adv.status,
    requiresStage3Hr: false,
  });
  if (!guard.allowed) throw new Error(guard.reason || "FORBIDDEN");

  const nextStatus = input.action === "REJECT" ? ExpenseStatus.REJECTED : (guard.nextStatus as ExpenseStatus);
  const updated = await prisma.travelAdvance.update({
    where: { id: adv.id },
    data: {
      status: nextStatus,
      ...(adv.status === ExpenseStatus.PENDING_MANAGER
        ? { managerId: actor.employeeId, managerComment: input.comment?.trim() || null }
        : { accountsId: actor.employeeId, accountsComment: input.comment?.trim() || null }),
    },
  });
  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "TravelAdvance",
    entityId: updated.id,
    before: { status: adv.status },
    after: { status: updated.status },
    request,
  });
  return updated;
}

export async function createExpensePayoutBatch(
  actor: HrmActor,
  input: {
    claimIds: string[];
    advanceIds: string[];
    payoutDate: string;
    paymentRef: string;
    paymentMode: "BANK_BATCH" | "UPI" | "NEFT";
    notes?: string;
  },
  request?: Request
) {
  if (!isAccountantOrHr(actor)) throw new Error("Only Accountant or HR Admin can process expense payouts.");
  if (!input.paymentRef?.trim()) throw new Error("Bank/UPI payment reference is required.");

  const claims = input.claimIds.length > 0
    ? await prisma.expenseClaim.findMany({
        where: { id: { in: input.claimIds } },
        include: { employee: { select: { userId: true, fullName: true } } },
      })
    : [];
  const advances = input.advanceIds.length > 0
    ? await prisma.travelAdvance.findMany({
        where: { id: { in: input.advanceIds }, status: ExpenseStatus.APPROVED, paidAt: null },
        include: { employee: { select: { userId: true } } },
      })
    : [];

  for (const c of claims) {
    const chk = canPayExpenseClaim({ status: c.status, paidAt: c.paidAt, payrollItemId: c.payrollItemId });
    if (!chk.allowed) throw new Error(`${c.claimNumber}: ${chk.reason}`);
  }

  const pDate = new Date(`${input.payoutDate.slice(0, 10)}T00:00:00Z`);
  const cnt = await prisma.expensePayoutBatch.count();
  const batchNumber = `PAY-EXP-${new Date().getUTCFullYear()}-${String(cnt + 101).padStart(3, "0")}`;

  let totalPaidOut = 0;

  const batch = await prisma.$transaction(async (tx) => {
    const createdBatch = await tx.expensePayoutBatch.create({
      data: {
        batchNumber,
        payoutDate: pDate,
        paymentRef: input.paymentRef.trim(),
        paymentMode: input.paymentMode,
        totalAmount: 0,
        claimCount: claims.length,
        advanceCount: advances.length,
        notes: input.notes?.trim() || null,
        createdById: actor.user.id,
      },
    });

    for (const c of claims) {
      const appAmt = Number(c.approvedAmount ?? c.amount);
      const empAdvs = await tx.travelAdvance.findMany({
        where: { employeeId: c.employeeId, status: ExpenseStatus.PAID },
        orderBy: { createdAt: "asc" },
      });
      const outstanding = empAdvs.reduce(
        (s, a) => s + Math.max(0, roundTwo(Number(a.amount) - Number(a.settledAmount) - Number(a.recoveredAmount))),
        0
      );
      const sett = calculateAdvanceSettlement({ outstandingAdvance: outstanding, approvedClaimTotal: appAmt });

      // Apply settlement FIFO against employee's open advances
      let toSettle = sett.adjustedAgainstAdvance;
      for (const a of empAdvs) {
        if (toSettle <= 0) break;
        const rem = Math.max(0, roundTwo(Number(a.amount) - Number(a.settledAmount) - Number(a.recoveredAmount)));
        const take = Math.min(toSettle, rem);
        if (take > 0) {
          await tx.travelAdvance.update({
            where: { id: a.id },
            data: {
              settledAmount: { increment: take },
              ...(rem - take <= 0.01 ? { settledAt: new Date() } : {}),
            },
          });
          toSettle = roundTwo(toSettle - take);
        }
      }

      totalPaidOut = roundTwo(totalPaidOut + sett.netPayableToEmployee);
      await tx.expenseClaim.update({
        where: { id: c.id },
        data: {
          status: ExpenseStatus.PAID,
          advanceAdjustedAmount: sett.adjustedAgainstAdvance,
          netPayableAmount: sett.netPayableToEmployee,
          paidAt: pDate,
          payoutRef: input.paymentRef.trim(),
          payoutMode: input.paymentMode,
          payoutBatchId: createdBatch.id,
        },
      });
    }

    for (const a of advances) {
      totalPaidOut = roundTwo(totalPaidOut + Number(a.amount));
      await tx.travelAdvance.update({
        where: { id: a.id },
        data: {
          status: ExpenseStatus.PAID,
          paidAt: pDate,
          paymentRef: input.paymentRef.trim(),
          payoutBatchId: createdBatch.id,
        },
      });
    }

    return tx.expensePayoutBatch.update({
      where: { id: createdBatch.id },
      data: { totalAmount: totalPaidOut },
    });
  });

  await notifyUsers(
    [...claims.map((c) => c.employee.userId), ...advances.map((a) => a.employee.userId)],
    {
      title: `Expense Payout Processed (${batchNumber})`,
      message: `Paid via ${input.paymentMode} (Ref: ${input.paymentRef.trim()}) on ${input.payoutDate}.`,
      type: "EXPENSE_PAID",
    }
  );

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "ExpensePayoutBatch",
    entityId: batch.id,
    after: { batchNumber, totalAmount: totalPaidOut, claimCount: claims.length, advanceCount: advances.length },
    request,
  });

  return batch;
}

export async function createPostPaymentReversal(
  actor: HrmActor,
  claimId: string,
  reason: string,
  request?: Request
) {
  if (!isHrAdmin(actor) && !isAccountantOrHr(actor)) throw new Error("FORBIDDEN");
  if (!reason || reason.trim().length < 5) throw new Error("A written reason is required for a post-payment reversal.");
  const orig = await prisma.expenseClaim.findUnique({ where: { id: claimId } });
  if (!orig || orig.status !== ExpenseStatus.PAID) throw new Error("Only PAID claims require a reversal entry.");

  const rev = await prisma.expenseClaim.create({
    data: {
      claimNumber: `${orig.claimNumber}-REV`,
      employeeId: orig.employeeId,
      title: `Reversal of ${orig.claimNumber}`,
      category: orig.category,
      expenseDate: new Date(),
      amount: -Math.abs(Number(orig.approvedAmount ?? orig.amount)),
      approvedAmount: -Math.abs(Number(orig.approvedAmount ?? orig.amount)),
      description: reason.trim(),
      status: ExpenseStatus.APPROVED,
      reversalOfClaimId: orig.id,
      reversalReason: reason.trim(),
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "CREATE",
    entityType: "ExpenseClaimReversal",
    entityId: rev.id,
    after: { originalClaimId: orig.id, reason: reason.trim() },
    request,
  });
  return rev;
}

export async function updateExpensePolicySettings(
  actor: HrmActor,
  input: Record<string, unknown>,
  request?: Request
) {
  if (!isHrAdmin(actor)) throw new Error("FORBIDDEN");
  const cur = await ensureExpensePolicySettings();
  const prevHist = Array.isArray(cur.changeHistoryJson) ? (cur.changeHistoryJson as Array<Record<string, unknown>>) : [];

  const updated = await prisma.expensePolicySettings.update({
    where: { id: "default" },
    data: {
      effectiveFrom: input.effectiveFrom ? new Date(`${String(input.effectiveFrom).slice(0, 10)}T00:00:00Z`) : new Date(),
      noReceiptLimit: Number(input.noReceiptLimit ?? cur.noReceiptLimit),
      claimWindowDays: Number(input.claimWindowDays ?? cur.claimWindowDays),
      stage3ApprovalLimit: Number(input.stage3ApprovalLimit ?? cur.stage3ApprovalLimit),
      autoEscalateDays: Number(input.autoEscalateDays ?? cur.autoEscalateDays),
      distanceMismatchPercent: Number(input.distanceMismatchPercent ?? cur.distanceMismatchPercent),
      advanceSettlementDays: Number(input.advanceSettlementDays ?? cur.advanceSettlementDays),
      vehicleRatesJson: input.vehicleRates ? (input.vehicleRates as Prisma.InputJsonValue) : (cur.vehicleRatesJson as Prisma.InputJsonValue),
      categoryRulesJson: input.categoryRules ? (input.categoryRules as Prisma.InputJsonValue) : (cur.categoryRulesJson as Prisma.InputJsonValue),
      departmentBudgetsJson: input.departmentBudgets ? (input.departmentBudgets as Prisma.InputJsonValue) : (cur.departmentBudgetsJson as Prisma.InputJsonValue),
      changeHistoryJson: [
        {
          date: new Date().toISOString().slice(0, 10),
          actorName: actor.user.name,
          reason: String(input.changeReason || "Policy settings updated"),
          noReceiptLimit: Number(input.noReceiptLimit ?? cur.noReceiptLimit),
          claimWindowDays: Number(input.claimWindowDays ?? cur.claimWindowDays),
        },
        ...prevHist.slice(0, 19),
      ] as unknown as Prisma.InputJsonValue,
    },
  });

  await logAudit({
    actorId: actor.user.id,
    action: "UPDATE",
    entityType: "ExpensePolicySettings",
    entityId: "default",
    after: {
      noReceiptLimit: Number(updated.noReceiptLimit),
      claimWindowDays: updated.claimWindowDays,
      stage3ApprovalLimit: Number(updated.stage3ApprovalLimit),
    },
    request,
  });

  return updated;
}

export async function runExpenseEscalationAndReminderSweep(now = new Date()) {
  const policy = await ensureExpensePolicySettings();
  const [pendingClaims, openAdvs, hrUsers] = await Promise.all([
    prisma.expenseClaim.findMany({
      where: { status: { in: [ExpenseStatus.PENDING_MANAGER, ExpenseStatus.PENDING_ACCOUNTS] } },
      include: { employee: { select: { fullName: true } } },
    }),
    prisma.travelAdvance.findMany({
      where: { status: ExpenseStatus.PAID, reminderSentAt: null },
      include: { employee: { select: { userId: true, fullName: true } } },
    }),
    prisma.employee.findMany({ where: { hrmRole: HrmRole.HR_ADMIN, userId: { not: null }, deletedAt: null }, select: { userId: true } }),
  ]);

  let escalatedClaims = 0;
  for (const c of pendingClaims) {
    if (shouldEscalateExpenseClaim({ status: c.status, submittedAt: c.submittedAt, escalatedAt: c.escalatedAt, autoEscalateDays: policy.autoEscalateDays, now })) {
      await prisma.expenseClaim.update({ where: { id: c.id }, data: { escalatedAt: now } });
      await notifyUsers(hrUsers.map((h) => h.userId), {
        title: `Auto-Escalated Expense Claim: ${c.claimNumber}`,
        message: `${c.employee.fullName} (Rs.${Number(c.amount)}) pending for >${policy.autoEscalateDays} days.`,
        type: "EXPENSE_ESCALATED",
      });
      escalatedClaims += 1;
    }
  }

  const advCutoff = new Date(now.getTime() - policy.advanceSettlementDays * 86_400_000);
  let advanceReminders = 0;
  for (const a of openAdvs) {
    const rem = roundTwo(Number(a.amount) - Number(a.settledAmount) - Number(a.recoveredAmount));
    if (rem > 0 && a.paidAt && a.paidAt <= advCutoff) {
      await prisma.travelAdvance.update({ where: { id: a.id }, data: { reminderSentAt: now } });
      await notifyUsers([a.employee.userId], {
        title: `Travel Advance Settlement Reminder: ${a.advanceNumber}`,
        message: `Rs.${rem.toLocaleString("en-IN")} remains unsettled beyond ${policy.advanceSettlementDays} days. Submit claims to settle.`,
        type: "EXPENSE_ADVANCE_REMINDER",
      });
      advanceReminders += 1;
    }
  }

  return { escalatedClaims, advanceReminders };
}

export async function exportExpenseDocument(
  actor: HrmActor,
  params: { type: string; format: "CSV" | "EXCEL" | "PDF"; batchId?: string; claimId?: string },
  request?: Request
): Promise<{ filename: string; mimeType: string; content: Buffer | string }> {
  const docType = params.type.toUpperCase();
  assertExportRateLimit(actor.user.id, `EXPENSE_${docType}`);

  if (docType === "PAYOUT_STATEMENT_PDF" && params.claimId) {
    const claim = await prisma.expenseClaim.findUnique({
      where: { id: params.claimId },
      include: { employee: true, lines: true, payoutBatch: true },
    });
    if (!claim) throw new Error("Claim not found.");
    if (!isAccountantOrHr(actor) && claim.employeeId !== actor.employeeId) throw new Error("FORBIDDEN");

    const pdf = buildTablePdf({
      title: `EXPENSE PAYOUT STATEMENT — ${claim.claimNumber}`,
      subtitle: `${claim.employee.fullName} (${claim.employee.empCode}) | Status: ${claim.status} | Ref: ${claim.payoutRef || "Pending"}`,
      companyName: "Joyous Industries Pvt. Ltd.",
      companyAddress: "Ahmedabad, Gujarat",
      headers: ["Date", "Category", "Vendor", "Description", "Claimed", "Approved", "Decision"],
      rows: [
        ...claim.lines.map((l) => [
          l.lineDate.toISOString().slice(0, 10),
          l.category,
          l.vendorName || "-",
          l.description,
          Number(l.amount),
          Number(l.approvedAmount ?? l.amount),
          l.status,
        ]),
        ["TOTAL", "-", "-", `Adv Adjusted: ${Number(claim.advanceAdjustedAmount)} | Net Payable: ${Number(claim.netPayableAmount ?? claim.approvedAmount ?? claim.amount)}`, Number(claim.amount), Number(claim.approvedAmount ?? claim.amount), claim.payoutMode || "-"],
      ],
      disclaimer: "Employee Expense Reimbursement Statement.",
    });
    return { filename: `Payout-Statement-${claim.claimNumber}.pdf`, mimeType: "application/pdf", content: pdf };
  }

  if (!isAccountantOrHr(actor)) throw new Error("FORBIDDEN");

  if (docType === "BATCH_BANK_CSV" && params.batchId) {
    const claims = await prisma.expenseClaim.findMany({
      where: { payoutBatchId: params.batchId },
      include: { employee: { select: { empCode: true, fullName: true, bankName: true, bankAccountNumber: true, bankIfsc: true } } },
    });
    const lines = [
      "EmpCode,BeneficiaryName,BankName,AccountNo,IFSC,ClaimNo,NetPayableINR,PaymentRef",
      ...claims.map((c) =>
        [
          c.employee.empCode,
          `"${c.employee.fullName}"`,
          `"${c.employee.bankName || ""}"`,
          c.employee.bankAccountNumber || "",
          c.employee.bankIfsc || "",
          c.claimNumber,
          Number(c.netPayableAmount ?? c.approvedAmount ?? c.amount),
          c.payoutRef || "",
        ].join(",")
      ),
    ];
    return { filename: `Expense-Bank-Transfer-${params.batchId}.csv`, mimeType: "text/csv; charset=utf-8", content: lines.join("\r\n") };
  }

  const ws = await getExpensesWorkspace(actor, {});
  const headers = ["Claim No", "Date", "Emp Code", "Employee", "Department", "Category", "Claimed", "Approved", "Net Payable", "Status", "Flags"];
  const rows = ws.claims.map((c) => [
    c.claimNumber,
    c.expenseDate,
    c.empCode,
    c.employeeName,
    c.departmentName,
    c.category,
    c.amount,
    c.approvedAmount,
    c.netPayableAmount,
    c.status,
    c.policyFlags.map((f) => f.code).join(", ") || "Clean",
  ]);

  await logAudit({
    actorId: actor.user.id,
    action: "VIEW_SENSITIVE",
    entityType: `ExpenseExport:${docType}`,
    entityId: "all",
    request,
  });

  if (params.format === "PDF") {
    const pdf = buildTablePdf({
      title: `EXPENSES & REIMBURSEMENTS REPORT`,
      subtitle: `Claims: ${rows.length} | Paid This Month: Rs.${ws.dashboard.cards.paidThisMonth}`,
      companyName: "Joyous Industries Pvt. Ltd.",
      companyAddress: "Ahmedabad, Gujarat",
      headers,
      rows,
    });
    return { filename: `Expense-Report-${new Date().toISOString().slice(0, 10)}.pdf`, mimeType: "application/pdf", content: pdf };
  }

  const xml = buildTableWorkbookXml([{ name: "Expenses Report", headers, rows }], "Joyous Industries — Expenses & Reimbursements Report");
  return { filename: `Expense-Report-${new Date().toISOString().slice(0, 10)}.xls`, mimeType: "application/vnd.ms-excel; charset=utf-8", content: xml };
}
