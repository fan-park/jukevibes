# Jukevibe

The room picks the music. A host connects their Spotify (Premium); friends in the car or at the party
scan a QR code, pick a name, request songs, vote them up or down, vote to skip, and vote on a genre.
No app or Spotify account needed for guests.

## How it works

- **Host** logs in with Spotify (`/api/auth/login`). A session with a short code is created and the
  host lands on `/host/CODE` with a QR code.
- **Guests** open `/r/CODE`, pick a nickname (stored as an httpOnly cookie, no account).
- Every open page polls `/api/rooms/CODE/state` every 3 s. That call also runs the **queue engine**
  (`src/lib/engine.ts`, at most once every 4 s per room):
  - reads what's playing on the host's Spotify,
  - marks queued requests as played when they start,
  - ~25 s before the current song ends, adds the top-ranked request to the host's Spotify queue
    (Spotify's API can add to the queue but not reorder it, so the vote order lives in our DB),
  - if there are no requests, picks a song from the room's top-voted genre.
- **Ranking:** net votes, plus a small boost for people who haven't had a song played yet and for
  songs that have waited a while. Net-negative songs are passed over.
- **Skips:** a song is skipped when a share of active guests (host setting, default half) votes skip.

## Providers

- **Spotify** — the host logs in; Jukevibe drives the host's Spotify app via the Web API
  (queue + skip). Works with the phone locked. Limited to allowlisted hosts in Development Mode.
- **YouTube** — no login; the host's page embeds the YouTube player and *is* the speaker, so it
  must stay open and visible. Search uses the YouTube Data API (default quota is about 100
  searches/day per project), so results are cached in `search_cache` for 7 days.

A Supabase `pg_cron` job calls `/api/cron/tick` every 5 s while any session is active, so the
engine runs even when no page is open.

## Security

- All tables have RLS on with no policies; only the server (secret key) reads or writes.
- Guests and hosts are identified by a random token in an httpOnly cookie; only its hash is stored.
- Spotify tokens are AES-256-GCM encrypted with a key derived from `SPOTIFY_CLIENT_SECRET`. Tokens and
  the host's Spotify user id are wiped when a session ends. A session ends when the host ends it, when the
  same Spotify host starts a new one, when someone opens it after 5 h with nobody in it, or after 12 h idle.
  A guest back after 3 h away loses their old genre pick.
  Ended Spotify sessions are deleted after 5 days (Spotify Developer Policy I.1.2), YouTube ones after 30.
- The pg_cron scheduler authenticates with a one-time code (`cron_nonces`) per call; no shared secret.
- Rate limits (`rate_limits` + `rate_hit()`): session creation, joins, wrong codes, requests, votes,
  skips, genre votes and searches. YouTube searches have per-session and overall daily caps.
- Hosts can remove guests and lock a session.
- Security headers in `next.config.ts` (no framing, nosniff, HSTS, permissions policy).

## Stack

Next.js (App Router) on Vercel, Supabase Postgres. All database access is server-side with the
Supabase secret key; RLS is on with no policies, so the public key can't read anything.

## Environment variables

See `.env.example`. `SPOTIFY_CLIENT_SECRET`, `SUPABASE_SECRET_KEY` and
`YOUTUBE_API_KEY` are secrets. Set them in
Vercel and, for local work, in `.env.local`, which is never committed.

## Spotify access tier

The app is on Spotify's Personal tier (formerly Development Mode): the owner needs Premium, and only
accounts added under **User Management** in the Spotify dashboard (max 5) can **host**. Guests don't
count, because they never log in to Spotify. A host who isn't added gets a 403 from Spotify and sees an
invite-only message pointing to YouTube hosting. Going public needs approval for Spotify's Business tier
(registered business + business verification), applied for from the Spotify developer dashboard.

What the Business review is likely to check, and where it lives here:
- Link back to Spotify next to every song and credit line: `SourceLink` / `Art` in `RoomView.tsx`.
- Personal data deleted within 5 days of disconnecting: `20261211_spotify_data_retention.sql`.
- Terms and privacy pages: `/terms`, `/privacy`.
- Free to use, no paywall on Spotify features; not for businesses or venues (see `/terms`).

## Local dev

```bash
cp .env.example .env.local   # fill in values, APP_URL=http://127.0.0.1:3000
npm install
npm run dev                  # http://127.0.0.1:3000 (Spotify doesn't allow "localhost")
```

Schema: `supabase/migrations/`.

## Tests

```bash
npm test   # Node 22.15 or newer, nothing to install
```

They run the real routes and queue engine against a pretend Spotify, YouTube and database (`tests/support/`),
so they never touch a live session.

**Pretend parties** (`tests/parties/`) play whole sessions in pretend time, with guests who request, vote, skip,
look away and lose signal, and count every time the app breaks one of the rules in `rules.mjs`.

```bash
npm run parties                               # 200 parties, about a minute
npm run parties -- --from 1001 --count 500    # other ones
npm run parties -- --seed 17                  # replay one, with everything that happened
```

A seed always gives the same party, until the app or the simulator changes. How often people press things and how
slow phones are is guesswork, so use the counts to compare two versions of the code, not to predict a real party.
The host's YouTube page is copied by hand in `party.mjs`, so change both together.
