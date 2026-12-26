-- 1. A song has one waiting entry per session, however many people ask for it at once.
-- 2. The counters behind the limits are cleared within a day, as /privacy says.
-- The app works with and without this, so merge first and run this straight after.

-- Nobody can add a request between the tidy-up and the index. It all happens at once, or not at all.
begin;
lock table public.requests in share row exclusive mode;

-- Where a song is waiting twice, keep the entry that's locked in, or else the first one. Its votes
-- are joined by those of the others (one per person), and the others are marked as removed.
create temporary table doubles on commit drop as
select id, keep from (
  select q.id,
    first_value(q.id) over (
      partition by q.room_id, q.track_id
      order by (q.id is not distinct from r.locked_request_id) desc, q.created_at, q.id
    ) as keep
  from public.requests q join public.rooms r on r.id = q.room_id
  where q.status = 'pending'
) waiting
where id <> keep;

insert into public.votes (request_id, guest_id, room_id, value, created_at)
select d.keep, v.guest_id, v.room_id, v.value, v.created_at
from public.votes v join doubles d on d.id = v.request_id
order by v.created_at desc
on conflict (request_id, guest_id) do nothing;

update public.requests set status = 'removed' where id in (select id from doubles);

create unique index requests_one_waiting on public.requests (room_id, track_id) where status = 'pending';

-- The same clean-up as before, apart from rate_limits: 2 days became 23 hours. The job runs once an
-- hour, so a counter is gone at most 24 hours after it started.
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
  set spotify_user_id = null, spotify_access_token = null, spotify_refresh_token = null, token_expires_at = null
  where (spotify_refresh_token is not null or spotify_user_id is not null)
    and room_id in (select id from public.rooms where ended_at is not null);

  delete from public.rooms where provider = 'spotify' and ended_at < now() - interval '5 days';
  delete from public.rooms where ended_at < now() - interval '30 days';
  delete from public.rate_limits where window_start < now() - interval '23 hours';
  delete from public.cron_nonces where created_at < now() - interval '10 minutes';
  delete from public.search_cache where created_at < now() - interval '8 days';
end;
$$;
revoke execute on function public.jukevibe_maintenance() from public, anon, authenticated;

commit;
