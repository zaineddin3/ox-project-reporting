-- Oxford Invoice Approvals: run this once in Supabase -> SQL Editor -> New query -> Run.
-- Only signed-in accounts ending in @oxfordgroup.com.au can read or change anything.

create table if not exists public.docs (
  path       text primary key,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create or replace function public.oxf_is_staff() returns boolean
language sql stable as $$
  select coalesce(lower(auth.jwt() ->> 'email') like '%@oxfordgroup.com.au', false)
$$;

create or replace function public.oxf_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before insert or update on public.docs for each row execute function public.oxf_touch();

alter table public.docs enable row level security;
drop policy if exists "staff read"   on public.docs;
drop policy if exists "staff insert" on public.docs;
drop policy if exists "staff update" on public.docs;
drop policy if exists "staff delete" on public.docs;
create policy "staff read"   on public.docs for select to authenticated using (public.oxf_is_staff());
create policy "staff insert" on public.docs for insert to authenticated with check (public.oxf_is_staff());
create policy "staff update" on public.docs for update to authenticated using (public.oxf_is_staff()) with check (public.oxf_is_staff());
create policy "staff delete" on public.docs for delete to authenticated using (public.oxf_is_staff());

-- live updates between computers
alter table public.docs replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- private storage for invoice PDFs
insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false)
on conflict (id) do update set public = false;
drop policy if exists "staff read pdfs"   on storage.objects;
drop policy if exists "staff upload pdfs" on storage.objects;
create policy "staff read pdfs"   on storage.objects for select to authenticated using (bucket_id = 'invoices' and public.oxf_is_staff());
create policy "staff upload pdfs" on storage.objects for insert to authenticated with check (bucket_id = 'invoices' and public.oxf_is_staff());
drop policy if exists "staff delete pdfs" on storage.objects;
create policy "staff delete pdfs" on storage.objects for delete to authenticated using (bucket_id = 'invoices' and public.oxf_is_staff());
