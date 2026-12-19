-- KNOWN-GAP Lane 2 (policy-matrix Suite A, PR #1480): portal session
-- scoping. Additive only: nine RESTRICTIVE SELECT policies, no existing
-- policy altered, no table altered.
--
-- A customer-portal session runs with app.role='portal_customer' and
-- app.portal_customer_id set by runWithPortalDatabaseSession
-- (app/db/requestSession.ts) after resolveSession validates the session
-- hash. Projects/customers/proposal selections/closeout already carry
-- restrictive own-customer SELECT policies; proposals/contracts/invoices
-- inherit own-customer scope because their permissive SELECT policies
-- EXISTS-join projects, which the restrictive projects policy filters.
-- The tables below had only org-scoped permissive SELECT policies, so a
-- portal session could select every row in the org at the DB layer:
--   GAP-PORTAL-ESTIMATES       estimates, estimate_line_items
--   GAP-PORTAL-PAYMENTS        payments
--   GAP-PORTAL-BILLING         organization_billing
--   GAP-PORTAL-EMAIL-JOURNAL   email_delivery_messages/events
--   GAP-PORTAL-ATHENA-MEMORY   athena_memories (organization scope)
--   GAP-PORTAL-SETTINGS        organization_settings,
--                              settings_asset_uploads
-- App-path reachability (traced Dec 19, 2026): no portal route returns
-- other-customer estimates/payments, billing, journal, or memories --
-- portal handlers assert own-customer project/proposal/invoice/contract
-- first and invoice DTOs nest only that invoice's payments -- so those
-- gaps are DB defense-in-depth. Settings is the exception: portal
-- proposal/invoice/contract PDFs and the closeout document call
-- getDocumentBrand (reads organization_settings.settings_json, extracts
-- only legacy companyName/logoUrl/website/phone/address server-side)
-- and loadOrganizationPdfLogo (reads the settings_asset_uploads
-- 'logoUrl' row, embeds bytes, never returns the storage path).
--
-- Settings decision (Forge recommendation, recorded Dec 19, 2026):
-- deny the raw organization_settings row to portal sessions.
-- settings_json also carries taxId, insuranceProvider/Policy,
-- laborRate, and markupPercent (app/modules/settings/types.ts), and RLS
-- cannot redact individual JSON keys, so the row must not be
-- portal-readable. Brand rendering is preserved through the
-- customer-facing-by-design brand_profiles / brand_assets /
-- brand_document_settings tables (org-scoped SELECT, unchanged) plus
-- the logoUrl asset row below; the legacy settings_json fallback simply
-- stops contributing inside portal sessions (findUnique returns null,
-- branding falls back to BrandProfile / organization record, no error),
-- and lazy BrandProfile adoption on staff settings reads already
-- migrates those legacy fields. Staff PDF rendering is unaffected.
-- For settings_asset_uploads, preserve exactly the one row the portal
-- PDF logo loader legitimately needs (asset_key='logoUrl') and deny
-- the remaining brand-asset metadata (darkLogoUrl/iconUrl/watermarkUrl)
-- to portal sessions.
--
-- Every policy uses IS DISTINCT FROM 'portal_customer' rather than the
-- <> form of the earlier restrictive policies: planes that set no
-- app.role at all (the Resend webhook store sets only
-- app.resend_webhook; current_app_role() is then NULL) must pass the
-- restrictive check untouched, and NULL <> 'portal_customer' is NULL,
-- which would deny them. Staff, background (admin membership session),
-- login-lookup, and webhook planes are therefore unchanged; only
-- portal_customer sessions gain the extra predicate. SELECT only:
-- portal writes were already denied by the can_write/can_administer
-- write policies and stay denied.

-- Estimates: own-customer scope via the estimate's project, mirroring
-- proposals/contracts. The portal proposal PDF generator reads the
-- asserted own proposal's estimate (and lines) server-side; that read
-- stays visible, other customers' estimates do not.
CREATE POLICY estimates_customer_portal_scope_policy ON public.estimates
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  OR EXISTS (
    SELECT 1 FROM public.projects
    WHERE projects.id = estimates.project_id
      AND projects.org_id = (SELECT public.current_app_org_id())
      AND projects.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

CREATE POLICY estimate_line_items_customer_portal_scope_policy ON public.estimate_line_items
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  OR EXISTS (
    SELECT 1
    FROM public.estimates
    JOIN public.projects ON projects.id = estimates.project_id
    WHERE estimates.id = estimate_line_items.estimate_id
      AND projects.org_id = (SELECT public.current_app_org_id())
      AND projects.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

-- Payments: own-customer scope via the payment's invoice project.
-- Portal invoice list/detail/PDF nest recorded payments of the asserted
-- own invoice; those stay visible, other customers' payments do not.
CREATE POLICY payments_customer_portal_scope_policy ON public.payments
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  OR EXISTS (
    SELECT 1
    FROM public.invoices
    JOIN public.projects ON projects.id = invoices.project_id
    WHERE invoices.id = payments.invoice_id
      AND projects.org_id = (SELECT public.current_app_org_id())
      AND projects.customer_id = (SELECT public.current_app_portal_customer_id())::uuid
  )
);

-- Org billing (Stripe ids/plan/status): staff-only. No portal path
-- queries it; billing service/webhook planes are not portal_customer.
CREATE POLICY organization_billing_customer_portal_scope_policy ON public.organization_billing
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
);

-- Email delivery journal: staff/webhook only. The webhook store sets
-- app.resend_webhook with no app.role, so IS DISTINCT FROM keeps its
-- permissive webhook SELECT policies fully effective.
CREATE POLICY email_delivery_messages_customer_portal_scope_policy ON public.email_delivery_messages
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
);

CREATE POLICY email_delivery_events_customer_portal_scope_policy ON public.email_delivery_events
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
);

-- Athena memories: staff-only. A portal session's app.user_id is the
-- customer id and organization-scope memories matched on org id; no
-- portal path queries Athena memory.
CREATE POLICY athena_memories_customer_portal_scope_policy ON public.athena_memories
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
);

-- Raw organization settings: staff-only (see settings decision above).
CREATE POLICY organization_settings_customer_portal_scope_policy ON public.organization_settings
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
);

-- Brand-asset upload metadata: portal sessions keep only the logoUrl
-- row the PDF logo loader reads; all other asset keys are staff-only.
CREATE POLICY settings_asset_uploads_customer_portal_scope_policy ON public.settings_asset_uploads
AS RESTRICTIVE FOR SELECT USING (
  (SELECT public.current_app_role()) IS DISTINCT FROM 'portal_customer'
  OR asset_key = 'logoUrl'
);
