-- D10 invoice estimator freeze + portal display (Jan 2, 2027).
-- Additive nullable JSON columns only; no existing row touched.
-- estimator_override_json: tri-state per-invoice override (NULL =
-- inherit Settings default; {"suppressed":true} = no Estimator block;
-- {name,mobile,email} = this invoice's estimator), same shape as
-- proposals.estimator_override_json.
-- estimator_frozen_json: {"estimator": {name,mobile,email}|null}
-- written inside the send transition; NULL = draft/legacy invoice,
-- renders fall through to override/Settings exactly as before.
-- Apply staging first under standing governance; production only with
-- Billy's production-environment approval. Nothing sends from this.

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS estimator_override_json jsonb,
  ADD COLUMN IF NOT EXISTS estimator_frozen_json jsonb;
