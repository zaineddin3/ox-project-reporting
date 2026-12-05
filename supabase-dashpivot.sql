-- Dashpivot sign in / out (Site diary & hours). Already applied; kept here for reference.
-- Each job's Flowsite "Hosted Source for Excel" link, username and password, and the last copy of its sign-ins read from that file.
-- Row level security is on and there are no policies, so the app (anonymous or signed-in users) can't read or write this table;
-- only the "dashpivot" server function (supabase/functions/dashpivot) can, after checking the user can see the project.
create table if not exists public.dp_links (
  project_id text primary key,
  url text not null,
  username text not null,
  password text not null,
  filter text not null default '',
  etag text not null default '',
  cache jsonb,
  fetched_at timestamptz,
  last_error text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.dp_links is 'Dashpivot sign in / out: Flowsite hosted CSV link and credentials per project, plus the last parsed copy. Server function only (RLS on, no policies).';
alter table public.dp_links enable row level security;
revoke all on table public.dp_links from anon, authenticated;

-- The server function is deployed with JWT verification off at the gateway because it checks the caller itself:
-- the bearer token must belong to a signed-in user (auth.getUser), who must pass public.can_see_project(project) and not be a
-- package-only user (public.my_scope() <> 'packages').

-- Reading Dashpivot from the server (website and phones): the Flowsite developer credentials for the Sitemate Open API,
-- saved by an admin in Site diary & hours. One row. RLS on and no policies, so only the server function can read it.
create table if not exists public.dp_api (
  id int primary key default 1 check (id = 1),
  client_id text not null,
  client_secret text not null,
  subdomain text not null default '',
  token text,
  token_exp timestamptz,
  sample jsonb,
  last_error text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.dp_api enable row level security;
revoke all on table public.dp_api from anon, authenticated;

-- Pulling by itself (server): the key the scheduler sends to the dashpivot function, and the schedule (every 30 minutes).
-- create extension if not exists pg_cron; create extension if not exists pg_net;
-- create table public.dp_cron (id int primary key default 1 check (id = 1), key text not null);  (RLS on, no policies)
-- select cron.schedule('dashpivot-auto-pull', '7,37 * * * *', $$select net.http_post(url := 'https://<project>.supabase.co/functions/v1/dashpivot',
--   headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select key from public.dp_cron where id = 1)), body := '{}'::jsonb, timeout_milliseconds := 150000)$$);
