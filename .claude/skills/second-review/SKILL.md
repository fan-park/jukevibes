---
name: second-review
description: Has a second Claude, one that didn't write the change, look for real problems in it before Van sees it. Use after steps 1 to 4 of the verify checklist, before asking Van to approve any change to this repo, or when he asks for a review.
---

# Get a second review

A fresh Claude reads the change. You wrote it, so you can't be the reviewer. Three rounds at most.

First do steps 1 to 4 of the `verify` checklist, then commit everything, because the reviewer only sees commits. If those steps made you change something, redo them on that commit, `npm test` included. After this review, go on to the next step there.

## Each round

1. **Start the reviewer.** Run the built-in `code-review` skill, which starts a separate Claude. Give it `medium` and then this, filled in:

   > Review only `git diff <from>...<to>` in `<folder of this repo>`. First read `CLAUDE.md` and `docs/SECURITY.md` there. Report a broken rule or a broken promise from either as a finding, with the file and line. Look hardest at keys and logins, what a guest can do that only the host should, two people pressing at once, and whether it works for both Spotify and YouTube. Report only real problems this change causes, and say what goes wrong for whom. Read only: don't edit, push or comment, don't open the live site or database, and don't start the app.

   In round 1, `<from>` is the branch this will merge into, usually `origin/main` (fetch it first), and `<to>` is your branch. If the skill isn't there, start a new agent with the same words. Add no hints about the change, and nothing on why you think it's fine.

2. **Check each finding yourself,** in the code or with a test. Reviewers get things wrong too, and sometimes make a small risk sound big. Fix what's real. For anything you skip, write one line on why.

   This repo is public, so keep the details of a security problem out of commits, pull requests and issues. If the problem is already live, don't commit or push anything about it. Tell Van privately first. If a key or password got into a commit, tell him at once, and don't push until it's out of every commit on the branch. Deleting it in a new commit isn't enough. If it was already pushed, it has to be replaced.

3. **If you fixed something,** run `npm test` and commit. Then redo any other `verify` step the fix touches, on the fixed version. If that's a preview, push and wait until it shows the new commit.

4. **Go again only if you fixed something important.** Use a new reviewer and show it only the fixes: `<from>` is the last commit that was reviewed. Add this, filled in:

   > These were meant to be fixed: <each kind of problem, in a few words>. Check that each fix works. If one missed another place, name the kind of problem once and list the places. These were left alone on purpose, so don't raise them again: <each one, in a few words>.

## When to stop

- **A clean pass:** nothing important is left. Small points ("nit") don't need another round, fixed or not.
- **After round 3,** whatever is left. Never start a fourth.
- **When the fix is growing bigger than the change.** Stop there and tell Van.

## What to tell Van

In a few plain lines, with the changes:

- anything important that's still open, first
- how many rounds it took, and what was found and fixed
- what you skipped, and why
- any fix that no reviewer has seen, such as one made after round 3
- anything this change touches on the "Always needs Van's yes" list in `docs/SECURITY.md`

Say what you ran and what it showed, never "should work".

**The reviewer's pass is not a yes.** Only Van approves a merge, and neither you nor the reviewer may work around that list.
