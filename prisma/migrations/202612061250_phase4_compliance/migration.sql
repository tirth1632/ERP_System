-- Phase 4 Compliance Migration: Extended config, minimum wages, registers, and filing versions
ALTER TABLE "Employee"
  ADD COLUMN IF NOT EXISTS "skillCategory" TEXT NOT NULL DEFAULT 'SKILLED',
  ADD COLUMN IF NOT EXISTS "wageZone" TEXT NOT NULL DEFAULT 'Zone I';

ALTER TABLE "ComplianceConfig"
  ADD COLUMN IF NOT EXISTS "edliPercent" DECIMAL(5,2) NOT NULL DEFAULT 0.5,
  ADD COLUMN IF NOT EXISTS "pfAdminPercent" DECIMAL(5,2) NOT NULL DEFAULT 0.5,
  ADD COLUMN IF NOT EXISTS "ptrcNumber" TEXT NOT NULL DEFAULT 'PTRC-GJ-AHD-004821',
  ADD COLUMN IF NOT EXISTS "ptecNumber" TEXT NOT NULL DEFAULT 'PTEC-GJ-AHD-004821',
  ADD COLUMN IF NOT EXISTS "ptNumbersByLocationJson" JSONB,
  ADD COLUMN IF NOT EXISTS "ptSlabsVerifiedAt" DATE NOT NULL DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS "tanNumber" TEXT NOT NULL DEFAULT 'AHMJ01234F',
  ADD COLUMN IF NOT EXISTS "factoryLicenceNumber" TEXT NOT NULL DEFAULT 'GJ/AHD/FAC/2026/01942',
  ADD COLUMN IF NOT EXISTS "factoryLicenceValidUntil" DATE,
  ADD COLUMN IF NOT EXISTS "labourLicenceNumber" TEXT NOT NULL DEFAULT 'CLRA/AHD/2026/00817',
  ADD COLUMN IF NOT EXISTS "labourLicenceValidUntil" DATE,
  ADD COLUMN IF NOT EXISTS "authorisedSignatoryName" TEXT NOT NULL DEFAULT 'Rajesh Patel',
  ADD COLUMN IF NOT EXISTS "authorisedSignatoryDesignation" TEXT NOT NULL DEFAULT 'Managing Director',
  ADD COLUMN IF NOT EXISTS "bonusMaxPercent" DECIMAL(5,2) NOT NULL DEFAULT 20.0,
  ADD COLUMN IF NOT EXISTS "bonusEligibilityCeiling" DECIMAL(10,2) NOT NULL DEFAULT 21000,
  ADD COLUMN IF NOT EXISTS "bonusCalculationCeiling" DECIMAL(10,2) NOT NULL DEFAULT 7000,
  ADD COLUMN IF NOT EXISTS "bonusMinWorkingDays" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS "gratuityCap" DECIMAL(12,2) NOT NULL DEFAULT 2000000,
  ADD COLUMN IF NOT EXISTS "wageDefinitionMode" TEXT NOT NULL DEFAULT 'CLASSIC_BASIC';

CREATE TABLE IF NOT EXISTS "ComplianceConfigVersion" (
  "id" TEXT NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "snapshotJson" JSONB NOT NULL,
  "changeReason" TEXT,
  "changedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ComplianceConfigVersion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ComplianceConfigVersion_effectiveFrom_idx" ON "ComplianceConfigVersion"("effectiveFrom");

CREATE TABLE IF NOT EXISTS "GujaratMinimumWageRate" (
  "id" TEXT NOT NULL,
  "zone" TEXT NOT NULL DEFAULT 'Zone I',
  "skillLevel" TEXT NOT NULL,
  "basicPerDay" DECIMAL(10,2) NOT NULL,
  "daPerDay" DECIMAL(10,2) NOT NULL,
  "monthlyRate" DECIMAL(10,2) NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "verifiedNote" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GujaratMinimumWageRate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GujaratMinimumWageRate_zone_skillLevel_effectiveFrom_key" ON "GujaratMinimumWageRate"("zone", "skillLevel", "effectiveFrom");

ALTER TABLE "ComplianceTask"
  ADD COLUMN IF NOT EXISTS "quarter" TEXT,
  ADD COLUMN IF NOT EXISTS "locationId" TEXT,
  ADD COLUMN IF NOT EXISTS "trrn" TEXT,
  ADD COLUMN IF NOT EXISTS "bsrCode" TEXT,
  ADD COLUMN IF NOT EXISTS "challanSerial" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentDate" DATE,
  ADD COLUMN IF NOT EXISTS "paymentAmount" DECIMAL(14,2),
  ADD COLUMN IF NOT EXISTS "proofUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "filedById" TEXT,
  ADD COLUMN IF NOT EXISTS "escalatedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "isCustom" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "repeatRule" TEXT,
  ADD COLUMN IF NOT EXISTS "notApplicableReason" TEXT;
CREATE INDEX IF NOT EXISTS "ComplianceTask_category_dueDate_idx" ON "ComplianceTask"("category", "dueDate");

CREATE TABLE IF NOT EXISTS "StatutoryFilingFile" (
  "id" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "month" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "quarter" TEXT,
  "locationId" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "isProvisional" BOOLEAN NOT NULL DEFAULT false,
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "contentText" TEXT,
  "validationSummaryJson" JSONB,
  "reconciledDiff" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "generatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StatutoryFilingFile_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "StatutoryFilingFile_category_year_month_idx" ON "StatutoryFilingFile"("category", "year", "month");

CREATE TABLE IF NOT EXISTS "ContractorMaster" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "licenceNumber" TEXT NOT NULL,
  "workLocationId" TEXT,
  "labourCount" INTEGER NOT NULL DEFAULT 0,
  "licenceValidFrom" DATE NOT NULL,
  "licenceValidUntil" DATE NOT NULL,
  "contactPerson" TEXT,
  "contactPhone" TEXT,
  "scopeOfWork" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContractorMaster_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ContractorMaster_licenceNumber_key" ON "ContractorMaster"("licenceNumber");

CREATE TABLE IF NOT EXISTS "SafetyAccidentIncident" (
  "id" TEXT NOT NULL,
  "incidentType" TEXT NOT NULL,
  "incidentDate" DATE NOT NULL,
  "workLocationId" TEXT,
  "employeeId" TEXT,
  "title" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "actionTaken" TEXT,
  "participantsCount" INTEGER,
  "reportedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SafetyAccidentIncident_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SafetyAccidentIncident_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "SafetyAccidentIncident_incidentType_incidentDate_idx" ON "SafetyAccidentIncident"("incidentType", "incidentDate");
