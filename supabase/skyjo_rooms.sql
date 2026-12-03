create table if not exists public.skyjo_rooms (
  code text primary key,
  payload jsonb not null,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.skyjo_rooms
  add column if not exists host_id text,
  add column if not exists phase text,
  add column if not exists revision bigint,
  add column if not exists round integer,
  add column if not exists created_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists last_bot_at timestamptz;

create table if not exists public.skyjo_room_players (
  room_code text not null references public.skyjo_rooms (code) on delete cascade,
  player_id text not null,
  name text not null default '',
  is_bot boolean not null default false,
  seat integer not null,
  seen_at timestamptz,
  left_at timestamptz,
  primary key (room_code, player_id)
);

create index if not exists skyjo_rooms_host_id_idx
  on public.skyjo_rooms (host_id);

create index if not exists skyjo_rooms_expires_at_idx
  on public.skyjo_rooms (expires_at);

create index if not exists skyjo_room_players_player_idx
  on public.skyjo_room_players (player_id, room_code);

alter table public.skyjo_rooms enable row level security;
alter table public.skyjo_room_players enable row level security;

revoke all on table public.skyjo_rooms from anon, authenticated;
revoke all on table public.skyjo_room_players from public, anon, authenticated;
grant select, insert, update, delete on table public.skyjo_room_players to service_role;

create or replace function public.skyjo_sync_room()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  doc jsonb;
  room jsonb;
  created_ms double precision;
begin
  doc := new.payload;
  room := case when doc ? 'room' then doc->'room' else doc end;
  new.host_id := coalesce(room->>'hostId', '');
  new.phase := coalesce(room->'phase'->>'kind', '');
  new.revision := coalesce((room->>'revision')::bigint, 0);
  new.round := coalesce((room->>'round')::integer, 0);
  begin
    created_ms := nullif(doc->>'createdAt', '')::double precision;
  exception
    when others then
      created_ms := null;
  end;
  new.created_at := coalesce(
    case
      when created_ms is null then null
      else to_timestamp(created_ms / 1000.0)
    end,
    new.created_at,
    new.updated_at,
    now()
  );
  new.expires_at := new.created_at + interval '8 hours';
  begin
    if coalesce(nullif(doc->>'lastBot', '')::double precision, 0) > 0 then
      new.last_bot_at := to_timestamp(
        (doc->>'lastBot')::double precision / 1000.0
      );
    else
      new.last_bot_at := null;
    end if;
  exception
    when others then
      new.last_bot_at := null;
  end;
  return new;
end;
$$;

create or replace function public.skyjo_sync_room_players()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  doc jsonb;
  room jsonb;
  seen jsonb;
  departed jsonb;
  elem jsonb;
  seat integer;
  seen_at timestamptz;
  left_at timestamptz;
begin
  doc := new.payload;
  if doc ? 'room' then
    room := doc->'room';
    seen := coalesce(doc->'seen', '{}'::jsonb);
    departed := coalesce(doc->'leftAt', '{}'::jsonb);
  else
    room := doc;
    seen := '{}'::jsonb;
    departed := '{}'::jsonb;
  end if;

  delete from public.skyjo_room_players as member
  where member.room_code = new.code
    and not exists (
      select 1
      from jsonb_array_elements(coalesce(room->'players', '[]'::jsonb)) as listed(value)
      where listed.value->>'id' = member.player_id
    );

  seat := 0;
  for elem in
    select value
    from jsonb_array_elements(coalesce(room->'players', '[]'::jsonb))
  loop
    if coalesce(elem->>'id', '') = '' then
      continue;
    end if;
    begin
      if coalesce(seen->>(elem->>'id'), '') = '' then
        seen_at := null;
      else
        seen_at := to_timestamp((seen->>(elem->>'id'))::double precision / 1000.0);
      end if;
    exception
      when others then
        seen_at := null;
    end;
    begin
      if coalesce(departed->>(elem->>'id'), '') = '' then
        left_at := null;
      else
        left_at := to_timestamp(
          (departed->>(elem->>'id'))::double precision / 1000.0
        );
      end if;
    exception
      when others then
        left_at := null;
    end;
    insert into public.skyjo_room_players as member (
      room_code,
      player_id,
      name,
      is_bot,
      seat,
      seen_at,
      left_at
    )
    values (
      new.code,
      elem->>'id',
      coalesce(elem->>'name', ''),
      coalesce((elem->>'isBot')::boolean, false),
      seat,
      seen_at,
      left_at
    )
    on conflict (room_code, player_id) do update
    set
      name = excluded.name,
      is_bot = excluded.is_bot,
      seat = excluded.seat,
      seen_at = case
        when member.seen_at is null then excluded.seen_at
        when excluded.seen_at is null then member.seen_at
        else greatest(member.seen_at, excluded.seen_at)
      end,
      left_at = excluded.left_at;
    seat := seat + 1;
  end loop;
  return null;
end;
$$;

drop trigger if exists skyjo_rooms_index_biu on public.skyjo_rooms;
create trigger skyjo_rooms_index_biu
before insert or update on public.skyjo_rooms
for each row
execute function public.skyjo_sync_room();

drop trigger if exists skyjo_rooms_players_aiu on public.skyjo_rooms;
create trigger skyjo_rooms_players_aiu
after insert or update on public.skyjo_rooms
for each row
execute function public.skyjo_sync_room_players();

revoke all on function public.skyjo_sync_room() from public, anon, authenticated;
revoke all on function public.skyjo_sync_room_players() from public, anon, authenticated;
grant execute on function public.skyjo_sync_room() to service_role;
grant execute on function public.skyjo_sync_room_players() to service_role;

update public.skyjo_rooms
set payload = payload;

alter table public.skyjo_rooms
  alter column host_id set not null,
  alter column phase set not null,
  alter column revision set not null,
  alter column round set not null,
  alter column created_at set not null,
  alter column expires_at set not null;

notify pgrst, 'reload schema';
