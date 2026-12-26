/**
 * The referee. It watches a party and notes every time one of these rules is broken. It works from what
 * really happened (the speaker, the presses, the rows in the database) and never asks the engine.
 *
 * Where each rule comes from:
 *  - README, "How it works": the top request is added about 25 seconds before the end, and with no
 *    requests the room's top genre picks. Songs voted below zero are passed over.
 *  - CLAUDE.md: only one song is queued at a time.
 *  - Pull request 2: a skip plays the room's pick, not the host's playlist.
 *  - Pull request 6 and comments in engine.ts: a late press doesn't skip the song that just started,
 *    and a skip that didn't happen isn't reported as one.
 */
import { inside } from "../support/supabase.mjs";

const SECOND = 1000;

/** Rules. `choice: true` means the code doesn't settle whether this is wrong, so it's only counted. */
export const RULES = {
  "plays twice": "One request was sent to the speaker more than once.",
  "two queued": "A second song went into Spotify's queue while the first was still waiting there.",
  "lost request": "A request left the list but never played.",
  "wrong song skipped": "Someone pressed skip for one song, and the next song was skipped.",
  "skipped by nobody": "A song was skipped although nobody pressed skip while it was on.",
  "skip did nothing": "The app said the skip worked, but the song kept playing.",
  "skip to playlist": "A skip played the host's own playlist while a request was waiting.",
  "playlist took over": "A song ended and the host's own playlist came on while a request was waiting.",
  "not the top song": "The song that was picked wasn't at the top of the list.",
  "wrong song on screen": "Phones showed another song than the one playing for more than 20 seconds.",
  "silence": "Nothing played for more than 20 seconds while songs were waiting (YouTube).",
  "removed but plays": "The host was told a song was removed, and it played anyway.",
  "server error": "The server logged an error that no pretend fault explains.",
  "genre ran dry": { choice: true, text: "People had picked a genre and nothing was waiting, but no genre song came." },
  "enough votes, no skip": { choice: true, text: "The screen showed enough skip votes for 15 seconds, but the song kept playing." },
  "same song again": { choice: true, text: "The same song played twice in a row, because someone asked for it again." },
};

export class Referee {
  broken = [];
  plays = [];
  presses = 0;
  #queued = [];
  #asked = [];
  #pressed = [];
  #tops = [];
  #removed = new Set();
  #trouble = -Infinity;
  #paused = false;
  #since = {};
  #flagged = new Set();

  constructor() {
    this.hear = (e) => {
      this.now = e.t;
      this[e.kind]?.(e);
      this.#watch();
    };
  }
  #break(rule, detail) {
    this.broken.push({ rule, minute: +((this.now - this.began) / 60_000).toFixed(2), detail });
  }
  /** Notes something once, when it has been going on for longer than `ms`. */
  #lasting(rule, going, ms, key, detail) {
    if (!going) return void delete this.#since[rule];
    this.#since[rule] ??= this.now;
    if (this.now - this.#since[rule] <= ms || this.#flagged.has(`${rule} ${key}`)) return;
    this.#flagged.add(`${rule} ${key}`);
    this.#break(rule, detail());
  }

  get #room() { return inside.rows("rooms").find((r) => r.id === this.roomId); }
  get #requests() { return inside.rows("requests").filter((r) => r.room_id === this.roomId); }

  start({ what, room }) {
    this.what = what;
    this.roomId = room;
    this.began = this.now;
  }

  /* ---------- the list ---------- */

  /** The rule from the README, worked out separately from engine.ts. */
  #list() {
    const all = this.#requests;
    const hadOne = new Set(all.filter((r) => r.guest_id && ["queued", "played"].includes(r.status)).map((r) => r.guest_id));
    const votes = inside.rows("votes");
    return all
      .filter((r) => r.status === "pending")
      .map((r) => {
        const net = votes.reduce((sum, v) => (v.request_id === r.id ? sum + v.value : sum), 0);
        const waited = (this.now - Date.parse(r.created_at)) / 60_000;
        return { r, net, points: net + (r.guest_id && !hadOne.has(r.guest_id) ? 0.5 : 0) + Math.min(waited / 20, 1) };
      })
      .filter((x) => x.net >= 0)
      .sort((a, b) => b.points - a.points || (a.r.created_at < b.r.created_at ? -1 : 1));
  }

  write({ table, rows, before }) {
    if (table === "requests" && before) {
      for (const [i, r] of rows.entries()) {
        const picked = before[i].status === "pending" && ["queued", "played"].includes(r.status);
        // It takes the app a moment to pick, so anything that was on top in the last 5 seconds is fine.
        const tops = this.#tops.filter((t) => t.until >= this.now - 5 * SECOND);
        if (picked && r.source === "guest" && tops.length && !tops.some((t) => t.id === r.id)) {
          this.#break("not the top song", `${r.track_id} was picked, but the top was ${tops.map((t) => t.song).join(" or ")}`);
        }
        if (picked && this.#removed.has(r.id)) this.#break("removed but plays", r.track_id);
      }
    }
    if (["requests", "votes", "rooms", "guests"].includes(table)) this.#updateWaiting();
  }
  #updateWaiting() {
    const room = this.#room;
    if (!room) return;
    const [top] = this.#list();
    const last = this.#tops.at(-1);
    if (last) last.until = this.now;
    if (last?.id !== top?.r.id) this.#tops.push({ id: top?.r.id, song: top?.r.track_id ?? "nothing", until: this.now });
    const genre = inside.rows("guests").some((g) => g.room_id === this.roomId && g.genre_vote);
    this.waitingSince = room.voting_open && top ? this.waitingSince ?? this.now : null;
    this.genreSince = room.voting_open && genre ? this.genreSince ?? this.now : null;
  }

  /* ---------- the speaker ---------- */

  play({ play }) {
    const before = this.plays.at(-1);
    this.plays.push(play);
    if (play.by === "app" && before?.id === play.id && before.by === "app") this.#break("same song again", play.id);
    if (play.by !== "playlist" || !before) return;
    const quiet = this.now - this.#trouble > 40 * SECOND;
    const enoughTime = (since, s) => since && this.now - since > s * SECOND;
    if (before.why === "ended" && quiet) {
      if (enoughTime(this.waitingSince, 35)) this.#break("playlist took over", `${play.id} came on after ${before.id}`);
      else if (enoughTime(this.genreSince, 35)) this.#break("genre ran dry", `${play.id} came on after ${before.id}`);
    }
    if (before.why === "skipped" && quiet && enoughTime(this.waitingSince, 4)) this.#break("skip to playlist", `${play.id} came on after ${before.id}`);
  }
  pause() { this.#paused = true; this.#trouble = this.now; }
  resume() { this.#paused = false; this.#trouble = this.now; }
  "host in spotify"() { this.#trouble = this.now; }
  "spotify failed"() { this.#trouble = this.now; }

  queue({ id, waiting }) {
    this.#queued.push(id);
    if (waiting.length) this.#break("two queued", `${id} joined ${waiting.join(", ")}`);
  }
  "page told"({ id, same }) { if (id && !same) this.#queued.push(id); }

  /* ---------- skips and buttons ---------- */

  press({ press }) {
    this.presses++;
    this.#pressed.push(press);
  }
  skip({ play, press }) {
    if (play && play.id !== press.song) this.#break("wrong song skipped", `${press.by} pressed for ${press.song}, but ${play.id} (from ${play.by === "app" ? "the room" : "the playlist"}) was cut off`);
  }
  answered({ press, answer }) {
    if (answer.status === 502) this.#asked.forEach((p) => p.play === press.play && (p.check = null)); // they were told
    const said = answer.status === 200 && (press.how === "host" || answer.skipped);
    if (said) this.#asked.push(press);
    if (said && press.play && press.play.id === press.song) press.check = this.now + 12 * SECOND;
  }
  "page asks"({ why, busy, play }) {
    if (why !== "skip" || busy || !play) return;
    const wanted = this.#pressed.some((p) => p.song === play.id && p.t > play.from - 10 * SECOND); // or while it was loading
    if (!wanted) this.#break("skipped by nobody", `${play.id} was cut off after ${Math.round((this.now - play.from) / SECOND)} seconds`);
  }
  removed({ id, song }) {
    const row = this.#requests.find((r) => r.id === id);
    if (row?.status === "pending" || row?.status === "removed") this.#removed.add(id);
    else if (row) this.#break("removed but plays", song);
  }

  /* ---------- things that go on for a while ---------- */

  #watch() {
    const room = this.#room;
    if (!room || !this.what) return;
    const play = this.plays.at(-1);
    const on = play && !play.end ? play : null;
    if (on?.why === undefined && on) {
      const calm = !this.#paused && this.now - this.#trouble > 10 * SECOND;
      this.#lasting("wrong song on screen", calm && room.now_playing?.id !== on.id, 20 * SECOND, on.n,
        () => `phones said ${room.now_playing?.id ?? "nothing"}, but ${on.id} was playing`);
      const votes = inside.rows("skip_votes").filter((v) => v.room_id === room.id && v.track_id === on.id);
      const active = inside.rows("guests").filter((g) => g.room_id === room.id && this.now - Date.parse(g.last_seen_at) < 120 * SECOND).length;
      const needed = Math.max(1, Math.ceil(Math.max(active, 1) * room.skip_ratio));
      this.#lasting("enough votes, no skip", calm && votes.length >= needed, 15 * SECOND, on.n, () => `${votes.length} of ${needed} votes for ${on.id}`);
    }
    this.#asked = this.#asked.filter((p) => {
      if (!p.check || this.now < p.check) return this.now - p.t < 60 * SECOND;
      if (!p.play.end && !this.#paused) this.#break("skip did nothing", `${p.by} pressed for ${p.song}`);
      p.check = null;
      return this.now - p.t < 60 * SECOND;
    });
    if (this.what.provider === "youtube") {
      const wanted = this.waitingSince ?? null;
      this.#lasting("silence", !on && !!wanted && this.now - this.began > 40 * SECOND, 20 * SECOND, this.plays.length, () => `after ${play?.id ?? "the start"}`);
      this.#lasting("genre ran dry", !on && !wanted && !!this.genreSince && this.plays.length > 0, 20 * SECOND, this.plays.length, () => `after ${play?.id}`);
    }
  }

  end({ errors }) {
    for (const e of new Set(errors)) this.#break("server error", e);
    const count = (list, id) => list.filter((x) => x === id).length;
    const rows = this.#requests;
    for (const id of new Set(this.#queued)) {
      const requests = rows.filter((r) => r.track_id === id && r.status !== "removed").length;
      if (count(this.#queued, id) > requests) this.#break("plays twice", `${id}: ${count(this.#queued, id)} times for ${requests} request${requests === 1 ? "" : "s"}`);
    }
    const room = this.#room;
    for (const r of rows) {
      const old = r.queued_at && this.now - Date.parse(r.queued_at) > 60 * SECOND;
      if (r.status === "queued" && old && room.locked_request_id !== r.id) this.#break("lost request", `${r.track_id} was taken off the list and forgotten`);
    }
    // Songs from the last seconds may still be on their way to the speaker.
    const done = rows.filter((r) => r.status === "played" && this.now - Date.parse(r.played_at) > 20 * SECOND);
    for (const id of new Set(done.map((r) => r.track_id))) {
      const marked = done.filter((r) => r.track_id === id).length;
      if (count(this.#queued, id) < marked) this.#break("lost request", `${id} was marked as played but was never sent to the speaker`);
    }
  }
}
