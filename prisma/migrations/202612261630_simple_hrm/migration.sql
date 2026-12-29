ALTER TYPE "DocRequestStatus" ADD VALUE IF NOT EXISTS 'VERIFIED';
ALTER TYPE "DocRequestStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TABLE "EmployeeDocumentRequest" ADD COLUMN IF NOT EXISTS "reviewReason" TEXT,
  ADD COLUMN IF NOT EXISTS "expiresOn" DATE, ADD COLUMN IF NOT EXISTS "remindedAt" TIMESTAMP(3);
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS "trackingEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AttendanceRecord" ADD COLUMN IF NOT EXISTS "overtimeRejectedAt" TIMESTAMP(3);
CREATE TABLE IF NOT EXISTS "OvertimePlan" (
 "id" TEXT PRIMARY KEY, "employeeId" TEXT NOT NULL REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "date" DATE NOT NULL, "minutes" INTEGER NOT NULL, "reason" TEXT NOT NULL,
 "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING', "reviewedBy" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "OvertimePlan_employeeId_date_idx" ON "OvertimePlan"("employeeId","date");
CREATE UNIQUE INDEX IF NOT EXISTS "one_active_plan" ON "OvertimePlan"("employeeId","date") WHERE status IN ('PENDING','APPROVED');
