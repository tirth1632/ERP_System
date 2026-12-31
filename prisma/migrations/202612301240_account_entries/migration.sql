BEGIN;
CREATE TABLE "AccountEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('SALE','PURCHASE','IN','OUT')),
    "reference" TEXT NOT NULL,
    "uniqueRef" TEXT,
    "party" TEXT NOT NULL,
    "bank" TEXT,
    "amount" DECIMAL(14,2) NOT NULL CHECK ("amount" > 0),
    "entryDate" DATE NOT NULL,
    "dueDate" DATE,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidReason" TEXT,
    "invoiceId" TEXT REFERENCES "AccountEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AccountEntry_uniqueRef_key" ON "AccountEntry"("uniqueRef");
CREATE INDEX "AccountEntry_kind_entryDate_idx" ON "AccountEntry"("kind", "entryDate");
CREATE INDEX "AccountEntry_invoiceId_idx" ON "AccountEntry"("invoiceId");
COMMIT;
