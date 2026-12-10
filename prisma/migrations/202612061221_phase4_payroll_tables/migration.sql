-- Phase 4: Payroll & Payslips Migration (PostgreSQL, non-destructive)

CREATE TABLE IF NOT EXISTS "PayrollSettings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "effectiveFrom" DATE NOT NULL DEFAULT CURRENT_DATE,
  "hourlyRateFormula" TEXT NOT NULL DEFAULT 'GROSS_26_8',
  "hourlyRateDivisorDays" INTEGER NOT NULL DEFAULT 26,
  "hourlyRateDivisorHours" INTEGER NOT NULL DEFAULT 8,
  "roundingRule" TEXT NOT NULL DEFAULT 'NEAREST_RUPEE',
  "varianceAlertPercent" DOUBLE PRECISION NOT NULL DEFAULT 20,
  "payslipPasswordMode" TEXT NOT NULL DEFAULT 'NONE',
  "defaultSalesIncentivePct" DOUBLE PRECISION NOT NULL DEFAULT 2.0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PayrollSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SalaryTemplate" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "grade" TEXT NOT NULL,
  "basicPercent" DECIMAL(5,2) NOT NULL DEFAULT 50,
  "hraPercent" DECIMAL(5,2) NOT NULL DEFAULT 40,
  "conveyanceFixed" DECIMAL(10,2) NOT NULL DEFAULT 1600,
  "medicalFixed" DECIMAL(10,2) NOT NULL DEFAULT 1250,
  "otherAllowancesFixed" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "pfApplicable" BOOLEAN NOT NULL DEFAULT true,
  "pfOnFullBasic" BOOLEAN NOT NULL DEFAULT false,
  "esiApplicable" BOOLEAN NOT NULL DEFAULT false,
  "ptApplicable" BOOLEAN NOT NULL DEFAULT true,
  "customComponentsJson" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalaryTemplate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SalaryTemplate_grade_key" ON "SalaryTemplate"("grade");

ALTER TABLE "SalaryStructure"
  ADD COLUMN IF NOT EXISTS "customComponentsJson" JSONB,
  ADD COLUMN IF NOT EXISTS "taxRegime" TEXT NOT NULL DEFAULT 'NEW',
  ADD COLUMN IF NOT EXISTS "templateGrade" TEXT,
  ADD COLUMN IF NOT EXISTS "revisionReason" TEXT;
CREATE INDEX IF NOT EXISTS "SalaryStructure_employeeId_effectiveFrom_idx" ON "SalaryStructure"("employeeId", "effectiveFrom");

CREATE TABLE IF NOT EXISTS "TaxDeclaration" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "fyYear" TEXT NOT NULL,
  "taxRegime" TEXT NOT NULL DEFAULT 'NEW',
  "section80C" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "section80D" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "hraRentPaid" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "homeLoanInterest" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "otherDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "previousEmployerIncome" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "previousEmployerTds" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "notes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "hrComment" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaxDeclaration_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TaxDeclaration_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "TaxDeclaration_employeeId_fyYear_key" ON "TaxDeclaration"("employeeId", "fyYear");

ALTER TABLE "PayrollRun"
  ADD COLUMN IF NOT EXISTS "runType" TEXT NOT NULL DEFAULT 'REGULAR',
  ADD COLUMN IF NOT EXISTS "cycleKey" TEXT NOT NULL DEFAULT 'REGULAR',
  ADD COLUMN IF NOT EXISTS "label" TEXT,
  ADD COLUMN IF NOT EXISTS "totalEmployerCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "accountantConfirmedById" TEXT,
  ADD COLUMN IF NOT EXISTS "accountantConfirmedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "paidById" TEXT,
  ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "paymentDate" DATE,
  ADD COLUMN IF NOT EXISTS "paymentRef" TEXT,
  ADD COLUMN IF NOT EXISTS "overrideFlagBlock" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "overrideReason" TEXT,
  ADD COLUMN IF NOT EXISTS "checklistJson" JSONB,
  ADD COLUMN IF NOT EXISTS "unlockedById" TEXT,
  ADD COLUMN IF NOT EXISTS "unlockedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "unlockedReason" TEXT;

DROP INDEX IF EXISTS "PayrollRun_month_year_key";
CREATE UNIQUE INDEX IF NOT EXISTS "PayrollRun_month_year_cycleKey_key" ON "PayrollRun"("month", "year", "cycleKey");
CREATE INDEX IF NOT EXISTS "PayrollRun_year_month_idx" ON "PayrollRun"("year", "month");

ALTER TABLE "PayrollItem"
  ADD COLUMN IF NOT EXISTS "arrearsEarned" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "otherEarnings" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "manualAdjustment" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "manualAdjustmentReason" TEXT,
  ADD COLUMN IF NOT EXISTS "pfEmployerEps" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "pfEmployerEpf" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "esiContinuationApplied" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "loanEmiDeducted" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "employerCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "variancePercent" DECIMAL(7,2),
  ADD COLUMN IF NOT EXISTS "isHeld" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "holdReason" TEXT,
  ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "paymentRef" TEXT,
  ADD COLUMN IF NOT EXISTS "tdsWorkingJson" JSONB,
  ADD COLUMN IF NOT EXISTS "warningsJson" JSONB;

ALTER TABLE "EmployeeLoanAdvance"
  ADD COLUMN IF NOT EXISTS "startMonth" INTEGER NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS "startYear" INTEGER NOT NULL DEFAULT 2026,
  ADD COLUMN IF NOT EXISTS "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS "approvedById" TEXT,
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "foreclosedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "foreclosedReason" TEXT;

CREATE TABLE IF NOT EXISTS "LoanInstallment" (
  "id" TEXT NOT NULL,
  "loanId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "month" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "scheduledAmount" DECIMAL(12,2) NOT NULL,
  "deductedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
  "payrollItemId" TEXT,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoanInstallment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LoanInstallment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoanAdvance"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "LoanInstallment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "LoanInstallment_payrollItemId_fkey" FOREIGN KEY ("payrollItemId") REFERENCES "PayrollItem"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "LoanInstallment_loanId_month_year_key" ON "LoanInstallment"("loanId", "month", "year");
CREATE INDEX IF NOT EXISTS "LoanInstallment_employeeId_month_year_idx" ON "LoanInstallment"("employeeId", "month", "year");

CREATE TABLE IF NOT EXISTS "IncentiveBonusEntry" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "month" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'BONUS',
  "sourceType" TEXT NOT NULL DEFAULT 'MANUAL',
  "crmWonValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "incentivePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "amount" DECIMAL(12,2) NOT NULL,
  "description" TEXT NOT NULL,
  "status" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED',
  "payrollItemId" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IncentiveBonusEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IncentiveBonusEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "IncentiveBonusEntry_payrollItemId_fkey" FOREIGN KEY ("payrollItemId") REFERENCES "PayrollItem"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "IncentiveBonusEntry_employeeId_month_year_status_idx" ON "IncentiveBonusEntry"("employeeId", "month", "year", "status");
