-- Aconex drawings (Drawings tab). Run once.
-- The Oracle Lobby OAuth client (User-Bound Integration for Aconex) that the "aconex" server function signs in with, saved by an
-- admin in the Drawings tab. One row. Row level security on and no policies, so the app (anonymous or signed-in users) can't read
-- or write it; only the server function can.
create table if not exists public.ax_api (
  id int primary key default 1 check (id = 1),
  client_id text not null,
  client_secret text not null,
  user_id text not null default '',
  user_site text not null default '',
  token text,
  token_exp timestamptz,
  last_error text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.ax_api is 'Aconex (Oracle Lobby OAuth, User-Bound) client for the Drawings tab. Server function only (RLS on, no policies).';
alter table public.ax_api enable row level security;
revoke all on table public.ax_api from anon, authenticated;

-- Each job's drawings and sync status are kept in public.docs (collection p/<job>/dwgreg), and their PDFs in the "files" storage
-- bucket, like any other upload; nothing else is needed for them.

-- Syncing by itself: every hour at 23 minutes past, with the same scheduler key as the dashpivot function (public.dp_cron).
select cron.schedule('aconex-auto-sync', '23 * * * *', $$select net.http_post(
  url := 'https://pcwhvtpfaszllauhbchp.supabase.co/functions/v1/aconex',
  headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select key from public.dp_cron where id = 1)),
  body := '{}'::jsonb, timeout_milliseconds := 170000)$$);
