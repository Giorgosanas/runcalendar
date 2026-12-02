-- RunCalendar: watch connections (already applied to the Supabase project).
-- Tokens are only readable by the server functions: RLS is on and there are NO policies for app users.
create table if not exists public.wearable_links (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('polar', 'strava')),
  provider_user_id text,
  access_token text not null,
  refresh_token text,
  token_expires_at timestamptz,
  connected_at timestamptz not null default now(),
  last_sync timestamptz,
  primary key (user_id, provider)
);
alter table public.wearable_links enable row level security;

create table if not exists public.oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  created_at timestamptz not null default now()
);
alter table public.oauth_states enable row level security;

create or replace function public.my_wearables()
returns table (provider text, connected_at timestamptz, last_sync timestamptz)
language sql security definer set search_path = public stable
as $$ select provider, connected_at, last_sync from public.wearable_links where user_id = auth.uid(); $$;
revoke all on function public.my_wearables() from public, anon;
grant execute on function public.my_wearables() to authenticated;
