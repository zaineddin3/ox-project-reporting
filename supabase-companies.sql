-- Oxford Project Reporting: companies and Admin (run once, after supabase-package-teams.sql)
-- The app's creator (owner) makes companies in Admin. Each company has its own admins, people, projects, branding and settings, and
-- never sees another company. A company admin adds their people and picks which of the company's projects each one can open: all of
-- them (scope 'all') or only the ones ticked (scope 'packages' + project_access). The creator sees everything.
-- Oxford becomes the first company (the "home" company): every current person and project moves in with the same access as today.
-- is_admin() now means the app's creator; company admins have their own rules below. People outside Oxford count as "packages"
-- for my_scope(), so Dashpivot and Aconex syncing and settings stay with the Oxford team, as before.

-- 1. Tables
create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  created_by text default lower(auth.jwt()->>'email'),
  brand jsonb not null default '{}'::jsonb check (pg_column_size(brand) < 1000000),
  settings jsonb not null default '{}'::jsonb
);
alter table public.team add column if not exists company_id uuid references public.companies(id) on delete restrict;
alter table public.team add column if not exists owner boolean not null default false;
create table if not exists public.company_projects (
  project_id text primary key,
  company_id uuid not null references public.companies(id) on delete cascade
);
create index if not exists company_projects_company on public.company_projects (company_id);
create table if not exists public.project_access (
  project_id text not null,
  email text not null references public.team(email) on delete cascade on update cascade,
  primary key (project_id, email)
);
create table if not exists public.owner_secrets (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2. Oxford, with everyone and everything in it
insert into public.companies (name, brand, settings)
select 'Oxford Electrical Group',
       coalesce((select value from public.app_settings where key = 'brand'), '{}'::jsonb),
       jsonb_build_object('home', true, 'ia', true,
         'defect_approvers', coalesce((select value from public.app_settings where key = 'defect_approvers'), '{"emails":[],"names":{}}'::jsonb))
where not exists (select 1 from public.companies where coalesce((settings->>'home')::boolean, false));
update public.team set company_id = (select id from public.companies where coalesce((settings->>'home')::boolean, false) order by created_at limit 1)
 where company_id is null;
update public.team set owner = true where email in ('ahmed@oxfordgroup.com.au', 'ahmedzaineddine1991@gmail.com');
insert into public.company_projects (project_id, company_id)
select distinct public.path_project(d.path), (select id from public.companies where coalesce((settings->>'home')::boolean, false) order by created_at limit 1)
  from public.docs d
on conflict (project_id) do nothing;
insert into public.company_projects (project_id, company_id)
select 'main', (select id from public.companies where coalesce((settings->>'home')::boolean, false) order by created_at limit 1)
on conflict (project_id) do nothing;
-- people who only see their packages keep exactly those projects
insert into public.project_access (project_id, email)
select distinct pp.project_id, m.email
  from public.package_members m
  join public.package_projects pp on pp.package_id = m.package_id
  join public.team t on t.email = m.email
 where t.role = 'member' and t.scope = 'packages'
on conflict do nothing;

-- 3. Who's who
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team where email = public.my_email() and owner);
$$;
create or replace function public.my_company() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from public.team where email = public.my_email();
$$;
create or replace function public.home_company() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.companies where coalesce((settings->>'home')::boolean, false) order by created_at limit 1;
$$;
create or replace function public.is_co_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team where email = public.my_email() and role = 'admin' and company_id is not null);
$$;
create or replace function public.email_company(target text) returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from public.team where email = lower(target);
$$;
create or replace function public.project_company(pid text) returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from public.company_projects where project_id = pid;
$$;
-- the app's creator: everything everywhere (every older rule that says "admin" now means this)
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner();
$$;
-- people outside Oxford count as "packages" for older checks (Dashpivot and Aconex syncing and settings stay with Oxford)
create or replace function public.my_scope() returns text
language sql stable security definer set search_path = public as $$
  select case when t.owner or t.company_id is not distinct from public.home_company() then t.scope else 'packages' end
    from public.team t where t.email = public.my_email();
$$;
-- a project: the creator, or someone in the project's company who is its admin, sees all of its projects, or had it ticked
create or replace function public.can_see_project(pid text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner() or exists (
    select 1 from public.company_projects cp join public.team t on t.email = public.my_email()
     where cp.project_id = pid and cp.company_id = t.company_id
       and (t.role = 'admin' or t.scope <> 'packages'
            or exists (select 1 from public.project_access pa where pa.project_id = pid and pa.email = t.email)));
$$;
-- files not tied to a project: the creator, and Oxford's admins and all-projects people (as before)
create or replace function public.can_see_file(fid text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.file_projects f where f.id = fid)
    then exists (select 1 from public.file_projects f where f.id = fid and public.can_see_project(f.project_id))
    else public.is_owner() or exists (select 1 from public.team t where t.email = public.my_email() and t.company_id = public.home_company() and (t.role = 'admin' or t.scope <> 'packages'))
  end;
$$;
-- the sign-in tablet's records: Oxford's staff, as before
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner() or exists (select 1 from public.team t where t.email = public.my_email() and t.company_id = public.home_company() and (t.role = 'admin' or t.scope <> 'packages'));
$$;
-- I'm a company admin or see all of my company's projects (used by the rules on people, so they don't read the people table themselves)
create or replace function public.my_wide() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team t where t.email = public.my_email() and (t.role = 'admin' or t.scope <> 'packages'));
$$;
-- someone with only ticked projects sees others with ticked projects on the same projects (never admins or all-projects people)
create or replace function public.co_peer(target text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team t where t.email = lower(target) and t.company_id = public.my_company() and t.role = 'member' and t.scope = 'packages'
                   and exists (select 1 from public.project_access a join public.project_access b on b.project_id = a.project_id
                                where a.email = t.email and b.email = public.my_email()));
$$;

-- 4. People
drop policy if exists "team members see the team" on public.team;
drop policy if exists "admins add users" on public.team;
drop policy if exists "admins change users" on public.team;
drop policy if exists "admins remove users" on public.team;
drop policy if exists "package admins add users" on public.team;
drop policy if exists "package admins change users" on public.team;
drop policy if exists "package admins remove users" on public.team;
create policy "see people" on public.team for select to authenticated
  using (email = public.my_email() or public.is_owner()
     or (company_id = public.my_company() and public.my_wide())
     or public.co_peer(email));
create policy "creator adds people" on public.team for insert to authenticated with check (public.is_owner());
create policy "company admins add people" on public.team for insert to authenticated
  with check (public.is_co_admin() and company_id = public.my_company() and not owner);
create policy "creator changes people" on public.team for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "company admins change people" on public.team for update to authenticated
  using (public.is_co_admin() and company_id = public.my_company() and not owner)
  with check (company_id = public.my_company() and not owner);
create policy "creator removes people" on public.team for delete to authenticated using (public.is_owner() and email <> public.my_email());
create policy "company admins remove people" on public.team for delete to authenticated
  using (public.is_co_admin() and company_id = public.my_company() and not owner and email <> public.my_email());
-- controllers: the creator, or an admin of that person's company
create or replace function public.guard_controller() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.controller is distinct from (case when tg_op = 'UPDATE' then old.controller else false end)
     and auth.jwt()->>'email' is not null
     and not (public.is_owner() or (public.is_co_admin() and new.company_id = public.my_company())) then
    raise exception 'Only admins can change who is a controller';
  end if;
  return new;
end $$;

-- 5. Companies
alter table public.companies enable row level security;
drop policy if exists "see companies" on public.companies;
create policy "see companies" on public.companies for select to authenticated using (public.is_owner() or id = public.my_company());
drop policy if exists "creator manages companies" on public.companies;
create policy "creator manages companies" on public.companies for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists "company admins change their company" on public.companies;
create policy "company admins change their company" on public.companies for update to authenticated
  using (public.is_co_admin() and id = public.my_company()) with check (id = public.my_company());
-- only the creator decides which company is Oxford and who has Invoice approvals
create or replace function public.guard_company() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() and auth.jwt()->>'email' is not null
     and ((new.settings->'home') is distinct from (old.settings->'home') or (new.settings->'ia') is distinct from (old.settings->'ia')) then
    raise exception 'Only the app''s creator can change that';
  end if;
  return new;
end $$;
drop trigger if exists guard_company on public.companies;
create trigger guard_company before update on public.companies for each row execute function public.guard_company();
grant select, insert, update, delete on public.companies to authenticated;
revoke all on public.companies from anon;

-- 6. Which company owns each project
alter table public.company_projects enable row level security;
drop policy if exists "see company projects" on public.company_projects;
create policy "see company projects" on public.company_projects for select to authenticated using (public.is_owner() or company_id = public.my_company());
drop policy if exists "creator manages company projects" on public.company_projects;
create policy "creator manages company projects" on public.company_projects for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists "add new projects to my company" on public.company_projects;
create policy "add new projects to my company" on public.company_projects for insert to authenticated
  with check (company_id = public.my_company() and project_id <> 'main' and not public.project_has_docs(project_id)
    and public.my_wide());
grant select, insert, update, delete on public.company_projects to authenticated;
revoke all on public.company_projects from anon;

-- 7. The projects ticked for each person
alter table public.project_access enable row level security;
drop policy if exists "see project access" on public.project_access;
create policy "see project access" on public.project_access for select to authenticated
  using (public.is_owner() or email = public.my_email() or (public.is_co_admin() and public.email_company(email) = public.my_company()));
drop policy if exists "creator manages project access" on public.project_access;
create policy "creator manages project access" on public.project_access for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists "company admins tick projects" on public.project_access;
create policy "company admins tick projects" on public.project_access for insert to authenticated
  with check (public.is_co_admin() and public.email_company(email) = public.my_company() and public.project_company(project_id) = public.my_company());
drop policy if exists "company admins untick projects" on public.project_access;
create policy "company admins untick projects" on public.project_access for delete to authenticated
  using (public.is_co_admin() and public.email_company(email) = public.my_company());
grant select, insert, update, delete on public.project_access to authenticated;
revoke all on public.project_access from anon;

-- 8. The Admin password (a salted hash): only the creator
alter table public.owner_secrets enable row level security;
drop policy if exists "creator only" on public.owner_secrets;
create policy "creator only" on public.owner_secrets for all to authenticated using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.owner_secrets to authenticated;
revoke all on public.owner_secrets from anon;

-- 9. Temporary passwords: the creator, or an admin of that person's company (never the creator's own account)
create or replace function public.admin_set_password(target_email text, new_password text)
 returns text language plpgsql security definer set search_path to 'public', 'auth', 'extensions'
as $function$
declare uid uuid; em text := lower(trim(target_email));
begin
  if not (public.is_owner() or (public.is_co_admin() and public.email_company(em) = public.my_company()
          and not exists (select 1 from public.team where email = em and owner))) then raise exception 'Only admins can set passwords'; end if;
  if new_password is null or length(new_password) < 8 then raise exception 'Use at least 8 characters'; end if;
  if em = public.my_email() then raise exception 'Use Change password for your own account'; end if;
  if not exists (select 1 from public.team where email = em) then raise exception 'That email is not on the team'; end if;
  select id into uid from auth.users where lower(email) = em;
  if uid is null then
    uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
      values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', em, extensions.crypt(new_password, extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
    insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), uid::text, uid, jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true), 'email', now(), now(), now());
    return 'ok';
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')),
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'pw_set',
         updated_at = now()
   where id = uid;
  return 'ok';
end $function$;
revoke all on function public.admin_set_password(text,text) from public, anon;
grant execute on function public.admin_set_password(text,text) to authenticated;
