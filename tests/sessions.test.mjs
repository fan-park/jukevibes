/** Old sessions and old genre picks must not steer the music (pull request 3). */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@/lib/server";
import { GET as spotifyLogin } from "@/app/api/auth/callback/route";
import { POST as cronTick } from "@/app/api/cron/tick/route";
import { withCookies } from "./support/next-headers.mjs";
import { spotify } from "./support/services.mjs";
import { expectErrors, hoursAgo, startSession } from "./support/session.mjs";

/** Everyone left this many hours ago, and the session has been quiet since. */
async function leftAlone(session, hours) {
  await session.change({ last_active_at: hoursAgo(hours) });
  for (const person of [session.host, ...session.guests]) await person.wasLastSeen(hoursAgo(hours));
}

async function assertEnded(session) {
  assert.ok((await session.row()).ended_at, "the session should have ended");
  const login = await session.secrets();
  assert.equal(login.spotify_user_id, null);
  assert.equal(login.spotify_access_token, null);
  assert.equal(login.spotify_refresh_token, null);
}

describe("a session nobody is using", () => {
  test("ends when an old tab opens it after 5 hours, and forgets the Spotify login", async () => {
    const session = await startSession();
    await leftAlone(session, 6);
    assert.equal((await session.guests[0].screen()).room.ended, true);
    await assertEnded(session);
    assert.equal((await session.guests[0].voteSkip()).status, 410);
    assert.deepEqual(spotify.calls, []);
  });

  test("is still there after 4 hours", async () => {
    const session = await startSession();
    await leftAlone(session, 4);
    assert.equal((await session.guests[0].screen()).room.ended, false);
  });

  test("isn't ended while someone else is still in it", async () => {
    const session = await startSession({ guests: 2 });
    await leftAlone(session, 6);
    await session.guests[1].wasLastSeen(hoursAgo(1));
    assert.equal((await session.guests[0].screen()).room.ended, false);
  });
});

describe("a host who starts a new Spotify session", () => {
  async function logIn(account) {
    spotify.account = account;
    const jar = { jv_oauth: "abc.car" };
    const url = "http://127.0.0.1:3000/api/auth/callback?code=code&state=abc";
    const res = await withCookies(jar, () => spotifyLogin(new Request(url)));
    return /\/host\/([A-Z0-9]{6})$/.exec(res.headers.get("location"))?.[1];
  }

  test("ends their older one, and nobody else's", async () => {
    const mine = await startSession({ account: "host-account" });
    const theirs = await startSession({ account: "someone-else" });
    const code = await logIn("host-account");

    await assertEnded(mine);
    assert.equal((await theirs.row()).ended_at, null);
    const { data: started } = await db().from("rooms").select("ended_at").eq("code", code).single();
    assert.equal(started.ended_at, null);
  });
});

describe("a session that ends while Spotify is renewing the login", () => {
  test("stays without a login, and doesn't use the new one", async () => {
    expectErrors();
    const session = await startSession();
    await db().from("room_secrets").update({ token_expires_at: hoursAgo(1) }).eq("room_id", session.id);
    spotify.during["/api/token"] = () => session.host.hostAction({ action: "end" });
    spotify.playing = "BrandNewOne";
    await session.tick();
    await assertEnded(session);
    assert.notEqual((await session.row()).now_playing.id, "BrandNewOne");
  });

  test("a session that goes on keeps the new login", async () => {
    const session = await startSession();
    await db().from("room_secrets").update({ token_expires_at: hoursAgo(1) }).eq("room_id", session.id);
    spotify.playing = "BrandNewOne";
    await session.tick();
    assert.equal((await session.row()).now_playing.id, "BrandNewOne");
    assert.ok(new Date((await session.secrets()).token_expires_at) > new Date());
  });
});

describe("an old genre pick", () => {
  test("is dropped when the guest comes back after 3 hours", async () => {
    const session = await startSession();
    const [guest] = session.guests;
    await guest.pickGenre("gqom");
    await guest.wasLastSeen(hoursAgo(4));

    const screen = await guest.screen();
    assert.equal(screen.me.genre_vote, null);
    assert.deepEqual(screen.genres, []);
    await session.host.skipNow();
    assert.deepEqual(spotify.queued, []);
  });

  test("stops counting while the guest is away", async () => {
    const session = await startSession();
    await session.guests[0].pickGenre("gqom");
    await session.guests[0].wasLastSeen(hoursAgo(4));
    await session.host.skipNow();
    assert.deepEqual(spotify.queued, []);
  });

  test("still counts after 2 hours, so a locked phone doesn't lose it", async () => {
    const session = await startSession();
    await session.guests[0].pickGenre("gqom");
    await session.guests[0].wasLastSeen(hoursAgo(2));
    assert.deepEqual((await session.host.screen()).genres, [{ genre: "gqom", votes: 1 }]);
    await session.host.skipNow();
    assert.match(spotify.playing, /^gqom\d+$/);
  });
});

describe("the database's 5-second call", () => {
  const CODE = "a".repeat(48);
  const call = () =>
    cronTick(new Request("http://127.0.0.1:3000", { method: "POST", headers: { authorization: `Bearer ${CODE}` } }));

  test("keeps music going with every page closed, but only in sessions still in use", async () => {
    const live = await startSession();
    const quiet = await startSession();
    const ended = await startSession();
    await leftAlone(quiet, 4);
    await ended.host.hostAction({ action: "end" });
    for (const s of [live, quiet, ended]) await db().from("room_secrets").update({ last_tick_at: null }).eq("room_id", s.id);

    spotify.playing = "BrandNewOne";
    await db().from("cron_nonces").insert({ nonce: CODE });
    assert.equal((await call()).status, 200);
    assert.equal((await live.row()).now_playing.id, "BrandNewOne");
    assert.notEqual((await quiet.row()).now_playing.id, "BrandNewOne");
    assert.notEqual((await ended.row()).now_playing.id, "BrandNewOne");

    assert.equal((await call()).status, 401, "each code works once");
  });
});
