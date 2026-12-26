# Jukevibe

Passengers or party guests join a session with a code, request songs and vote on what plays next. The host plays it through Spotify or YouTube. `README.md` explains how it works.

## Van's rules

- **Ask before every merge.** Show Van the changes and wait for his yes. One yes covers one merge. Merging to `main` puts the site live straight away.
- **For a small fix, show the old line and the new line.**
- **After every merge, update the Jukevibe code map at its same link.** Don't make a new one. If you don't have the link, ask Van.
- **This repo is public.** Never commit keys, `.env` files, emails, account ids, private links or business plans.

## Before you ask for a yes

Run the checklist in `.claude/skills/verify/SKILL.md`. It starts with `npm test`, which needs nothing installed.

Before you report to Van, it has you run `.claude/skills/second-review/SKILL.md`: a second Claude reviews the change, three rounds at most. Its pass never counts as Van's yes.

`docs/SECURITY.md` says what to protect, what's safe to change and what always needs Van's yes. Read it before touching logins, data, limits or the database.

A bug fix comes with a test that fails without it. Tests must never use the live database or a real Spotify account.

## Where things are

| Path | What it does |
| --- | --- |
| `src/lib/engine.ts` | Ranks the votes, picks the next song and handles skips. Most music bugs start here. |
| `src/lib/server.ts` | Database client, cookies, who's allowed to do what, and ending sessions. |
| `src/lib/spotify.ts`, `youtube.ts` | Calls to each service. `music.ts` picks the right one. |
| `src/app/api/` | The routes. `rooms/[code]/` holds every button in a session. |
| `src/components/RoomView.tsx` | Every screen in a session, for host and guests. |
| `src/app/globals.css`, `src/components/Arch.tsx` | The jukebox look: colours, neon arch, song cards and keys. |
| `src/components/YouTubeHost.tsx` | The YouTube player. The host's open page is the speaker. |
| `supabase/migrations/` | The database. |
| `tests/` | The tests. `tests/support/` holds the pretend services. |

## Good to know

- **Spotify's queue can't be reordered.** Votes stay in our database, and only one song is queued, in the last 25 seconds or just before a skip.
- **Spotify and YouTube sessions work differently.** Many places check `room.provider`. Check both when you change one.
- **Merging doesn't change the database.** A new migration is run separately on the live database, and needs its own yes from Van.
- **A new column or database function** also goes in `tests/support/supabase.mjs`, or the tests stop and say so.
- **Only the server reads the tables.** Never add a policy that opens one to the public key.

## Commands

```bash
npm test          # Node 22.15 or newer, no install needed
npm install
npm run dev       # http://127.0.0.1:3000, needs .env.local and uses the live database
npm run build     # also checks types
```
