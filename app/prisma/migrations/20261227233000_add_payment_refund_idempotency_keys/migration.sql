-- Payment + refund idempotency keys (whole-app audit Dec 27, finding 9 +
-- lane 03 finding 4). Additive only: nullable key/hash column pairs on
-- payments and payment_refunds, mirroring invoices.create_request_key
-- (20261109172000). Legacy rows and unkeyed creates stay NULL; Postgres
-- unique indexes treat NULLs as distinct, so unkeyed rows never collide.
-- No RLS change: both tables already force row security and the new
-- columns inherit the existing row policies.
--
-- Rollback: revert code and leave the columns; old code never reads them.
-- Rehearse on a disposable copy: the unique indexes build transactionally
-- and may briefly block payment/refund writes.

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE payments
  ADD COLUMN create_request_key text,
  ADD COLUMN create_request_hash text,
  ADD CONSTRAINT payments_create_request_pair_check
    CHECK ((create_request_key IS NULL) = (create_request_hash IS NULL)) NOT VALID;

CREATE UNIQUE INDEX payments_org_invoice_create_request_key
  ON payments(org_id, invoice_id, create_request_key);

ALTER TABLE payment_refunds
  ADD COLUMN create_request_key text,
  ADD COLUMN create_request_hash text,
  ADD CONSTRAINT payment_refunds_create_request_pair_check
    CHECK ((create_request_key IS NULL) = (create_request_hash IS NULL)) NOT VALID;

CREATE UNIQUE INDEX payment_refunds_org_payment_create_request_key
  ON payment_refunds(org_id, payment_id, create_request_key);

COMMIT;
