-- Opening counts may be zero. A recount records the signed difference only.
ALTER TABLE "StockMovement"
  DROP CONSTRAINT IF EXISTS "StockMovement_check",
  ADD CONSTRAINT "StockMovement_check" CHECK (
    ("kind" = 'OPENING' AND "delta" >= 0)
    OR ("kind" = 'RECOUNT' AND "delta" <> 0 AND length(trim("note")) > 0)
    OR ("kind" IN ('PRODUCED','RECEIVED') AND "delta" > 0)
    OR ("kind" IN ('DISPATCHED','DAMAGED','CONSUMED') AND "delta" < 0)
  );

