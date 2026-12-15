-- Oxford Invoice Approvals: activity log. Run once in Supabase -> SQL Editor -> New query -> Run.
-- The database itself records who did what and when, so the log is complete whichever computer or app made the change.
-- Nobody can edit or delete log entries from the app.

create table if not exists public.activity_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  who        text,
  action     text not null,
  inv_id     text,
  supplier   text,
  invoice_no text,
  job        text,
  detail     text,
  rebuilt    boolean not null default false
);
create index if not exists activity_log_at on public.activity_log (at desc);
grant select, insert on public.activity_log to authenticated;
grant usage, select on sequence public.activity_log_id_seq to authenticated;

alter table public.activity_log enable row level security;
drop policy if exists "staff read log" on public.activity_log;
drop policy if exists "staff add log" on public.activity_log;
create policy "staff read log" on public.activity_log for select to authenticated using (public.oxf_is_staff());
-- the app may add its own entries (downloads, emails), always under the signed-in person's own email
create policy "staff add log" on public.activity_log for insert to authenticated
  with check (public.oxf_is_staff() and who = lower(auth.jwt() ->> 'email') and rebuilt = false);
-- no update or delete policies: entries cannot be changed or removed from the app

create or replace function public.oxf_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  em  text  := lower(coalesce(auth.jwt() ->> 'email', 'system'));
  p   text  := coalesce(new.path, old.path);
  id  text  := split_part(p, '/', 2);
  o   jsonb := coalesce(old.data, '{}'::jsonb);
  n   jsonb := coalesce(new.data, '{}'::jsonb);
  u   jsonb;
  oj  text; nj text;
  x   text;
begin
  if p like 'up/%' then
    select data ->> 'j' into oj from docs where path = 'inv/' || id;
    if oj is not null then n := n || jsonb_build_object('j', oj); o := o || jsonb_build_object('j', oj); end if;
    if tg_op = 'INSERT' then
      insert into activity_log (who, action, inv_id, supplier, invoice_no, job, detail)
      values (em, case when (n ->> 'cr')::boolean then 'Uploaded credit' else 'Uploaded invoice' end, id, n ->> 's', n ->> 'n', n ->> 'j',
              concat_ws(' · ', nullif(n ->> 'f', ''), case when n ? 'sub' then '$' || to_char((n ->> 'sub')::numeric, 'FM999,999,990.00') || ' ex GST' end));
    elsif tg_op = 'DELETE' then
      insert into activity_log (who, action, inv_id, supplier, invoice_no, job, detail)
      values (em, 'Deleted invoice', id, o ->> 's', o ->> 'n', o ->> 'j', nullif(o ->> 'f', ''));
    else
      if (o ->> 'n') is distinct from (n ->> 'n') or (o ->> 'sub') is distinct from (n ->> 'sub') or (o ->> 'd') is distinct from (n ->> 'd') then
        insert into activity_log (who, action, inv_id, supplier, invoice_no, job, detail)
        values (em, case when n ? 'manAmt' and (o -> 'manAmt') is distinct from (n -> 'manAmt') then 'Typed in invoice details' else 'Invoice read again' end,
                id, n ->> 's', n ->> 'n', n ->> 'j',
                concat_ws(' · ',
                  case when (o ->> 'n') is distinct from (n ->> 'n') then 'number ' || coalesce(o ->> 'n', '-') || ' → ' || coalesce(n ->> 'n', '-') end,
                  case when (o ->> 'sub') is distinct from (n ->> 'sub') then 'ex GST ' || coalesce(o ->> 'sub', '-') || ' → ' || coalesce(n ->> 'sub', '-') end,
                  case when (o ->> 'd') is distinct from (n ->> 'd') then 'date ' || coalesce(o ->> 'd', '-') || ' → ' || coalesce(n ->> 'd', '-') end));
      end if;
      if coalesce((o ->> 'cr')::boolean, false) <> coalesce((n ->> 'cr')::boolean, false) then
        insert into activity_log (who, action, inv_id, supplier, invoice_no, job)
        values (em, case when (n ->> 'cr')::boolean then 'Marked as credit' else 'Unmarked as credit' end, id, n ->> 's', n ->> 'n', n ->> 'j');
      end if;
    end if;

  elsif p like 'inv/%' then
    if tg_op = 'DELETE' then return null; end if;          -- removed along with the invoice, logged above
    select data into u from docs where path = 'up/' || id;
    u := coalesce(u, '{}'::jsonb);
    if (o ->> 's') is distinct from (n ->> 's') and n ? 's' then
      insert into activity_log (who, action, inv_id, supplier, invoice_no, job, detail)
      values (em, case n ->> 's' when 'Awaiting PM' then 'Sent to PM' when 'Approved' then 'Approved' when 'Rejected' then 'Rejected'
                                   when 'New' then 'Moved back to New' else 'Status: ' || (n ->> 's') end,
              id, u ->> 's', u ->> 'n', coalesce(n ->> 'j', u ->> 'j'),
              case when n ->> 's' in ('Approved', 'Rejected') then nullif(n ->> 'pc', '') when n ->> 's' = 'Awaiting PM' then nullif(n ->> 'an', '') end);
    end if;
    oj := coalesce(o ->> 'j', u ->> 'j'); nj := coalesce(n ->> 'j', u ->> 'j');
    if oj is distinct from nj then
      insert into activity_log (who, action, inv_id, supplier, invoice_no, job, detail)
      values (em, 'Changed job', id, u ->> 's', u ->> 'n', nj, 'from ' || coalesce(oj, 'none') || ' to ' || coalesce(nj, 'none'));
    end if;
    if coalesce(o ->> 'po', u ->> 'po', '') is distinct from coalesce(n ->> 'po', u ->> 'po', '') then
      insert into activity_log (who, action, inv_id, supplier, invoice_no, job, detail)
      values (em, 'Changed PO', id, u ->> 's', u ->> 'n', nj, 'from ' || coalesce(nullif(coalesce(o ->> 'po', u ->> 'po'), ''), 'none') || ' to ' || coalesce(nullif(n ->> 'po', ''), 'none'));
    end if;
    if coalesce(o ->> 'dl', '') = '' and coalesce(n ->> 'dl', '') <> '' then
      insert into activity_log (who, action, inv_id, supplier, invoice_no, job) values (em, 'Downloaded (archived)', id, u ->> 's', u ->> 'n', nj);
    elsif coalesce(o ->> 'dl', '') <> '' and coalesce(n ->> 'dl', '') = '' then
      insert into activity_log (who, action, inv_id, supplier, invoice_no, job) values (em, 'Moved back from archive', id, u ->> 's', u ->> 'n', nj);
    end if;

  elsif p = 'app/settings' then
    -- jobs added, deleted or renamed
    for x in select j ->> 'no' from jsonb_array_elements(coalesce(n -> 'jobs', '[]')) j
             except select j ->> 'no' from jsonb_array_elements(coalesce(o -> 'jobs', '[]')) j loop
      if tg_op = 'UPDATE' then insert into activity_log (who, action, job) values (em, 'Added job', x); end if;
    end loop;
    for x in select j ->> 'no' from jsonb_array_elements(coalesce(o -> 'jobs', '[]')) j
             except select j ->> 'no' from jsonb_array_elements(coalesce(n -> 'jobs', '[]')) j loop
      insert into activity_log (who, action, job) values (em, 'Removed job', x);
    end loop;
    for x in select k from jsonb_object_keys(coalesce(n -> 'jren', '{}')) k
             where (n -> 'jren' ->> k) is distinct from (o -> 'jren' ->> k) loop
      insert into activity_log (who, action, job, detail) values (em, 'Renamed job', n -> 'jren' ->> x, 'from ' || x || ' to ' || (n -> 'jren' ->> x));
    end loop;
    for x in select s ->> 'name' from jsonb_array_elements(coalesce(n -> 'sups', '[]')) s
             except select s ->> 'name' from jsonb_array_elements(coalesce(o -> 'sups', '[]')) s loop
      if tg_op = 'UPDATE' then insert into activity_log (who, action, supplier) values (em, 'Added supplier', x); end if;
    end loop;
    for x in select s ->> 'name' from jsonb_array_elements(coalesce(o -> 'sups', '[]')) s
             except select s ->> 'name' from jsonb_array_elements(coalesce(n -> 'sups', '[]')) s loop
      insert into activity_log (who, action, supplier) values (em, 'Removed supplier', x);
    end loop;
  end if;
  return null;
end $$;

drop trigger if exists docs_log on public.docs;
create trigger docs_log after insert or update or delete on public.docs for each row execute function public.oxf_log();

-- live updates for the Activity tab
do $$ begin
  alter publication supabase_realtime add table public.activity_log;
exception when duplicate_object then null; end $$;

-- One-time: rebuild the history since the app went live from what is already saved.
-- Uploads take their time from the invoice's ID; the person shown is whoever last saved the invoice (usually the uploader).
-- Approvals, rejections, job moves, downloads and typed-in amounts come from the names and dates saved with each invoice.
-- Deletions before today cannot be recovered. Run only once (it does nothing if the log already has rebuilt rows).
do $$ begin
if not exists (select 1 from activity_log where rebuilt) then
  insert into activity_log (at, who, action, inv_id, supplier, invoice_no, job, detail, rebuilt)
  select to_timestamp(substring(d.path from '^up/u(\d{13})')::bigint / 1000.0),
         lower(coalesce((select email from auth.users au where au.id = d.updated_by), 'unknown')),
         case when (d.data ->> 'cr')::boolean then 'Uploaded credit' else 'Uploaded invoice' end,
         split_part(d.path, '/', 2), d.data ->> 's', d.data ->> 'n', d.data ->> 'j', nullif(d.data ->> 'f', ''), true
  from docs d where d.path ~ '^up/u\d{13}';

  insert into activity_log (at, who, action, inv_id, supplier, invoice_no, job, detail, rebuilt)
  select ((s.data ->> 'sent')::date + time '09:00') at time zone 'Australia/Sydney', null, 'Sent to PM', split_part(s.path, '/', 2), u.data ->> 's', u.data ->> 'n',
         coalesce(s.data ->> 'j', u.data ->> 'j'), 'exact time and person not recorded before the log', true
  from docs s left join docs u on u.path = 'up/' || split_part(s.path, '/', 2)
  where s.path like 'inv/%' and coalesce(s.data ->> 'sent', '') ~ '^\d{4}-\d\d-\d\d$';

  insert into activity_log (at, who, action, inv_id, supplier, invoice_no, job, detail, rebuilt)
  select ((s.data ->> 'at')::date + time '12:00') at time zone 'Australia/Sydney', s.data ->> 'by', s.data ->> 's', split_part(s.path, '/', 2), u.data ->> 's', u.data ->> 'n',
         coalesce(s.data ->> 'j', u.data ->> 'j'), nullif(s.data ->> 'pc', ''), true
  from docs s left join docs u on u.path = 'up/' || split_part(s.path, '/', 2)
  where s.path like 'inv/%' and s.data ->> 's' in ('Approved', 'Rejected') and coalesce(s.data ->> 'at', '') ~ '^\d{4}-\d\d-\d\d$';

  insert into activity_log (at, who, action, inv_id, supplier, invoice_no, job, detail, rebuilt)
  select ((s.data -> 'mv' ->> 'at')::date + time '12:00') at time zone 'Australia/Sydney', s.data -> 'mv' ->> 'by', 'Changed job', split_part(s.path, '/', 2), u.data ->> 's', u.data ->> 'n',
         s.data -> 'mv' ->> 'to', 'from ' || (s.data -> 'mv' ->> 'from') || ' to ' || (s.data -> 'mv' ->> 'to'), true
  from docs s left join docs u on u.path = 'up/' || split_part(s.path, '/', 2)
  where s.path like 'inv/%' and coalesce(s.data -> 'mv' ->> 'at', '') ~ '^\d{4}-\d\d-\d\d$';

  insert into activity_log (at, who, action, inv_id, supplier, invoice_no, job, detail, rebuilt)
  select ((s.data ->> 'dl')::date + time '12:00') at time zone 'Australia/Sydney', null, 'Downloaded (archived)', split_part(s.path, '/', 2), u.data ->> 's', u.data ->> 'n',
         coalesce(s.data ->> 'j', u.data ->> 'j'), 'person not recorded before the log', true
  from docs s left join docs u on u.path = 'up/' || split_part(s.path, '/', 2)
  where s.path like 'inv/%' and coalesce(s.data ->> 'dl', '') ~ '^\d{4}-\d\d-\d\d$';

  insert into activity_log (at, who, action, inv_id, supplier, invoice_no, job, detail, rebuilt)
  select ((u.data -> 'manAmt' ->> 'at')::date + time '12:00') at time zone 'Australia/Sydney', u.data -> 'manAmt' ->> 'by', 'Typed in invoice details', split_part(u.path, '/', 2),
         u.data ->> 's', u.data ->> 'n', u.data ->> 'j', null, true
  from docs u where u.path like 'up/%' and coalesce(u.data -> 'manAmt' ->> 'at', '') ~ '^\d{4}-\d\d-\d\d$';
end if;
end $$;
