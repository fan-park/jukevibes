-- Live updates: whenever something guests can see changes, broadcast a tiny "update" ping on
-- the public channel jv:<CODE>. Phones listening on it re-fetch the room state once.
-- The ping carries no data, so the tables stay locked down.

create or replace function public.jukevibe_ping_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  select code into v_code from public.rooms where id = p_room_id;
  if v_code is not null then
    perform realtime.send('{}'::jsonb, 'update', 'jv:' || v_code, false);
  end if;
end;
$$;
revoke execute on function public.jukevibe_ping_room(uuid) from public, anon, authenticated;

create or replace function public.jukevibe_ping_child()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.jukevibe_ping_room(coalesce(new.room_id, old.room_id));
  return null;
end;
$$;

create or replace function public.jukevibe_ping_rooms()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Progress-only updates (every few seconds while playing) don't ping; phones animate the bar.
  if (new.now_playing->>'id') is distinct from (old.now_playing->>'id')
     or (new.now_playing->>'is_playing') is distinct from (old.now_playing->>'is_playing')
     or new.locked_request_id is distinct from old.locked_request_id
     or new.last_skipped_track_id is distinct from old.last_skipped_track_id
     or new.voting_open is distinct from old.voting_open
     or new.ended_at is distinct from old.ended_at
     or new.name is distinct from old.name
     or new.mode is distinct from old.mode
     or new.skip_ratio is distinct from old.skip_ratio
     or new.max_pending_per_guest is distinct from old.max_pending_per_guest
     or new.data_saver is distinct from old.data_saver then
    perform realtime.send('{}'::jsonb, 'update', 'jv:' || new.code, false);
  end if;
  return null;
end;
$$;

revoke execute on function public.jukevibe_ping_child() from public, anon, authenticated;
revoke execute on function public.jukevibe_ping_rooms() from public, anon, authenticated;

create trigger jukevibe_ping after insert or update or delete on public.votes
  for each row execute function public.jukevibe_ping_child();
create trigger jukevibe_ping after insert or update or delete on public.requests
  for each row execute function public.jukevibe_ping_child();
create trigger jukevibe_ping after insert or delete on public.skip_votes
  for each row execute function public.jukevibe_ping_child();
create trigger jukevibe_ping after insert or delete on public.guests
  for each row execute function public.jukevibe_ping_child();
create trigger jukevibe_ping_genre after update of nickname, genre_vote on public.guests
  for each row when (old.nickname is distinct from new.nickname or old.genre_vote is distinct from new.genre_vote)
  execute function public.jukevibe_ping_child();
create trigger jukevibe_ping after update on public.rooms
  for each row execute function public.jukevibe_ping_rooms();
