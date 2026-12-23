-- Sign In and Out (the face sign-in tablet): who can read and change its data.
-- Before this, anyone on the team could read and change every record, including people in a package (builders' staff): the
-- registered people's face measurements, the tablet's admin users and every site's sign-ins.
-- After this:
--   * Oxford staff (admins, and team members who see all projects) read and change everything, as the tablets need.
--   * People in a package read only the sign-ins, and the site, of a tablet site linked to one of their jobs
--     (Project Reporting → Site diary & hours → Sign-in). They can't see anyone's face measurements and can't change anything.
-- Nothing is deleted or changed in the data. Safe to run more than once.

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.is_team() and coalesce(public.my_scope(), 'all') <> 'packages');
$$;

-- the job a tablet site is linked to ('' or null when it isn't linked)
create or replace function public.sio_site_project(site text) returns text
language sql stable security definer set search_path = public as $$
  select data->>'project' from public.sio_records where kind = 'site' and id = site and not deleted;
$$;

drop policy if exists "team reads sign-in data"   on public.sio_records;
drop policy if exists "team adds sign-in data"    on public.sio_records;
drop policy if exists "team updates sign-in data" on public.sio_records;
drop policy if exists "staff read sign-in data"   on public.sio_records;
drop policy if exists "job people read its tablet sign-ins" on public.sio_records;
drop policy if exists "staff add sign-in data"    on public.sio_records;
drop policy if exists "staff update sign-in data" on public.sio_records;

create policy "staff read sign-in data" on public.sio_records for select to authenticated
  using (public.is_staff());
create policy "job people read its tablet sign-ins" on public.sio_records for select to authenticated
  using (kind in ('site', 'log')
         and nullif(case when kind = 'site' then data->>'project' else public.sio_site_project(data->>'siteId') end, '') is not null
         and public.can_see_project(case when kind = 'site' then data->>'project' else public.sio_site_project(data->>'siteId') end));
create policy "staff add sign-in data" on public.sio_records for insert to authenticated
  with check (public.is_staff());
create policy "staff update sign-in data" on public.sio_records for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
-- still no delete policy: nothing is ever hard-deleted from the tablet
