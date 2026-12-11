-- Spotify Developer Policy I.1.2: delete a user's personal data within 5 days of them disconnecting.
-- For a Spotify host, "disconnecting" is the session ending (by the host, or after 12 hours idle).
--   * When a session ends, the Spotify login and the host's Spotify user id are forgotten (same run).
--   * Spotify sessions (host's Spotify display name, requests, votes) are deleted 5 days after they end.
--   * YouTube sessions keep the 30 days they had: no Spotify data in them.

-- Sessions that already ended: drop the Spotify user id now.
update public.room_secrets
set spotify_user_id = null, spotify_access_token = null, spotify_refresh_token = null, token_expires_at = null
where room_id in (select id from public.rooms where ended_at is not null);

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
  delete from public.rate_limits where window_start < now() - interval '2 days';
  delete from public.cron_nonces where created_at < now() - interval '10 minutes';
  delete from public.search_cache where created_at < now() - interval '8 days';
end;
$$;
revoke execute on function public.jukevibe_maintenance() from public, anon, authenticated;
