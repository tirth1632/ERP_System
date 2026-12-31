-- CreateTable
CREATE TABLE "CompanySpace" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanySpace_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "CompanyGrant" (
    "company" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "CompanyGrant_pkey" PRIMARY KEY ("company","userId")
);

-- CreateTable
CREATE TABLE "CommissionPerson" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "employeeId" TEXT,
    "rate" DECIMAL(5,2) NOT NULL,
    "tokenHash" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CommissionPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionEntry" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "basis" DECIMAL(14,2) NOT NULL,
    "rate" DECIMAL(5,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "incentiveId" TEXT,
    "paidAt" TIMESTAMP(3),
    "paymentRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommissionEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommissionPerson_employeeId_key" ON "CommissionPerson"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "CommissionPerson_tokenHash_key" ON "CommissionPerson"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "CommissionEntry_incentiveId_key" ON "CommissionEntry"("incentiveId");

-- CreateIndex
CREATE INDEX "CommissionEntry_period_idx" ON "CommissionEntry"("period");

-- CreateIndex
CREATE UNIQUE INDEX "CommissionEntry_personId_reference_key" ON "CommissionEntry"("personId", "reference");

-- AddForeignKey
ALTER TABLE "CompanyGrant" ADD CONSTRAINT "CompanyGrant_company_fkey" FOREIGN KEY ("company") REFERENCES "CompanySpace"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionEntry" ADD CONSTRAINT "CommissionEntry_personId_fkey" FOREIGN KEY ("personId") REFERENCES "CommissionPerson"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
