-- Site sign-in by QR code (Oxford Project Reporting → Site sign-in).
-- Each job has its own QR code (a random key kept in the job's Project details). Workers scan it with their phone, which opens
-- signin/ on the website; that page sends the sign in or out to the "signin" Edge Function, which checks the job's key and adds
-- a row here. Nobody can add, change or delete rows directly: only the function (server side) adds them, and they're never changed.
-- People who can see the job in the app can read its sign-ins.

create table if not exists public.site_signins (
  id bigint generated always as identity primary key,
  project text not null,                 -- the job (project id, as in docs paths; 'main' for the first job)
  name text not null,                    -- as typed by the worker
  company text,                          -- their company, if they typed one
  kind text not null check (kind in ('in','out')),
  at timestamptz not null default now(), -- server time, not the phone's
  device text,                           -- a random id kept on the phone, to tell people's phones apart
  lat double precision,                  -- where they were, if they allowed their location
  lng double precision,
  acc double precision,                  -- how accurate that was (metres)
  ua text                                -- the phone's browser, for checking odd entries
);
comment on table public.site_signins is 'Site sign in / out by QR code: one row each time someone signs in or out of a job. Added only by the signin Edge Function.';
create index if not exists site_signins_project_at on public.site_signins (project, at desc);
create index if not exists site_signins_device on public.site_signins (device, at desc);

alter table public.site_signins enable row level security;
drop policy if exists "project members read sign-ins" on public.site_signins;
create policy "project members read sign-ins" on public.site_signins for select to authenticated using (public.can_see_project(project));
-- no insert, update or delete policies: rows are added by the signin function only, and never changed
