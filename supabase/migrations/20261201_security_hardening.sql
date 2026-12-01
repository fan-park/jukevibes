-- Security hardening (see README "Security"):
-- 1. rooms.locked  2. rate limits  3. one-time scheduler codes  4. pg_net out of public
-- 5. old shared scheduler secret deleted  6. ping on lock  7. hourly clean-up job

alter table public.rooms add column locked boolean not null default false;

create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count int not null default 0
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.rate_hit(p_key text, p_window int, p_max int)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count int;
begin
  insert into public.rate_limits as rl (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update set
    count = case when rl.window_start < now() - make_interval(secs => p_window) then 1 else rl.count + 1 end,
    window_start = case when rl.window_start < now() - make_interval(secs => p_window) then now() else rl.window_start end
  returning count into v_count;
  return v_count <= p_max;
end;
$$;
revoke execute on function public.rate_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_hit(text, int, int) to service_role;

create table public.cron_nonces (
  nonce text primary key,
  created_at timestamptz not null default now()
);
alter table public.cron_nonces enable row level security;
revoke all on public.cron_nonces from anon, authenticated;

drop extension if exists pg_net;
create extension pg_net with schema extensions;

create or replace function public.jukevibe_server_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nonce text;
begin
  if exists (select 1 from public.guests g join public.rooms r on r.id = g.room_id
             where r.ended_at is null and g.last_seen_at > now() - interval '3 hours') then
    v_nonce := replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
    insert into public.cron_nonces (nonce) values (v_nonce);
    perform net.http_post(
      url := 'https://jukevibes.vercel.app/api/cron/tick',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_nonce),
      body := '{}'::jsonb,
      timeout_milliseconds := 10000
    );
  end if;
end;
$$;
revoke execute on function public.jukevibe_server_tick() from public, anon, authenticated;

delete from vault.secrets where name = 'jukevibe_cron_secret';

create or replace function public.jukevibe_ping_rooms()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.now_playing->>'id') is distinct from (old.now_playing->>'id')
     or (new.now_playing->>'is_playing') is distinct from (old.now_playing->>'is_playing')
     or new.locked_request_id is distinct from old.locked_request_id
     or new.last_skipped_track_id is distinct from old.last_skipped_track_id
     or new.voting_open is distinct from old.voting_open
     or new.locked is distinct from old.locked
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

create or replace function public.jukevibe_maintenance()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rooms set ended_at = now()
  where ended_at is null and last_active_at < now() - interval '12 hours';

  update public.room_secrets
  set spotify_access_token = null, spotify_refresh_token = null, token_expires_at = null
  where spotify_refresh_token is not null
    and room_id in (select id from public.rooms where ended_at is not null);

  delete from public.rooms where ended_at < now() - interval '30 days';
  delete from public.rate_limits where window_start < now() - interval '2 days';
  delete from public.cron_nonces where created_at < now() - interval '10 minutes';
  delete from public.search_cache where created_at < now() - interval '8 days';
end;
$$;
revoke execute on function public.jukevibe_maintenance() from public, anon, authenticated;

select cron.schedule('jukevibe-maintenance', '17 * * * *', 'select public.jukevibe_maintenance()');
