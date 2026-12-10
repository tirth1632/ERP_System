-- Phase 3: Leave Management Migration (PostgreSQL, non-destructive backfill + new tables)

-- 1. Department minimum staffing thresholds for Team Calendar warnings
ALTER TABLE "Department"
  ADD COLUMN IF NOT EXISTS "minStaffingCount" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "minStaffingPercent" INTEGER NOT NULL DEFAULT 50;

-- 3. Global Leave Settings singleton
CREATE TABLE IF NOT EXISTS "LeaveSettings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "managerApprovalMaxDays" INTEGER NOT NULL DEFAULT 5,
  "autoEscalateDays" INTEGER NOT NULL DEFAULT 3,
  "backdatedMaxDays" INTEGER NOT NULL DEFAULT 7,
  "autoConvertExcessToUnpaid" BOOLEAN NOT NULL DEFAULT true,
  "compOffExpiryDays" INTEGER NOT NULL DEFAULT 60,
  "lowBalanceThreshold" DECIMAL(4,2) NOT NULL DEFAULT 2,
  "weeklyOffDays" JSONB NOT NULL DEFAULT '[0]',
  "secondFourthSatOff" BOOLEAN NOT NULL DEFAULT true,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveSettings_pkey" PRIMARY KEY ("id")
);

-- 4. Extend LeavePolicy safely (preserve existing rows by backfilling code before NOT NULL/UNIQUE)
ALTER TABLE "LeavePolicy"
  ADD COLUMN IF NOT EXISTS "code" TEXT,
  ADD COLUMN IF NOT EXISTS "description" TEXT,
  ADD COLUMN IF NOT EXISTS "isCustom" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "colorHex" TEXT NOT NULL DEFAULT '#3b82f6',
  ADD COLUMN IF NOT EXISTS "accrualMode" TEXT NOT NULL DEFAULT 'UPFRONT',
  ADD COLUMN IF NOT EXISTS "encashmentAllowed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "encashmentMax" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "maxConsecutiveDays" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS "minNoticeDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "documentRequiredAfterDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "countSandwichDays" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "allowProbation" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "applicableGender" TEXT NOT NULL DEFAULT 'ALL',
  ADD COLUMN IF NOT EXISTS "applicableEmploymentTypes" JSONB NOT NULL DEFAULT '["PERMANENT","CONTRACT","TRAINEE"]',
  ADD COLUMN IF NOT EXISTS "proRataEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "effectiveFrom" DATE NOT NULL DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "LeavePolicy" SET "code" = "leaveType"::text WHERE "code" IS NULL;
ALTER TABLE "LeavePolicy" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "LeavePolicy" ALTER COLUMN "leaveType" SET DEFAULT 'CUSTOM';

DROP INDEX IF EXISTS "LeavePolicy_leaveType_key";
CREATE UNIQUE INDEX IF NOT EXISTS "LeavePolicy_code_key" ON "LeavePolicy"("code");
CREATE INDEX IF NOT EXISTS "LeavePolicy_leaveType_isActive_idx" ON "LeavePolicy"("leaveType", "isActive");

-- 5. Extend LeaveBalance safely & link policyId/policyCode
ALTER TABLE "LeaveBalance"
  ADD COLUMN IF NOT EXISTS "policyId" TEXT,
  ADD COLUMN IF NOT EXISTS "policyCode" TEXT,
  ADD COLUMN IF NOT EXISTS "opening" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lapsed" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "encashed" DECIMAL(5,2) NOT NULL DEFAULT 0;

UPDATE "LeaveBalance" lb
SET "policyId" = lp."id",
    "policyCode" = lp."code",
    "opening" = COALESCE(lb."carriedForward", 0)
FROM "LeavePolicy" lp
WHERE lp."leaveType" = lb."leaveType"
  AND (lb."policyId" IS NULL OR lb."policyCode" IS NULL);

ALTER TABLE "LeaveBalance" ALTER COLUMN "policyId" SET NOT NULL;
ALTER TABLE "LeaveBalance" ALTER COLUMN "policyCode" SET NOT NULL;

DROP INDEX IF EXISTS "LeaveBalance_employeeId_leaveType_fyYear_key";
CREATE UNIQUE INDEX IF NOT EXISTS "LeaveBalance_employeeId_policyCode_fyYear_key" ON "LeaveBalance"("employeeId", "policyCode", "fyYear");
CREATE INDEX IF NOT EXISTS "LeaveBalance_policyId_idx" ON "LeaveBalance"("policyId");

DO $$ BEGIN
  ALTER TABLE "LeaveBalance" ADD CONSTRAINT "LeaveBalance_policyId_fkey"
    FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- 6. Extend LeaveRequest safely & link policyId/policyCode
ALTER TABLE "LeaveRequest"
  ADD COLUMN IF NOT EXISTS "policyId" TEXT,
  ADD COLUMN IF NOT EXISTS "policyCode" TEXT,
  ADD COLUMN IF NOT EXISTS "fromDayPart" TEXT NOT NULL DEFAULT 'FULL',
  ADD COLUMN IF NOT EXISTS "toDayPart" TEXT NOT NULL DEFAULT 'FULL',
  ADD COLUMN IF NOT EXISTS "calendarDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "paidDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lopDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "approvalStage" TEXT NOT NULL DEFAULT 'MANAGER_PENDING',
  ADD COLUMN IF NOT EXISTS "requiresHrApproval" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "escalationReason" TEXT,
  ADD COLUMN IF NOT EXISTS "escalatedToHrAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "managerApprovedById" TEXT,
  ADD COLUMN IF NOT EXISTS "managerApprovedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "managerComment" TEXT,
  ADD COLUMN IF NOT EXISTS "rejectionReasonCode" TEXT,
  ADD COLUMN IF NOT EXISTS "cancellationStatus" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "cancellationReason" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelledById" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

UPDATE "LeaveRequest" lr
SET "policyId" = lp."id",
    "policyCode" = lp."code",
    "fromDayPart" = COALESCE(lr."halfDaySession", CASE WHEN lr."isHalfDay" THEN 'FIRST_HALF' ELSE 'FULL' END),
    "toDayPart" = COALESCE(lr."halfDaySession", CASE WHEN lr."isHalfDay" THEN 'FIRST_HALF' ELSE 'FULL' END),
    "calendarDays" = lr."days",
    "paidDays" = CASE WHEN lp."isPaid" THEN lr."days" ELSE 0 END,
    "lopDays" = CASE WHEN lp."isPaid" THEN 0 ELSE lr."days" END,
    "approvalStage" = CASE
      WHEN lr."status" = 'APPROVED' THEN 'COMPLETED'
      WHEN lr."status" = 'REJECTED' THEN 'REJECTED'
      WHEN lr."status" = 'CANCELLED' THEN 'CANCELLED'
      ELSE 'MANAGER_PENDING'
    END
FROM "LeavePolicy" lp
WHERE lp."leaveType" = lr."leaveType"
  AND (lr."policyId" IS NULL OR lr."policyCode" IS NULL);

ALTER TABLE "LeaveRequest" ALTER COLUMN "policyId" SET NOT NULL;
ALTER TABLE "LeaveRequest" ALTER COLUMN "policyCode" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "LeaveRequest_fyYear_status_idx" ON "LeaveRequest"("fyYear", "status");

DO $$ BEGIN
  ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_policyId_fkey"
    FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- 7. LeaveRequestDay breakdown table
CREATE TABLE IF NOT EXISTS "LeaveRequestDay" (
  "id" TEXT NOT NULL,
  "leaveRequestId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "dayPart" TEXT NOT NULL DEFAULT 'FULL',
  "dayValue" DECIMAL(3,2) NOT NULL,
  "isCounted" BOOLEAN NOT NULL DEFAULT true,
  "nonCountedReason" TEXT,
  "isPaid" BOOLEAN NOT NULL DEFAULT true,
  "isLop" BOOLEAN NOT NULL DEFAULT false,
  "previousAttendanceStatus" "AttendanceStatus",
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveRequestDay_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveRequestDay_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeaveRequestDay_leaveRequestId_date_key" ON "LeaveRequestDay"("leaveRequestId", "date");
CREATE INDEX IF NOT EXISTS "LeaveRequestDay_employeeId_date_idx" ON "LeaveRequestDay"("employeeId", "date");

-- 8. LeaveLedger table
CREATE TABLE IF NOT EXISTS "LeaveLedger" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "policyId" TEXT NOT NULL,
  "policyCode" TEXT NOT NULL,
  "leaveType" "LeaveType" NOT NULL,
  "fyYear" TEXT NOT NULL,
  "entryType" TEXT NOT NULL,
  "days" DECIMAL(6,2) NOT NULL,
  "balanceAfter" DECIMAL(6,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "referenceType" TEXT,
  "referenceId" TEXT,
  "actorId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveLedger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveLedger_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "LeaveLedger_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "LeaveLedger_employeeId_fyYear_policyCode_idx" ON "LeaveLedger"("employeeId", "fyYear", "policyCode");
CREATE INDEX IF NOT EXISTS "LeaveLedger_createdAt_idx" ON "LeaveLedger"("createdAt");

-- 9. CompOffCredit table
CREATE TABLE IF NOT EXISTS "CompOffCredit" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "workedDate" DATE NOT NULL,
  "sourceType" TEXT NOT NULL,
  "attendanceRecordId" TEXT,
  "days" DECIMAL(4,2) NOT NULL,
  "remainingDays" DECIMAL(4,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "expiresAt" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "lapsedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompOffCredit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompOffCredit_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "CompOffCredit_employeeId_status_expiresAt_idx" ON "CompOffCredit"("employeeId", "status", "expiresAt");

-- 10. LeaveJobRun table for idempotent accrual & FY rollover jobs
CREATE TABLE IF NOT EXISTS "LeaveJobRun" (
  "id" TEXT NOT NULL,
  "jobType" TEXT NOT NULL,
  "runKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'COMPLETED',
  "summaryJson" JSONB,
  "executedById" TEXT,
  "executedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveJobRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeaveJobRun_runKey_key" ON "LeaveJobRun"("runKey");
