-- Draft schema for the planned Supabase-backed personal game state.
-- Review this file before running it in Supabase SQL Editor.

create table public.user_game_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  state_version smallint not null default 1 check (state_version > 0),
  revision bigint not null default 0 check (revision >= 0),
  game_state jsonb not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint user_game_data_state_object check (
    jsonb_typeof(game_state) = 'object'
    and game_state ?& array['activeSession', 'completedRounds', 'lastRound', 'mistakeTraining']
    and jsonb_typeof(game_state -> 'completedRounds') = 'array'
    and jsonb_typeof(game_state -> 'activeSession') in ('null', 'object')
    and jsonb_typeof(game_state -> 'lastRound') in ('null', 'object')
    and jsonb_typeof(game_state -> 'mistakeTraining') = 'object'
    and (game_state -> 'mistakeTraining') ?& array[
      'activeSession', 'lastActionByScenario', 'lastSessionSummary'
    ]
    and jsonb_typeof(game_state #> '{mistakeTraining,activeSession}') in ('null', 'object')
    and jsonb_typeof(game_state #> '{mistakeTraining,lastActionByScenario}') in ('null', 'object')
    and jsonb_typeof(game_state #> '{mistakeTraining,lastSessionSummary}') in ('null', 'object')
  )
);

comment on table public.user_game_data is
  'One personal game-state row per authenticated user. Does not store guest friend-challenge sessions.';
comment on column public.user_game_data.game_state is
  'Versioned game state: activeSession, completedRounds, lastRound, and mistakeTraining; profile credentials are excluded.';
comment on column public.user_game_data.revision is
  'Monotonically increasing revision used for compare-and-swap saves across browser sessions.';

alter table public.user_game_data enable row level security;

create policy "Users can read their own game data"
  on public.user_game_data for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can create their own game data"
  on public.user_game_data for insert to authenticated
  with check ((select auth.uid()) = user_id and revision = 0);

-- Defense in depth if table UPDATE privileges are introduced in a later migration.
revoke all on public.user_game_data from anon, authenticated;
grant select on public.user_game_data to authenticated;
-- Initial row creation is a direct INSERT; revision is omitted and defaults to 0.
grant insert (user_id, display_name, state_version, game_state)
  on public.user_game_data to authenticated;
-- No direct UPDATE or DELETE grant: every later save goes through the revision-checked RPC below.

create or replace function public.save_user_game_data(
  p_expected_revision bigint,
  p_display_name text,
  p_state_version smallint,
  p_game_state jsonb
)
returns table (saved boolean, revision bigint, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_revision bigint;
  v_updated_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'A valid expected revision is required' using errcode = '22023';
  end if;

  if p_state_version is null or p_state_version < 1 then
    raise exception 'A valid state version is required' using errcode = '22023';
  end if;

  if p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 80 then
    raise exception 'Display name must contain 1 to 80 characters' using errcode = '22023';
  end if;

  if p_game_state is null or jsonb_typeof(p_game_state) is distinct from 'object' then
    raise exception 'Game state must be a JSON object' using errcode = '22023';
  end if;

  update public.user_game_data as data
     set display_name = p_display_name,
         state_version = p_state_version,
         game_state = p_game_state,
         revision = data.revision + 1,
         updated_at = pg_catalog.now()
   where data.user_id = v_user_id
     and data.revision = p_expected_revision
  returning data.revision, data.updated_at into v_revision, v_updated_at;

  if not found then
    return query select false, null::bigint, null::timestamptz;
    return;
  end if;

  return query select true, v_revision, v_updated_at;
end;
$$;

revoke all on function public.save_user_game_data(bigint, text, smallint, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_user_game_data(bigint, text, smallint, jsonb)
  to authenticated;

comment on function public.save_user_game_data(bigint, text, smallint, jsonb) is
  'Compare-and-swap update. saved=false means another session changed the row; reload and resolve instead of overwriting.';
