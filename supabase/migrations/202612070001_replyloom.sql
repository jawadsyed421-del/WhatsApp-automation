begin;

create table public.replyloom_accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  profile jsonb not null default '{}'::jsonb,
  catalog jsonb not null default '[]'::jsonb,
  last_seen timestamptz not null default now()
);

create table public.replyloom_sessions (
  token text primary key,
  account uuid not null references public.replyloom_accounts(id) on delete cascade,
  expires timestamptz not null
);
create index replyloom_sessions_account_expiry on public.replyloom_sessions(account, expires);

create table public.replyloom_connections (
  account uuid primary key references public.replyloom_accounts(id) on delete cascade,
  phone text not null unique,
  display_phone text not null,
  verified_name text not null,
  secret text not null
);

create table public.replyloom_deliveries (
  phone text not null,
  message text not null,
  state text not null check (state in ('pending','sent','failed','unconfirmed')),
  primary key (phone, message)
);

create table public.replyloom_admins (
  account uuid primary key references auth.users(id) on delete cascade
);
create index replyloom_accounts_last_seen on public.replyloom_accounts(last_seen);

alter table public.replyloom_accounts enable row level security;
alter table public.replyloom_sessions enable row level security;
alter table public.replyloom_connections enable row level security;
alter table public.replyloom_deliveries enable row level security;
alter table public.replyloom_admins enable row level security;

revoke all on public.replyloom_accounts, public.replyloom_sessions, public.replyloom_connections,
  public.replyloom_deliveries, public.replyloom_admins from public, anon, authenticated;
grant select, insert, update, delete on public.replyloom_accounts, public.replyloom_sessions,
  public.replyloom_connections, public.replyloom_deliveries, public.replyloom_admins to service_role;

create function public.replyloom_usage()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'registered', (select count(*) from auth.users where email_confirmed_at is not null),
    'active7d', (select count(*) from public.replyloom_accounts where last_seen >= now() - interval '7 days'),
    'connected', (select count(*) from public.replyloom_connections)
  );
$$;
revoke all on function public.replyloom_usage() from public, anon, authenticated;
grant execute on function public.replyloom_usage() to service_role;

commit;
