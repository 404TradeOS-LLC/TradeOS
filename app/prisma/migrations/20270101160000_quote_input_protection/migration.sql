-- Data audit Jan 1, 2027: quote-input protection (additive, nullable).
-- Supplier approval evidence binding + price-review line revision.
ALTER TABLE "supplier_price_updates" ADD COLUMN "observed_at" TIMESTAMP(3);
ALTER TABLE "supplier_price_updates" ADD COLUMN "evidence_id" TEXT;
ALTER TABLE "supplier_price_updates" ADD COLUMN "unit" TEXT;
ALTER TABLE "supplier_price_updates" ADD COLUMN "expected_material_updated_at" TIMESTAMP(3);
ALTER TABLE "estimates" ADD COLUMN "price_sources_reviewed_revision" TEXT;
