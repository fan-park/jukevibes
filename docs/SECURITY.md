# Jukevibe safety page

What to protect, who to trust, and what needs Van's yes. It's for anyone changing the code, Claude included. "(guess)" marks something the code doesn't settle, so Van can correct it.

This repo is public, so never write a weakness, key or private link here. If you find a hole, tell Van privately and don't put it in a commit, a pull request or an issue.

## What we protect

1. **The host's Spotify login.** It can control what plays on their account. It stays on the server, encrypted, and is wiped when the session ends.
2. **Our own keys** for Spotify, YouTube and the database. They live in Vercel and, for local work, in `.env.local`, which is never committed. Anything named `NEXT_PUBLIC_` is sent to every phone, so a secret must never have that name.
3. **Who is who in a session.** Each person's cookie proves who they are. The database keeps only a scrambled copy (`token_hash`), and even that never leaves the server.
4. **What we promise on `/privacy` and `/terms`:** what we store, and when it's deleted. If a change stores or keeps something new, those pages change with it.
5. **The music.** One song at a time, in the order people voted for, and never skipped twice (guess: a broken party matters more to Van than a slow page).

## Who we trust

| Who | What they may do |
| --- | --- |
| Our server | Everything. It's the only thing that reads or writes the tables. |
| The host | Run their own session: skip, settings, remove a song or a guest, end it. Nothing in anyone else's. |
| A guest | Vote, vote to skip, request songs, pick a genre and change their own name, only as themselves and only in the session they joined. |
| The database's timer | Call `/api/cron/tick`, with a code that works once. |

**Don't trust** anything that comes from a phone: names, song ids, vote values, session codes, and any claim about who is asking. Check it on the server, even if the page already did. Treat text from Spotify and YouTube, such as song titles, the same way.

## The real risks

- A guest doing something only the host may do, or acting as someone else or in another session. Every button in a session must check on the server who's asking, with `requireGuest` (joining has its own checks). What it then changes must stay within that session and, for a guest, within that guest's own things.
- Sending a whole database row to a phone. `buildState` picks its fields one by one so secrets can't slip in.
- A new table that's open to the public key. Every table has row level security on, no policies, and no access for `anon` or `authenticated`.
- Repeating a call that isn't safe to repeat. Asking Spotify to skip or queue twice does it twice.
- A key, a login or a cookie in a log line or an error message.
- One person using up the day's YouTube searches, or flooding a session. New actions get a limit with `withinLimit`.

## What isn't a risk here

Don't add work or warnings for these.

- **Anyone with the code can join.** That's the point. The host can lock the session or remove people.
- **Everyone sees the names and songs in their session.**
- **The database address and its publishable key are public.** They're made for that, and the tables stay shut.
- **The "update" ping can be heard by anyone with the code.** It carries no data.
- **Losing a session.** They last hours, and starting a new one takes seconds (guess).
- **The tests.** Their services, names and songs are all made up.

## Safe to change without asking first

Still on a branch, and the merge still needs Van's yes.

- Wording, colours, spacing and layout, apart from `/privacy`, `/terms` and the Spotify logo and links, which follow Spotify's rules.
- Tests, notes and comments.
- Tidying code that behaves the same afterwards.

## Always needs Van's yes

- Every merge.
- Running anything on the live database: a migration, a fix by hand, or deleting data. That's a separate yes from the merge. Leave tables that aren't in `supabase/migrations/` alone.
- Changing how people log in, who counts as the host, or what a guest may do.
- What Jukevibe asks Spotify for permission to do (`SCOPES`).
- What we store about people, how long we keep it, or what `/privacy` and `/terms` say.
- Keys and settings in Vercel, Supabase, Spotify or Google.
- A new paid service, or a new package (guess).
- Loosening a limit or a check.
