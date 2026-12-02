-- RunCalendar: group runs with RSVP
create table if not exists public.group_runs (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade default auth.uid(),
  owner_name text,
  title text not null check (char_length(title) between 1 and 80),
  starts_at timestamptz not null,
  place text check (place is null or char_length(place) <= 120),
  distance_km numeric check (distance_km is null or (distance_km > 0 and distance_km < 200)),
  pace_groups text check (pace_groups is null or char_length(pace_groups) <= 80),
  notes text check (notes is null or char_length(notes) <= 1000),
  share_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  cancelled boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists group_runs_owner_idx on public.group_runs(owner);
create index if not exists group_runs_starts_idx on public.group_runs(starts_at);

create table if not exists public.group_run_rsvps (
  run_id uuid not null references public.group_runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text check (name is null or char_length(name) <= 60),
  status text not null check (status in ('going','maybe','no')),
  pace_group text check (pace_group is null or char_length(pace_group) <= 40),
  updated_at timestamptz not null default now(),
  primary key (run_id, user_id)
);
create index if not exists group_run_rsvps_user_idx on public.group_run_rsvps(user_id);

alter table public.group_runs enable row level security;
alter table public.group_run_rsvps enable row level security;

-- Who can see a run: its owner, the owner's athletes (coach link), or anyone who has RSVP'd.
create or replace function public.can_see_group_run(p_run uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from group_runs g
    where g.id = p_run and (
      g.owner = auth.uid()
      or exists (select 1 from coach_links c where c.coach = g.owner and c.athlete = auth.uid())
      or exists (select 1 from group_run_rsvps r where r.run_id = g.id and r.user_id = auth.uid())
    )
  );
$$;

drop policy if exists group_runs_select on public.group_runs;
drop policy if exists group_runs_insert on public.group_runs;
drop policy if exists group_runs_update on public.group_runs;
drop policy if exists group_runs_delete on public.group_runs;
create policy group_runs_select on public.group_runs for select to authenticated using (owner = (select auth.uid()) or public.can_see_group_run(id));
create policy group_runs_insert on public.group_runs for insert to authenticated with check (owner = (select auth.uid()));
create policy group_runs_update on public.group_runs for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy group_runs_delete on public.group_runs for delete to authenticated using (owner = (select auth.uid()));

drop policy if exists group_run_rsvps_select on public.group_run_rsvps;
create policy group_run_rsvps_select on public.group_run_rsvps for select to authenticated using (public.can_see_group_run(run_id));

-- RSVP by share code (from a WhatsApp/Viber link) or by run id (a run you can already see).
create or replace function public.rsvp_group_run(p_run uuid, p_code text, p_status text, p_pace text, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_run uuid; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not signed in'; end if;
  if p_status not in ('going','maybe','no') then raise exception 'bad status'; end if;
  if p_code is not null and length(p_code) > 0 then
    select id into v_run from group_runs where share_code = p_code and not cancelled;
  elsif p_run is not null and public.can_see_group_run(p_run) then
    select id into v_run from group_runs where id = p_run and not cancelled;
  end if;
  if v_run is null then raise exception 'run not found'; end if;
  insert into group_run_rsvps(run_id, user_id, name, status, pace_group, updated_at)
  values (v_run, v_uid, left(nullif(trim(p_name), ''), 60), p_status, left(nullif(trim(p_pace), ''), 40), now())
  on conflict (run_id, user_id) do update
    set name = excluded.name, status = excluded.status, pace_group = excluded.pace_group, updated_at = now();
  return v_run;
end;
$$;

-- Public preview of a shared run (works before sign-in). No names of participants.
create or replace function public.get_group_run_by_code(p_code text)
returns table(id uuid, title text, starts_at timestamptz, place text, distance_km numeric,
              pace_groups text, notes text, owner_name text, cancelled boolean, going bigint)
language sql stable security definer set search_path = public as $$
  select g.id, g.title, g.starts_at, g.place, g.distance_km, g.pace_groups, g.notes, g.owner_name, g.cancelled,
         (select count(*) from group_run_rsvps r where r.run_id = g.id and r.status = 'going')
  from group_runs g where g.share_code = p_code and p_code is not null and length(p_code) >= 6;
$$;

revoke all on function public.can_see_group_run(uuid) from public, anon;
revoke all on function public.rsvp_group_run(uuid, text, text, text, text) from public, anon;
revoke all on function public.get_group_run_by_code(text) from public;
grant execute on function public.can_see_group_run(uuid) to authenticated;
grant execute on function public.rsvp_group_run(uuid, text, text, text, text) to authenticated;
grant execute on function public.get_group_run_by_code(text) to anon, authenticated;

revoke all on public.group_runs from anon;
revoke all on public.group_run_rsvps from anon;
grant select, insert, update, delete on public.group_runs to authenticated;
grant select on public.group_run_rsvps to authenticated;
revoke insert, update, delete on public.group_run_rsvps from authenticated;
