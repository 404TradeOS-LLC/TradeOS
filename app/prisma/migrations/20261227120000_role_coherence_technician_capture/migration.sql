-- Role coherence (audit findings 7/8/19, Dec 27, 2026). Policy-only: no
-- table, column or row is created, altered or deleted.
--
-- Technician assigned-job capture: the app layer now lets a technician
-- upload photos and capture/complete site visits on jobs they are actively
-- assigned to, but KNOWN-GAP Lane 3 moved site_visits/project_files writes
-- to current_app_can_write_operations() (owner/admin/dispatcher/estimator),
-- so those writes would fail at the DB layer. Add narrow permissive
-- policies: technician role only, active assignment (not removed/declined)
-- to a non-archived job on the same project (the visit's job when set).
-- No technician DELETE policy: capture is create/complete, never removal.
-- Legacy viewer gets nothing here (raw role check, no normalization).
--
-- Expenses need no policy change: viewer already denies at RLS, estimator
-- expense writes fail closed on jobs-visibility, and voiding is narrowed
-- to owner/admin at the app layer.

create policy site_visits_technician_capture_insert_policy on public.site_visits
for insert with check (
  (select public.current_app_role()) = 'technician'
  and exists (
    select 1
    from public.jobs j
    join public.job_assignments a on a.job_id = j.id
    where j.project_id = site_visits.project_id
      and j.org_id = (select public.current_app_org_id())
      and j.archived_at is null
      and (site_visits.job_id is null or site_visits.job_id = j.id)
      and a.org_id = (select public.current_app_org_id())
      and a.user_id = (select public.current_app_user_id())
      and a.removed_at is null
      and a.declined_at is null
  )
);

create policy site_visits_technician_capture_update_policy on public.site_visits
for update using (
  (select public.current_app_role()) = 'technician'
  and exists (
    select 1
    from public.jobs j
    join public.job_assignments a on a.job_id = j.id
    where j.project_id = site_visits.project_id
      and j.org_id = (select public.current_app_org_id())
      and j.archived_at is null
      and (site_visits.job_id is null or site_visits.job_id = j.id)
      and a.org_id = (select public.current_app_org_id())
      and a.user_id = (select public.current_app_user_id())
      and a.removed_at is null
      and a.declined_at is null
  )
) with check (
  (select public.current_app_role()) = 'technician'
  and exists (
    select 1
    from public.jobs j
    join public.job_assignments a on a.job_id = j.id
    where j.project_id = site_visits.project_id
      and j.org_id = (select public.current_app_org_id())
      and j.archived_at is null
      and (site_visits.job_id is null or site_visits.job_id = j.id)
      and a.org_id = (select public.current_app_org_id())
      and a.user_id = (select public.current_app_user_id())
      and a.removed_at is null
      and a.declined_at is null
  )
);

create policy project_files_technician_photo_insert_policy on public.project_files
for insert with check (
  (select public.current_app_role()) = 'technician'
  and (project_files.file_type = 'photo' or project_files.file_type like 'image/%')
  and exists (
    select 1
    from public.jobs j
    join public.job_assignments a on a.job_id = j.id
    where j.project_id = project_files.project_id
      and j.org_id = (select public.current_app_org_id())
      and j.archived_at is null
      and a.org_id = (select public.current_app_org_id())
      and a.user_id = (select public.current_app_user_id())
      and a.removed_at is null
      and a.declined_at is null
  )
);
