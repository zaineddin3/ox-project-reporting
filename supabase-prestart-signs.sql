-- Prestart sign-ons (Site diary & hours → Prestart).
-- After signing in with the job's QR code, a worker reads the day's prestart on their phone and signs on: the "signin" server
-- function adds a row here with the server's time. Rows are never changed or deleted, and nobody can add them through the app's
-- own sign-in: only the server function (which checks the job's code) does.
-- People who can see the job in Project Reporting can read its sign-ons.
-- The face sign-in tablet keeps its prestart sign-ons with its other records (sio_records, kind 'presign'); package people can now
-- read those too, for tablet sites linked to their jobs, as they already can its sign-ins.
-- Safe to run more than once.

create table if not exists public.prestart_signs (
  id bigint generated always as identity primary key,
  project text not null,
  day date not null,
  name text not null,
  company text,
  sig text,
  device text,
  src text not null default 'qr',
  ua text,
  at timestamptz not null default now()
);
create index if not exists prestart_signs_project_day on public.prestart_signs (project, day);
alter table public.prestart_signs enable row level security;

drop policy if exists "job people read its prestart sign-ons" on public.prestart_signs;
create policy "job people read its prestart sign-ons" on public.prestart_signs for select to authenticated
  using (public.can_see_project(project));
-- no insert, update or delete policies: rows come only from the signin server function

drop policy if exists "job people read its tablet sign-ins" on public.sio_records;
create policy "job people read its tablet sign-ins" on public.sio_records for select to authenticated
  using (kind in ('site', 'log', 'presign')
         and nullif(case when kind = 'site' then data->>'project' else public.sio_site_project(data->>'siteId') end, '') is not null
         and public.can_see_project(case when kind = 'site' then data->>'project' else public.sio_site_project(data->>'siteId') end));
