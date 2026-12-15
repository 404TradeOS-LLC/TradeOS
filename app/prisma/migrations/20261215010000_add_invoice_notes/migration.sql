-- Invoice notes: customer-facing note printed on the invoice PDF (e.g.
-- owner-supplies terms the contractor could not record before — Dec 14,
-- 2026 dogfooding gap). Additive nullable column only: legacy rows stay
-- NULL, no backfill, no index. Writers are InvoicesService.create/update
-- (draft-only edits, same gate as due date); readers are the invoice DTO,
-- detail page, and PDF renderer. /ready guards invoices.notes so a
-- database behind this migration reports not_ready instead of 500ing
-- invoice reads.
ALTER TABLE invoices ADD COLUMN notes text;
