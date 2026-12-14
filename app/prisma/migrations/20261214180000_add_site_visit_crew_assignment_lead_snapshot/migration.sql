-- Snapshot the site-visit crew lead at assignment time (review repair
-- on 20261214160000_add_site_visit_crew_assignments, same PR).
--
-- member_user_ids already snapshots who was sent, but isLead was
-- derived from the live CrewGroup.leadUserId: changing the group's
-- lead relabelled existing assignments, and removing the lead from
-- the group (which clears CrewGroup.leadUserId) stripped the lead
-- designation from assignments whose member snapshot still includes
-- that person. lead_user_id persists the lead alongside the member
-- snapshot; both assignment DTOs and assignedSiteVisits read it.
--
-- Plain nullable uuid with no foreign key, like the member_user_ids
-- elements: it is a snapshot, so deleting the user or editing the
-- group must not rewrite it (an ON DELETE SET NULL FK would strip
-- the lead exactly like the live derivation did). Display resolves
-- through org memberships; an unresolved id renders with null
-- name/role, same as snapshotted members. Null means the group had
-- no lead among its active members at assign time — the DTOs do not
-- fall back to the live group lead.
--
-- Additive only: one nullable column, no policy, index, or RLS
-- change (forced RLS and the manager write policies from
-- 20261214160000 are unchanged and cover the new column). Backfill
-- pre-existing rows from the group's current lead where that lead is
-- in the row's member snapshot — the best available approximation
-- for rows assigned before the snapshot existed; rows whose group
-- lead is null or outside the snapshot stay null.

ALTER TABLE public.site_visit_crew_assignments
  ADD COLUMN IF NOT EXISTS lead_user_id uuid;

UPDATE public.site_visit_crew_assignments AS assignment
SET lead_user_id = crew_group.lead_user_id
FROM public.crew_groups AS crew_group
WHERE crew_group.id = assignment.crew_group_id
  AND assignment.lead_user_id IS NULL
  AND crew_group.lead_user_id IS NOT NULL
  AND crew_group.lead_user_id = ANY (assignment.member_user_ids);
