-- Change history: who changed what, and when, on the progress claim, variations, orders and contract value.
-- The database records it, so it covers the website, the desktop app and phones, and nobody can edit or delete it from the app.
-- Only people ticked as a controller (Team & users) can read it, and only for projects they can see.
-- Safe to run more than once. Undo: drop trigger docs_history on public.docs;

-- 1. Controllers
alter table public.team add column if not exists controller boolean not null default false;
create or replace function public.is_controller() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team where email = lower(auth.jwt()->>'email') and controller);
$$;
-- only an admin can make someone a controller (package admins can change their own people, but not this)
create or replace function public.guard_controller() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.controller is distinct from (case when tg_op = 'UPDATE' then old.controller else false end)
     and auth.jwt()->>'email' is not null and not public.is_admin() then
    raise exception 'Only admins can change who is a controller';
  end if;
  return new;
end $$;
drop trigger if exists team_controller_guard on public.team;
create trigger team_controller_guard before insert or update on public.team for each row execute function public.guard_controller();

-- 2. The history
create table if not exists public.doc_history (
  id bigint generated always as identity primary key,
  project text not null,
  path text not null,
  at timestamptz not null default now(),
  who text not null,
  act text not null,
  label text not null default '',
  items jsonb not null default '[]'::jsonb
);
create index if not exists doc_history_project_idx on public.doc_history (project, at desc);
create index if not exists doc_history_path_idx on public.doc_history (path, id desc);
alter table public.doc_history enable row level security;
drop policy if exists "controllers read history" on public.doc_history;
create policy "controllers read history" on public.doc_history for select to authenticated
  using (public.is_controller() and public.can_see_project(project));
revoke all on public.doc_history from anon, authenticated;
grant select on public.doc_history to authenticated;

-- 3. What changed between two versions of a record (the same rules as hstDiff in the app)
create or replace function public.hist_first(x jsonb, ks text[]) returns text language plpgsql immutable as $$
declare k text; v text;
begin
  foreach k in array ks loop v := btrim(coalesce(x->>k, '')); if v <> '' then return left(v, 200); end if; end loop;
  return '';
end $$;
create or replace function public.hist_diff(a jsonb, b jsonb, p text default '', n jsonb default '[]') returns jsonb language plpgsql immutable as $$
declare
  skip constant text[] := array['id','snap','vers','created','updated','vsubs','bid','wf','fix','hrsPick','hrsParts','hrsSrc','ovKpi'];
  nm constant text[] := array['desc','name','item','ref','poNo','no','rev'];
  am constant text[] := array['sum','submitted','po','amount','qty'];
  num constant text := '^-?\d+(\.\d+)?$';
  o jsonb := '[]'; aa jsonb; bb jsonb; r record; f text; t text;
begin
  if a is not distinct from b then return o; end if;
  if jsonb_typeof(a) = 'array' or jsonb_typeof(b) = 'array' then
    aa := case when jsonb_typeof(a) = 'array' then a else '[]' end; bb := case when jsonb_typeof(b) = 'array' then b else '[]' end;
    if exists (select 1 from jsonb_array_elements(aa || bb) e where jsonb_typeof(e) <> 'object') then
      if aa <> bb then o := o || jsonb_build_array(jsonb_build_object('p',p,'n',n,'f',left(aa::text,200),'t',left(bb::text,200))); end if;
      return o;
    end if;
    for r in
      with x as (select distinct on (k) k, e, i from (select coalesce(nullif(public.hist_first(e,array['id','rev','no']),''),'#'||i) k, e, i from jsonb_array_elements(aa) with ordinality q(e,i)) z order by k, i desc),
           y as (select distinct on (k) k, e, i from (select coalesce(nullif(public.hist_first(e,array['id','rev','no']),''),'#'||i) k, e, i from jsonb_array_elements(bb) with ordinality q(e,i)) z order by k, i desc)
      select x.e as xe, y.e as ye from x full join y on x.k = y.k order by (y.e is not null), coalesce(y.i, x.i)
    loop
      if r.ye is null then o := o || jsonb_build_array(jsonb_build_object('p',p,'n',n||to_jsonb(public.hist_first(r.xe,nm)),'x','del','f',public.hist_first(r.xe,am),'t',''));
      elsif r.xe is null then o := o || jsonb_build_array(jsonb_build_object('p',p,'n',n||to_jsonb(public.hist_first(r.ye,nm)),'x','add','f','','t',public.hist_first(r.ye,am)));
      elsif p <> 'revs' then o := o || public.hist_diff(r.xe, r.ye, p, n||to_jsonb(public.hist_first(r.ye,nm))); end if;
      exit when jsonb_array_length(o) >= 200;
    end loop;
    return o;
  end if;
  if jsonb_typeof(a) = 'object' or jsonb_typeof(b) = 'object' then
    aa := case when jsonb_typeof(a) = 'object' then a else '{}' end; bb := case when jsonb_typeof(b) = 'object' then b else '{}' end;
    for r in select k from (select jsonb_object_keys(aa) k union select jsonb_object_keys(bb)) q where not (k = any(skip)) and left(k,1) <> '_' order by k collate "C" loop
      o := o || public.hist_diff(aa->r.k, bb->r.k, case when p = '' then r.k else p||'.'||r.k end, n);
      exit when jsonb_array_length(o) >= 200;
    end loop;
    return o;
  end if;
  f := coalesce(a #>> '{}', ''); t := coalesce(b #>> '{}', '');
  if f <> t and not (f ~ num and t ~ num and (case when f ~ num and t ~ num then f::numeric = t::numeric else false end)) then
    o := jsonb_build_array(jsonb_build_object('p',p,'n',n,'f',left(f,200),'t',left(t,200)));
  end if;
  return o;
end $$;
-- later changes to the same thing within a few minutes join up: 60 -> 7 -> 75 reads as 60 -> 75
create or replace function public.hist_merge(a jsonb, b jsonb) returns jsonb language plpgsql immutable as $$
declare o jsonb := a; y jsonb; hit int;
begin
  for y in select z.e from jsonb_array_elements(b) z(e) loop
    hit := null;
    if not y ? 'x' then
      select q.pos::int - 1 into hit from jsonb_array_elements(o) with ordinality q(e,pos) where q.e->>'p' = y->>'p' and q.e->'n' = y->'n' and q.e->>'t' = y->>'f' and not q.e ? 'x' order by q.pos limit 1;
    end if;
    if hit is null then o := o || jsonb_build_array(y); else o := jsonb_set(o, array[hit::text,'t'], y->'t'); end if;
  end loop;
  return coalesce((select jsonb_agg(q.e order by q.pos) from jsonb_array_elements(o) with ordinality q(e,pos) where q.e ? 'x' or q.e->>'f' <> q.e->>'t'), '[]');
end $$;

-- 4. Record each save. A problem here never stops the save itself.
create or replace function public.record_history() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  pth text; rel text; proj text; a jsonb; b jsonb; act text; who text; lbl text; its jsonb := '[]'; prev record; d jsonb;
  info constant text[] := array['name','contract','otherCost','cash'];
begin
  if tg_op = 'DELETE' then pth := old.path; else pth := new.path; end if;
  rel := regexp_replace(pth, '^p/[^/]+/', '');
  if not (rel in ('project/claim','project/info') or rel like 'variations/%' or rel like 'orders/%') then return null; end if;
  if tg_op <> 'INSERT' then a := old.data; end if;
  if tg_op <> 'DELETE' then b := new.data; end if;
  if rel = 'project/info' then
    a := (select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(coalesce(a,'{}')) where key = any(info));
    b := (select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(coalesce(b,'{}')) where key = any(info));
  end if;
  act := case tg_op when 'INSERT' then 'add' when 'DELETE' then 'del' else 'edit' end;
  if act = 'edit' then its := public.hist_diff(a, b); if its = '[]' then return null; end if; end if;
  proj := public.path_project(pth);
  who := coalesce((select coalesce(nullif(btrim(t.name),''), t.email) from public.team t where t.email = lower(auth.jwt()->>'email')), lower(auth.jwt()->>'email'), 'Claude page');
  d := coalesce(b, a);
  lbl := case when rel = 'project/claim' then 'Progress claim' when rel = 'project/info' then 'Project details'
    else coalesce(nullif(left(concat_ws(' · ', nullif(coalesce(nullif(d->>'ref',''), d->>'poNo'),''), nullif(coalesce(nullif(d->>'desc',''), d->>'supplier'),'')),200),''), case when rel like 'orders/%' then 'Order' else 'Variation' end) end;
  if act = 'edit' then
    select h.id, h.items, h.act, h.who, h.at into prev from public.doc_history h where h.path = pth order by h.id desc limit 1;
    if found and prev.act = 'edit' and prev.who = who and prev.at > now() - interval '5 minutes' then
      its := public.hist_merge(prev.items, its);
      if its = '[]' then delete from public.doc_history where id = prev.id;
      else update public.doc_history set items = its, at = now(), label = lbl where id = prev.id; end if;
      return null;
    end if;
  end if;
  insert into public.doc_history (project, path, who, act, label, items) values (proj, pth, who, act, lbl, its);
  return null;
exception when others then
  raise warning 'change history: %', sqlerrm;
  return null;
end $$;
drop trigger if exists docs_history on public.docs;
create trigger docs_history after insert or update or delete on public.docs for each row execute function public.record_history();
revoke execute on function public.record_history() from public, anon, authenticated;
