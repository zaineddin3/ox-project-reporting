-- Oxford Project Reporting: package teams and company branding (run once, after supabase-package-admins.sql)
-- 1. Each package has its own team. People in a package see only the package's own people, never the main users
--    (admins and "All projects" users), even when a main user is also in the package. Package admins can no longer
--    change or remove main users from their package. Admins still see everyone.
-- 2. Company branding (company name, logo, colours) that admins set in Team & users; everyone, in every package, sees it.

-- 1. Package teams
create or replace function public.my_pkgs() returns setof uuid
language sql stable security definer set search_path = public as $$
  select package_id from public.package_members where email = public.my_email();
$$;
-- package-only people (not admins, not "All projects") who share one of my packages
create or replace function public.pkg_peer(target text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_pkg_only_user(target)
     and exists (select 1 from public.package_members m where m.email = lower(target) and m.package_id in (select public.my_pkgs()));
$$;
-- main users: people who see all projects (they keep seeing the whole team, as before)
create or replace function public.is_main_user() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_team() and coalesce(public.my_scope(), 'all') = 'all';
$$;

drop policy if exists "team members see the team" on public.team;
create policy "team members see the team" on public.team for select to authenticated
  using (email = public.my_email() or public.is_admin() or public.is_main_user() or public.pkg_peer(email));

drop policy if exists "see package members" on public.package_members;
create policy "see package members" on public.package_members for select to authenticated
  using (public.is_admin() or email = public.my_email()
    or (public.is_main_user() and package_id in (select public.my_admin_pkgs()))
    or (package_id in (select public.my_pkgs()) and public.is_pkg_only_user(email)));
drop policy if exists "package admins change members" on public.package_members;
create policy "package admins change members" on public.package_members for update to authenticated
  using (package_id in (select public.my_admin_pkgs()) and email <> public.my_email() and public.is_pkg_only_user(email))
  with check (package_id in (select public.my_admin_pkgs()) and email <> public.my_email() and public.is_pkg_only_user(email));
drop policy if exists "package admins remove members" on public.package_members;
create policy "package admins remove members" on public.package_members for delete to authenticated
  using (package_id in (select public.my_admin_pkgs()) and email <> public.my_email() and public.is_pkg_only_user(email));

-- 2. Company branding: one row, key 'brand' = {name, logo (a small picture), accent, rail}
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb check (pg_column_size(value) < 1000000),
  updated_at timestamptz not null default now(),
  updated_by text default lower(auth.jwt()->>'email')
);
alter table public.app_settings enable row level security;
drop policy if exists "the team reads settings" on public.app_settings;
create policy "the team reads settings" on public.app_settings for select to authenticated using (public.is_team());
drop policy if exists "admins change settings" on public.app_settings;
create policy "admins change settings" on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.app_settings from anon;
grant select, insert, update, delete on public.app_settings to authenticated;
