---
name: verify
description: Checks a Jukevibe change before a merge. Use after any change to this repo and before asking Van to approve it, or when asked to test, check or verify Jukevibe.
---

# Verify a Jukevibe change

Work down the list and report each step as passed, failed or not checked. Never call something checked if you didn't see it work.

## 1. Run the tests

```bash
npm test
```

It needs Node 22.15 or newer and nothing installed. The tests use a pretend Spotify, YouTube and database, so they can't touch a real session.

- Fixing a bug? Write the test first and see it fail, then fix it and see it pass.
- Never change or remove a test just to get a pass. If the app is meant to behave differently now, say so in the report.

## 2. Build it

`npm install`, then `npm run build`, which also checks the types. Or push the branch and check that Vercel's preview build passes.

## 3. Click through it

Do this for any change to a page or a route. Pull request previews can't reach the database, so a session only works on your own computer with `.env.local`, or on the live site after a merge. **Both use the live database.** Use one short YouTube session, and end it afterwards.

1. Home page: **Start a session**, choose YouTube, and check that the host page opens with its code.
2. Join from a second browser window with that code. Check that both people show up.
3. As the guest, search for a song and add it. Add a second one as the host.
4. Vote up and down. Check that both screens show the same order and the same counts.
5. **Start the music**. Check that the top song plays, then press **Skip now** and check that the next one starts.
6. Vote to skip as the guest. Press again and check that the vote comes back off.
7. Change a setting as the host. Check that it reaches the guest's screen.
8. End the session. Check that both screens say so.

Look at every page you changed at phone width (about 390 px) and on a desktop. YouTube may refuse to play in an automated browser. If so, report steps 5 and 6 as not checked.

## 4. Leave the real drive to Van

These need his phone and his Spotify Premium, so list the ones the change could affect:

- Skip early in a song, by the host and by a guest vote: the top request plays, not his own playlist.
- Skip with Spotify asleep: it says Spotify didn't skip. Wake Spotify and press again: it skips.
- Let a song run out: the top request plays next, with the phone locked.
- Log in with Spotify and start a second session: the first one ends.

## 5. Report

Give the result of each step, what wasn't checked, and the changes themselves. Before you report, run the `second-review` skill, unless it has already finished for this change (its own fixes don't count as new changes), and add what it found. Security details go to Van privately, never in the pull request. Then ask Van whether to merge.
