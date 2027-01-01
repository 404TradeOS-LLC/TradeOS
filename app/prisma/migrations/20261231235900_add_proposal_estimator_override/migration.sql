-- D10 per-document estimator override (Dec 31, 2026).
-- Proposal-level override of the Settings estimator default, edited in
-- the proposal review form and frozen into the send snapshot at send.
-- Tri-state in one nullable JSON column: NULL = inherit the Settings
-- default; {"suppressed":true} = no Estimator block on this proposal;
-- {name,mobile,email} = this proposal's estimator.
-- Additive only; no existing row touched. Apply staging first under
-- standing governance; production only with Billy's
-- production-environment approval. Nothing is enabled by this column:
-- no override row exists until a contractor saves one.

ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS estimator_override_json jsonb;
