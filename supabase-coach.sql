-- RunCalendar: coach dashboard
-- Coaches see their athletes' runs and can send workouts. Athletes join with the coach's invite code.

-- Coach profiles
create table if not exists public.coaches (
  owner uuid primary key references auth.users(id) on delete cascade,
  name text not null default 'Coach',
  invite_code text unique not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
  created_at timestamptz not null default now()
);
alter table public.coaches enable row level security;
drop policy if exists "coaches_owner_all" on public.coaches;
create policy "coaches_owner_all" on public.coaches
  for all to authenticated
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()));

-- Coach ↔ athlete links (created only through join_coach)
create table if not exists public.coach_links (
  coach uuid not null references auth.users(id) on delete cascade,
  athlete uuid not null references auth.users(id) on delete cascade,
  athlete_name text,
  created_at timestamptz not null default now(),
  primary key (coach, athlete)
);
create index if not exists coach_links_athlete_idx on public.coach_links (athlete);
alter table public.coach_links enable row level security;
drop policy if exists "coach_links_read" on public.coach_links;
create policy "coach_links_read" on public.coach_links
  for select to authenticated
  using (coach = (select auth.uid()) or athlete = (select auth.uid()));
drop policy if exists "coach_links_delete" on public.coach_links;
create policy "coach_links_delete" on public.coach_links
  for delete to authenticated
  using (coach = (select auth.uid()) or athlete = (select auth.uid()));

-- Coaches can READ their athletes' runs (writing goes through coach_set_workouts)
drop policy if exists "runs_coach_read" on public.runs;
create policy "runs_coach_read" on public.runs
  for select to authenticated
  using (exists (
    select 1 from public.coach_links l
    where l.coach = (select auth.uid()) and l.athlete = runs.sync_id
  ));

-- Athlete joins a coach with the invite code; returns the coach's name
create or replace function public.join_coach(p_code text, p_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare v_coach uuid; v_name text;
begin
  if auth.uid() is null then raise exception 'not logged in'; end if;
  select owner, name into v_coach, v_name from public.coaches where invite_code = trim(p_code);
  if v_coach is null then raise exception 'unknown coach code'; end if;
  if v_coach = auth.uid() then raise exception 'cannot coach yourself'; end if;
  insert into public.coach_links (coach, athlete, athlete_name)
  values (v_coach, auth.uid(), left(coalesce(nullif(trim(p_name), ''), 'Athlete'), 40))
  on conflict (coach, athlete) do update set athlete_name = excluded.athlete_name;
  return v_name;
end;
$$;

-- Athlete: list my coaches
create or replace function public.my_coaches()
returns table (coach uuid, name text)
language sql
security definer
set search_path = public
stable
as $$
  select l.coach, c.name
  from public.coach_links l
  join public.coaches c on c.owner = l.coach
  where l.athlete = auth.uid();
$$;

-- Coach: add / change / remove planned workouts for one athlete.
-- p_items: [{ "date": "YYYY-MM-DD", "data": {...} }] or [{ "date": "...", "delete": true }]
-- Days the athlete has already logged are never touched. Returns how many days changed.
create or replace function public.coach_set_workouts(p_athlete uuid, p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_date text;
  v_existing jsonb;
  v_name text;
  v_n integer := 0;
begin
  if auth.uid() is null then raise exception 'not logged in'; end if;
  if not exists (select 1 from public.coach_links where coach = auth.uid() and athlete = p_athlete) then
    raise exception 'not your athlete';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 400 then
    raise exception 'bad items';
  end if;
  select name into v_name from public.coaches where owner = auth.uid();

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_date := v_item->>'date';
    if v_date is null or v_date !~ '^\d{4}-\d{2}-\d{2}$' then continue; end if;

    select data into v_existing from public.runs where sync_id = p_athlete and date = v_date;
    if v_existing is not null and (
         coalesce(nullif(v_existing->>'actualDistance', '')::numeric, 0) > 0
      or coalesce(nullif(v_existing->>'duration', '')::numeric, 0) > 0
    ) then
      continue; -- already logged by the athlete
    end if;

    if coalesce((v_item->>'delete')::boolean, false) then
      delete from public.runs where sync_id = p_athlete and date = v_date;
      v_n := v_n + 1;
      continue;
    end if;

    if jsonb_typeof(v_item->'data') <> 'object' then continue; end if;
    insert into public.runs (sync_id, date, data)
    values (p_athlete, v_date, (v_item->'data') || jsonb_build_object('assignedBy', coalesce(v_name, 'Coach')))
    on conflict (sync_id, date) do update set data = excluded.data;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.join_coach(text, text) from public, anon;
grant execute on function public.join_coach(text, text) to authenticated;
revoke all on function public.my_coaches() from public, anon;
grant execute on function public.my_coaches() to authenticated;
revoke all on function public.coach_set_workouts(uuid, jsonb) from public, anon;
grant execute on function public.coach_set_workouts(uuid, jsonb) to authenticated;
