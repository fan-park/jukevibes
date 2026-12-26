/**
 * One pretend party: people with phones, a host, and a Spotify or YouTube that plays songs in real
 * length. They press the app's real buttons (its API routes). The same seed gives the same party.
 *
 * Nothing in here judges the app. It tells the referee (rules.mjs) what happened, and that decides.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { GENRES } from "@/lib/shared";
import { db } from "@/lib/server";
import * as callbackRoute from "@/app/api/auth/callback/route";
import * as cronRoute from "@/app/api/cron/tick/route";
import * as createRoute from "@/app/api/rooms/create/route";
import * as advanceRoute from "@/app/api/rooms/[code]/advance/route";
import * as genreRoute from "@/app/api/rooms/[code]/genre/route";
import * as hostRoute from "@/app/api/rooms/[code]/host/route";
import * as joinRoute from "@/app/api/rooms/[code]/join/route";
import * as playerRoute from "@/app/api/rooms/[code]/player/route";
import * as requestsRoute from "@/app/api/rooms/[code]/requests/route";
import * as skipRoute from "@/app/api/rooms/[code]/skip/route";
import * as stateRoute from "@/app/api/rooms/[code]/state/route";
import * as voteRoute from "@/app/api/rooms/[code]/vote/route";
import { withCookies } from "../support/next-headers.mjs";
import { problems } from "../support/problems.mjs";
import { inside } from "../support/supabase.mjs";
import { Random, clock, usePretendTime } from "./clock.mjs";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Who pressed what, carried along with the request so we know which press caused a skip. */
const cause = new AsyncLocalStorage();

let party = null;
usePretendTime({ random: () => party.appRandom, databaseDelay: () => party.databaseDelay() });
globalThis.fetch = (input, init) => party.answer(new URL(input), init);

const code = (prefix, n) => `${prefix}${String(n).padStart(11 - prefix.length, "0")}`;
const lengths = new Map();
/** Songs last between 1:50 and 3:50, and a song always has the same length. */
function lengthOf(id) {
  if (!lengths.has(id)) lengths.set(id, Math.round(new Random(`length ${id}`).between(110, 230)) * SECOND);
  return lengths.get(id);
}

/** Picks what kind of party this is. Every number here is a guess at real life, not a measurement. */
function plan(seed, wanted) {
  const r = new Random(`plan ${seed}`);
  const mode = r.chance(0.5) ? "car" : "party";
  return {
    seed,
    provider: r.chance(0.6) ? "spotify" : "youtube",
    mode,
    guests: mode === "car" ? r.whole(1, 4) : r.whole(4, 14),
    minutes: r.whole(25, 45),
    /** Live updates connected. Without them, phones ask every 3 seconds. */
    live: r.chance(0.85),
    /** Phones on a bad signal: slower, and some requests never arrive. */
    badSignal: r.chance(0.25),
    /** The host also presses buttons in Spotify itself: next, pause, another song. */
    hostUsesSpotify: r.chance(0.3),
    /** Now and then Spotify answers one call with an error. */
    spotifyHiccups: r.chance(0.2),
    /** For a moment after a change, Spotify still answers with the song before. */
    spotifyLags: r.chance(0.3),
    ...wanted,
  };
}

class Party {
  over = false;
  people = [];
  /** What is really coming out of the speaker. */
  play = null;
  plays = 0;
  paused = false;
  asleep = false;
  queue = [];

  constructor(what, tell) {
    this.what = what;
    this.tell = (kind, more) => this.over || tell({ t: clock.now(), kind, ...more });
    this.appRandom = new Random(`app ${what.seed}`);
    this.delays = new Random(`delays ${what.seed}`);
    this.world = new Random(`world ${what.seed}`);
    const r = this.world;
    // A few of the host's own songs are ones the guests like too.
    this.playlist = Array.from({ length: 40 }, (_, i) => (r.chance(0.1) ? code("Wanted", r.whole(1, 30)) : code("HostList", i + 1)));
  }

  /* ---------- how long things take ---------- */

  databaseDelay() {
    const r = this.delays;
    return r.chance(0.01) ? r.between(80, 600) : r.between(2, 12);
  }
  spotifyDelay() {
    const r = this.delays;
    return r.chance(0.03) ? r.between(500, 2500) : r.between(50, 250);
  }
  phoneDelay() {
    const r = this.delays;
    if (this.what.badSignal) return r.chance(0.1) ? r.between(800, 5000) : r.between(80, 500);
    return r.chance(0.02) ? r.between(300, 1500) : r.between(20, 120);
  }

  /* ---------- the speaker ---------- */

  start(id, by) {
    if (this.play) this.stop("replaced");
    this.paused = false;
    this.play = { n: ++this.plays, id, by, length: lengthOf(id), from: clock.now(), before: 0 };
    this.tell("play", { play: this.play });
    this.#armEnd();
  }
  position() {
    const p = this.play;
    return p ? Math.min(p.length, p.before + (this.paused ? 0 : clock.now() - p.from)) : 0;
  }
  #armEnd() {
    clock.cancel(this.ending);
    if (this.play && !this.paused && !this.over) {
      this.ending = clock.after(this.play.length - this.play.before, () => {
        this.stop("ended");
        this.onEnd();
      });
    }
  }
  stop(why) {
    clock.cancel(this.ending);
    if (!this.play) return;
    const play = this.play;
    if (this.what.spotifyLags) this.lag = { play, position: this.position(), until: clock.now() + this.world.between(100, 1500) };
    Object.assign(play, { end: clock.now(), why });
    this.play = null;
    this.tell("stop", { play });
  }
  pause(on) {
    if (!this.play || this.paused === on) return;
    this.play.before = this.position();
    this.play.from = clock.now();
    this.paused = on;
    this.tell(on ? "pause" : "resume");
    this.#armEnd();
  }
  onEnd() {
    if (this.what.provider === "spotify") this.next();
    else this.people[0].page.advance("ended");
  }
  /** The host drags the song forwards or backwards. */
  seek(ms) {
    if (!this.play) return;
    this.play.before = ms;
    this.play.from = clock.now();
    this.#armEnd();
  }
  /** Spotify's own "next": songs added to its queue first, then the host's playlist. */
  next() {
    const queued = this.queue.shift();
    if (queued) this.start(queued.id, queued.by);
    else {
      this.start(this.playlist[0], "playlist");
      this.playlist.push(this.playlist.shift());
    }
  }

  /* ---------- the outside services ---------- */

  async answer(url, init) {
    await clock.sleep(this.spotifyDelay() / 2);
    const res = url.hostname.endsWith("spotify.com") ? this.#spotify(url, init) : this.#youtube(url);
    await clock.sleep(this.spotifyDelay() / 2);
    return res;
  }
  #track(id) {
    return { id, uri: `spotify:track:${id}`, name: id, artists: [{ name: "Someone" }], album: { images: [] }, duration_ms: lengthOf(id) };
  }
  #spotify(url, init) {
    const path = url.pathname.replace("/v1", "");
    if (url.hostname === "accounts.spotify.com") return Response.json({ access_token: "a", refresh_token: "r", expires_in: 36_000 });
    if (path === "/me") return Response.json({ id: `host ${this.what.seed}`, display_name: "Host" });
    if (path.startsWith("/tracks/")) return Response.json(this.#track(path.slice(8)));
    if (this.what.spotifyHiccups && this.world.chance(0.02)) {
      this.tell("spotify failed", { path, method: init?.method });
      return new Response("pretend hiccup", { status: 502 });
    }
    if (path === "/search") {
      const genre = /^genre:"(.+)"$/.exec(url.searchParams.get("q"))[1].replace(/\W/g, "");
      const first = Number(url.searchParams.get("offset"));
      return Response.json({ tracks: { items: Array.from({ length: 10 }, (_, i) => this.#track(`Genre${genre}${first + i}`)) } });
    }
    if (path === "/me/player/currently-playing") {
      if (!this.play || this.asleep) return new Response(null, { status: 204 });
      const old = this.lag?.until > clock.now() ? this.lag : null;
      return Response.json({
        item: this.#track((old?.play ?? this.play).id), currently_playing_type: "track",
        progress_ms: Math.round(old?.position ?? this.position()), is_playing: !this.paused,
      });
    }
    if (this.asleep) {
      this.tell("spotify failed", { path, method: init?.method });
      return new Response("pretend NO_ACTIVE_DEVICE", { status: 404 });
    }
    if (path === "/me/player/queue") {
      const id = url.searchParams.get("uri").split(":")[2];
      this.tell("queue", { id, waiting: this.queue.filter((q) => q.by === "app").map((q) => q.id) });
      this.queue.push({ id, by: "app" });
      return new Response(null, { status: 204 });
    }
    if (path === "/me/player/next") {
      const play = this.play;
      this.tell("skip", { play, press: cause.getStore() });
      if (play) this.stop("skipped");
      this.next();
      return new Response(null, { status: 204 });
    }
    throw new Error(`The app called ${url}, which the pretend party doesn't stand in for.`);
  }
  #youtube(url) {
    const video = (id) => ({
      id, snippet: { title: id, channelTitle: "Someone", liveBroadcastContent: "none" },
      contentDetails: { duration: `PT${lengthOf(id) / SECOND}S` }, status: { embeddable: true, privacyStatus: "public" },
    });
    if (url.pathname.endsWith("/videos")) return Response.json({ items: url.searchParams.get("id").split(",").map(video) });
    const genre = url.searchParams.get("q").replace(" music", "").replace(/\W/g, "");
    return Response.json({ items: Array.from({ length: 10 }, (_, i) => ({ id: { videoId: `Genre${genre}${i}` } })) });
  }

  /* ---------- the database's jobs ---------- */

  /** Live updates: the same changes that send a ping in supabase/migrations. */
  pingAfter(table, action, rows, before) {
    const differs = (columns) => before?.some((b, i) => columns.some((c) => b[c] !== rows[i][c]));
    const rooms = ["locked_request_id", "last_skipped_track_id", "voting_open", "locked", "ended_at", "name", "mode", "skip_ratio", "max_pending_per_guest", "data_saver"];
    const song = (r) => `${r.now_playing?.id} ${r.now_playing?.is_playing}`;
    const pings =
      ["votes", "requests"].includes(table) ||
      (["skip_votes", "guests"].includes(table) && action !== "update") ||
      (table === "guests" && differs(["nickname", "genre_vote"])) ||
      (table === "rooms" && action === "update" && (differs(rooms) || before.some((b, i) => song(b) !== song(rows[i]))));
    if (!pings || !this.what.live || this.over) return;
    clock.after(this.delays.between(30, 200), () => this.people.forEach((p) => p.pinged()));
  }

  async callEvery5Seconds() {
    for (let n = 0; !this.over; n++) {
      const nonce = n.toString(16).padStart(48, "0");
      db().from("cron_nonces").insert({ nonce }).then(async () => {
        await clock.sleep(this.delays.between(20, 150));
        const headers = { authorization: `Bearer ${nonce}` };
        await cronRoute.POST(new Request("http://127.0.0.1:3000", { method: "POST", headers }));
      });
      await clock.sleep(5 * SECOND);
    }
  }
}

/** Someone with a phone. They only know what their screen last showed them. */
class Person {
  jar = {};
  screen = null;
  visible = true;
  left = false;
  lastSong = null;

  constructor(name, isHost) {
    this.name = name;
    this.isHost = isHost;
    this.random = new Random(`${name} ${party.what.seed}`);
    this.picky = this.random.between(0.02, 0.35);
    party.people.push(this);
  }

  async send(route, method, body, press) {
    const lost = () => party.what.badSignal && party.delays.chance(0.015);
    await clock.sleep(party.phoneDelay());
    if (lost()) throw new Error("no signal");
    const req = new Request("http://127.0.0.1:3000", { method, body: body && JSON.stringify(body) });
    const params = Promise.resolve({ code: party.code });
    const res = await cause.run(press, () => withCookies(this.jar, () => route[method](req, { params })));
    const answer = { status: res.status, ...(await res.json()) };
    await clock.sleep(party.phoneDelay());
    if (lost()) throw new Error("no signal");
    return answer;
  }

  async refresh() {
    let answer;
    try {
      answer = await this.send(stateRoute, "GET");
    } catch {
      return;
    }
    if (answer.status !== 200) return void (this.left ||= answer.status === 401);
    this.screen = answer; // like the app: whichever answer arrives last is shown
    this.sawScreen();
    this.page?.react();
  }

  /** A button in the app: send it, then load the session again. */
  async act(route, body, press) {
    try {
      const answer = await this.send(route, "POST", body, press);
      if (press) party.tell("answered", { press, answer });
      if (answer.status === 200) await this.refresh();
      return answer;
    } catch {
      return { status: 0 };
    }
  }

  pinged() {
    if (this.waiting || this.left || !this.visible) return;
    this.waiting = true;
    clock.after(250, () => {
      this.waiting = false;
      this.refresh();
    });
  }

  async keepUpToDate() {
    this.refresh();
    while (!party.over && !this.left) {
      await clock.sleep(party.what.live ? 30 * SECOND : 3 * SECOND);
      if (this.visible && !party.over && !this.left) this.refresh();
    }
  }

  async lookAwayNowAndThen() {
    if (this.page) return; // a YouTube host's screen is the speaker, so it stays on
    while (!party.over && !this.left) {
      await clock.sleep(this.random.every(4 * MINUTE));
      this.visible = false;
      await clock.sleep(this.random.every(2 * MINUTE));
      this.visible = true;
      this.refresh();
    }
  }

  sawScreen() {
    const song = this.screen.now_playing?.id;
    if (song === this.lastSong) return;
    this.lastSong = song;
    if (!song || party.over || !this.random.chance(this.picky)) return;
    const wait = this.random.between(1, this.random.chance(0.5) ? 30 : 200) * SECOND;
    clock.after(wait, () => this.pressSkip(song));
  }

  pressSkip(song) {
    const now = this.screen.now_playing;
    if (party.over || this.left || !this.visible || now?.id !== song || this.screen.skip.mine) return;
    const press = { by: this.name, how: this.isHost && this.random.chance(0.6) ? "host" : "vote", song, t: clock.now(), play: party.play };
    const send = () => (press.how === "host" ? this.act(hostRoute, { action: "skip", trackId: song }, press) : this.act(skipRoute, { trackId: song }, press));
    party.tell("press", { press });
    send();
    if (press.how === "host" && this.random.chance(0.1)) clock.after(this.random.between(80, 400), send); // a double tap
  }

  /** Things people do at a party, one every now and then. */
  async join_in() {
    const r = this.random;
    while (!party.over && !this.left) {
      await clock.sleep(r.every(this.isHost ? 40 * SECOND : 30 * SECOND));
      const s = this.screen;
      if (party.over || this.left || !this.visible || !s || s.room.ended) continue;
      const what = r.next();
      if (what < 0.38) {
        // Everyone likes the same few songs. Now and then someone wants the one that's on again.
        const again = r.chance(0.03) && s.now_playing;
        const trackId = again && /^\w{11}$/.test(again.id) ? again.id : code("Wanted", 1 + Math.floor(30 * r.next() ** 1.7));
        party.tell("request", { by: this.name, id: trackId });
        this.act(requestsRoute, { trackId });
      } else if (what < 0.9) {
        if (!s.queue.length) continue;
        const song = r.pick(s.queue);
        const value = r.chance(0.68) ? 1 : -1;
        this.act(voteRoute, { requestId: song.id, value: song.my_vote === value ? 0 : value });
      } else if (what < 0.95) {
        this.act(genreRoute, { genre: r.chance(0.2) ? null : r.pick(GENRES.slice(0, 4)) });
      } else if (this.isHost) await this.hostThings(s);
      else if (r.chance(0.12)) {
        this.left = true; // gone home
        party.tell("left", { by: this.name });
      }
    }
  }

  async hostThings(s) {
    const r = this.random;
    const what = r.next();
    if (what < 0.45 && s.queue.length) {
      const song = r.pick(s.queue);
      const answer = await this.act(hostRoute, { action: "remove", requestId: song.id });
      if (answer.status === 200) party.tell("removed", { id: song.id, song: song.track_id });
    } else if (what < 0.65) {
      await this.act(hostRoute, { action: "settings", voting_open: false });
      clock.after(r.between(20, 120) * SECOND, async () => {
        while (!party.over && (await this.act(hostRoute, { action: "settings", voting_open: true })).status !== 200);
      });
    } else if (what < 0.9) await this.act(hostRoute, { action: "settings", skip_ratio: r.pick([0.25, 0.5, 0.75, 1]) });
    else {
      const guest = s.guests.find((g) => !g.is_host);
      if (guest && r.chance(0.3)) await this.act(hostRoute, { action: "kick", guestId: guest.id });
    }
  }

  /** The host picking up their phone and pressing things in Spotify itself. */
  async useSpotify() {
    const r = this.random;
    while (!party.over) {
      await clock.sleep(r.every(7 * MINUTE));
      if (party.over) return;
      const what = r.next();
      party.tell("host in spotify");
      if (what < 0.35) {
        party.stop("host pressed next");
        party.next();
      } else if (what < 0.65) {
        party.pause(true);
        const nap = r.between(5, 240) * SECOND;
        if (nap > MINUTE) clock.after(MINUTE, () => (party.asleep = party.paused));
        clock.after(nap, () => {
          party.asleep = false;
          party.pause(false);
        });
      } else if (what < 0.75) party.start(r.pick(party.playlist), "host");
      else if (what < 0.85) party.seek(party.play ? r.next() * party.play.length : 0);
      else party.queue.push({ id: r.pick(party.playlist), by: "host" });
    }
  }
}

/** The host's YouTube page. This follows src/components/YouTubeHost.tsx step by step: keep them the same. */
class YouTubePage {
  current = null;
  busy = false;
  idle = true;
  lastIdleTry = 0;
  started = false;

  constructor(host) {
    this.host = host;
    clock.after(host.random.between(3, 20) * SECOND, () => this.begin());
    this.report();
  }
  begin() {
    this.started = true;
    const np = this.host.screen?.now_playing;
    if (np) this.load(np.id, "resume");
    else {
      this.lastIdleTry = clock.now();
      this.advance("start");
    }
  }
  load(id, why) {
    this.current = id;
    this.idle = false;
    party.stop(why);
    party.loading = clock.after(party.delays.between(300, 1500), () => {
      if (party.over) return;
      if (new Random(`blocked ${id}`).chance(0.03)) return void this.advance("can't play");
      party.start(id, "app");
    });
  }
  async advance(why) {
    party.tell("page asks", { why, busy: this.busy, play: party.play, song: this.current });
    if (this.busy) return;
    this.busy = true;
    clock.cancel(this.retry);
    let tryAgain = true;
    try {
      const { status, track, moved } = await this.host.send(advanceRoute, "POST", { after: this.current });
      tryAgain = status >= 500;
      if (status !== 200) throw new Error("advance failed");
      const same = !moved && track?.id === this.current;
      if (!same) clock.cancel(party.loading);
      party.tell("page told", { why, id: track?.id ?? null, same });
      if (track) {
        if (!same) this.load(track.id, why);
      } else {
        this.current = null;
        this.idle = true;
        party.stop(why);
      }
    } catch {
      party.tell("page failed", { why });
      if (tryAgain) this.retry = clock.after(3 * SECOND, () => party.over || this.advance(why));
    } finally {
      this.busy = false;
      this.host.refresh();
    }
  }
  async report() {
    while (!party.over) {
      await clock.sleep(3 * SECOND);
      if (!this.current || party.over) continue;
      const positionMs = party.play ? party.position() : lengthOf(this.current);
      const body = { videoId: this.current, positionMs, durationMs: lengthOf(this.current), playing: !!party.play };
      this.host.send(playerRoute, "POST", body).catch(() => {});
    }
  }
  react() {
    const { room, now_playing, queue, up_next, genres } = this.host.screen;
    if (!this.started || party.over) return;
    if (room.skip_signal && this.current && now_playing?.id === this.current) return void this.advance("skip");
    const something = queue.length > 0 || !!up_next || genres.length > 0;
    clock.cancel(this.tryIdle);
    if (!this.idle || !something) return;
    this.tryIdle = clock.after(this.lastIdleTry + 10 * SECOND - clock.now(), () => {
      if (party.over || !this.idle) return;
      this.lastIdleTry = clock.now();
      this.advance("idle");
    });
  }
}

/** Plays one party from start to end. `tell` hears everything that happens. */
export async function playParty(seed, tell, wanted) {
  clock.nextDay();
  problems.logged = [];
  const what = plan(seed, wanted);
  party = new Party(what, tell);
  const { provider, mode } = what;

  inside.onWrite = (table, action, rows, before) => {
    party.tell("write", { table, action, rows, before });
    party.pingAfter(table, action, rows, before);
  };
  const host = new Person("Host", true);
  if (provider === "spotify") host.jar.jv_oauth = `x.${mode}`;
  const going = (async () => {
    const res = await withCookies(host.jar, () =>
      provider === "spotify"
        ? callbackRoute.GET(new Request("http://127.0.0.1:3000/api/auth/callback?code=c&state=x"))
        : createRoute.GET(new Request(`http://127.0.0.1:3000/api/rooms/create?mode=${mode}&name=Host`)),
    );
    party.code = /\/host\/(\w+)$/.exec(res.headers.get("location"))[1];
    party.tell("start", { what, room: inside.rows("rooms").find((r) => r.code === party.code).id });
    if (provider === "spotify") {
      party.next();
      if (what.hostUsesSpotify) host.useSpotify();
    } else host.page = new YouTubePage(host);
    party.callEvery5Seconds();
    host.keepUpToDate();
    host.lookAwayNowAndThen();
    host.join_in();
    for (let i = 1; i <= what.guests; i++) {
      const guest = new Person(`Guest ${i}`, false);
      // Most come at the start, some later.
      clock.after(guest.random.every(guest.random.chance(0.7) ? 30 * SECOND : 10 * MINUTE), async () => {
        while (!party.over && (await guest.send(joinRoute, "POST", { nickname: guest.name }).catch(() => ({}))).status !== 200);
        guest.keepUpToDate();
        guest.lookAwayNowAndThen();
        guest.join_in();
      });
    }
  })();
  const end = clock.now() + what.minutes * MINUTE;
  await clock.run(end);
  await going;
  party.tell("end", { errors: problems.logged.filter((p) => !/pretend|failed: (502|404)$/.test(p)) });
  party.over = true;
  clock.cancel(party.ending);
  await clock.run();
  inside.onWrite = null;
  problems.logged = [];
  // Leave nothing behind, or the next party would depend on this one.
  const cleared = Promise.all([
    db().from("rooms").delete().eq("code", party.code),
    db().from("search_cache").delete().eq("provider", "youtube"),
    db().from("cron_nonces").delete().gte("nonce", ""),
  ]);
  await clock.run();
  await cleared;
  return what;
}
