/** Starts pretend sessions and lets pretend people press the app's real buttons (its API routes). */
import assert from "node:assert/strict";
import { afterEach, beforeEach } from "node:test";
import { tick } from "@/lib/engine";
import { db, loadRoom, newRoomCode, sha256 } from "@/lib/server";
import { sealToken } from "@/lib/spotify";
import * as advanceRoute from "@/app/api/rooms/[code]/advance/route";
import * as genreRoute from "@/app/api/rooms/[code]/genre/route";
import * as hostRoute from "@/app/api/rooms/[code]/host/route";
import * as playerRoute from "@/app/api/rooms/[code]/player/route";
import * as requestsRoute from "@/app/api/rooms/[code]/requests/route";
import * as searchRoute from "@/app/api/rooms/[code]/search/route";
import * as skipRoute from "@/app/api/rooms/[code]/skip/route";
import * as stateRoute from "@/app/api/rooms/[code]/state/route";
import * as voteRoute from "@/app/api/rooms/[code]/vote/route";
import { withCookies } from "./next-headers.mjs";
import { problems } from "./problems.mjs";
import { spotify } from "./services.mjs";

const HOUR = 3_600_000;
export const hoursAgo = (h) => new Date(Date.now() - h * HOUR).toISOString();
export const minutesAgo = (m) => hoursAgo(m / 60);

beforeEach(() => {
  spotify.reset();
  problems.logged = [];
  problems.expected = false;
});
afterEach(() => {
  if (!problems.expected) assert.deepEqual(problems.logged, [], "the app logged an error this test didn't expect");
});
/** For tests where something is meant to fail, such as Spotify being asleep. */
export const expectErrors = () => void (problems.expected = true);

/** Database calls in tests must work, or the test itself is wrong. */
async function must(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

/**
 * A session with a host and some guests, all seen just now.
 * With the default half-the-room rule, 1 guest means one vote skips and 3 guests means two do.
 */
export async function startSession({ provider = "spotify", guests = 1, account = "host-account", ...settings } = {}) {
  const room = await must(
    db().from("rooms").insert({ code: newRoomCode(), provider, ...settings }).select("*").single(),
  );
  const login = provider === "spotify" && {
    spotify_user_id: account,
    spotify_access_token: sealToken("access"),
    spotify_refresh_token: sealToken("refresh"),
    token_expires_at: new Date(Date.now() + HOUR).toISOString(),
  };
  await must(db().from("room_secrets").insert({ room_id: room.id, host_token_hash: "x", ...login }));

  async function call(route, method, jar, body, { query = "", network } = {}) {
    const req = new Request(`http://127.0.0.1:3000/${query}`, { method, body: body && JSON.stringify(body) });
    const params = Promise.resolve({ code: room.code });
    const res = await withCookies(jar, () => route[method](req, { params }), network);
    return { status: res.status, ...(await res.json()) };
  }

  async function join(nickname, is_host) {
    const { id } = await must(
      db().from("guests").insert({ room_id: room.id, nickname, is_host, token_hash: sha256("token") }).select("id").single(),
    );
    const jar = { [`jv_${room.code}`]: `${id}.token` };
    const post = (route, body) => call(route, "POST", jar, body);
    return {
      id,
      /** What their screen shows. */
      screen: () => call(stateRoute, "GET", jar),
      /** Searches for a song, from their own Wi-Fi or mobile network. */
      search: (q, network) => call(searchRoute, "GET", jar, null, { query: `?q=${encodeURIComponent(q)}`, network }),
      request: (trackId) => post(requestsRoute, { trackId }),
      vote: async (trackId, value) => post(voteRoute, { requestId: (await session.request(trackId)).id, value }),
      /** A guest's skip button: votes to skip, or takes the vote back. `seen` is what their screen shows. */
      voteSkip: (seen) => post(skipRoute, seen),
      pickGenre: (genre) => post(genreRoute, { genre }),
      /** The host's "Skip now" button. */
      skipNow: (seen) => post(hostRoute, { action: "skip", ...seen }),
      hostAction: (body) => post(hostRoute, body),
      /** The host's YouTube player asking what to play next. `after` is the play it was on. */
      advance: (after) => post(advanceRoute, after && { after }),
      /** The host's YouTube player saying where it is in a video. */
      report: (videoId, playId) => post(playerRoute, { videoId, playId, positionMs: 199_000, durationMs: 200_000, playing: true }),
      wasLastSeen: (when) => must(db().from("guests").update({ last_seen_at: when }).eq("id", id)),
    };
  }

  const session = {
    id: room.id,
    code: room.code,
    room: () => loadRoom(room.code),
    row: () => must(db().from("rooms").select("*").eq("id", room.id).single()),
    secrets: () => must(db().from("room_secrets").select("*").eq("room_id", room.id).single()),
    change: (values) => must(db().from("rooms").update(values).eq("id", room.id)),
    /** The latest request for a song. */
    request: (trackId) =>
      must(
        db().from("requests").select("*").eq("room_id", room.id).eq("track_id", trackId)
          .order("created_at", { ascending: false }).limit(1).single(),
      ),
    changeRequest: async (trackId, values) =>
      must(db().from("requests").update(values).eq("id", (await session.request(trackId)).id)),
    /** Runs the engine once, as if 4 seconds had passed since the last run. */
    async tick() {
      await must(db().from("room_secrets").update({ last_tick_at: null }).eq("room_id", room.id));
      return tick(await loadRoom(room.code));
    },
  };
  session.host = await join("Host", true);
  session.guests = [];
  for (let i = 1; i <= guests; i++) session.guests.push(await join(`Guest ${i}`, false));
  if (provider === "spotify") await session.tick(); // the app now knows what's playing
  return session;
}
