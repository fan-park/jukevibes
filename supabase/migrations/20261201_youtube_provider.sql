-- YouTube hosting: rooms get a provider; YouTube rooms have no Spotify tokens;
-- YouTube search results are cached to stay within the Data API's daily search quota.

alter table public.rooms
  add column provider text not null default 'spotify' check (provider in ('spotify', 'youtube'));

alter table public.room_secrets
  alter column spotify_user_id drop not null,
  alter column spotify_access_token drop not null,
  alter column spotify_refresh_token drop not null,
  alter column token_expires_at drop not null;

create table public.search_cache (
  provider text not null,
  query text not null,
  results jsonb not null,
  created_at timestamptz not null default now(),
  primary key (provider, query)
);
alter table public.search_cache enable row level security;
revoke all on public.search_cache from anon, authenticated;
