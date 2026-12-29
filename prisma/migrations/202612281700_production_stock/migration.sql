CREATE TABLE "StockMovement" (
  "id" TEXT PRIMARY KEY,
  "requestId" TEXT NOT NULL UNIQUE,
  "variantId" TEXT NOT NULL REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL,
  "delta" DECIMAL(14,3) NOT NULL,
  "note" TEXT NOT NULL,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("kind" IN ('OPENING','PRODUCED','RECEIVED') AND "delta" > 0)
      OR ("kind" IN ('DISPATCHED','DAMAGED') AND "delta" < 0))
);
CREATE INDEX "StockMovement_variantId_createdAt_idx" ON "StockMovement"("variantId","createdAt");
CREATE INDEX "StockMovement_createdAt_idx" ON "StockMovement"("createdAt");
