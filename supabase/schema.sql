-- Daybook cloud backup tables.
-- Run once: Supabase dashboard → SQL Editor → New query → paste this → Run.
-- Daybook connects with your project's secret (service role) key, which bypasses
-- row level security. RLS is switched on with no policies so the public
-- (publishable / anon) key can't read your data.

create table if not exists public.daybook_events (
  id bigserial primary key,
  device_id text not null,
  local_id bigint not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  seconds integer not null,
  app text,
  bundle_id text,
  title text,
  url text,
  domain text,
  category text,
  session_id bigint,
  unique (device_id, local_id)
);
create index if not exists daybook_events_start_idx on public.daybook_events (start_at);

create table if not exists public.daybook_sessions (
  id bigserial primary key,
  device_id text not null,
  local_id bigint not null,
  type text not null,
  start_at timestamptz not null,
  end_at timestamptz,
  planned_end_at timestamptz,
  project text,
  unique (device_id, local_id)
);

create table if not exists public.daybook_daily (
  id bigserial primary key,
  device_id text not null,
  day date not null,
  total_seconds integer not null default 0,
  focus_seconds integer not null default 0,
  distracting_seconds integer not null default 0,
  by_category jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (device_id, day)
);

alter table public.daybook_events enable row level security;
alter table public.daybook_sessions enable row level security;
alter table public.daybook_daily enable row level security;
