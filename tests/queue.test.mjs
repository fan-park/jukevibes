/** Which song plays next, and when it's handed to Spotify. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { tick } from "@/lib/engine";
import { db } from "@/lib/server";
import { HOST_SONG, PLAYLIST, spotify } from "./support/services.mjs";
import { expectErrors, minutesAgo, startSession } from "./support/session.mjs";

const TOP = "TopRequest1";
const LOW = "LowRequest1";

/** Two guests' requests, with the host's vote putting TOP ahead. */
async function sessionWithRequests() {
  const session = await startSession({ guests: 2 });
  const { host, guests } = session;
  await guests[0].request(LOW);
  await guests[1].request(TOP);
  await host.vote(TOP, 1);
  return session;
}

describe("a skip early in a song plays the room's pick, not the host's playlist (pull request 2)", () => {
  test("the requests go in order, then the playlist", async () => {
    const session = await sessionWithRequests();
    for (const expected of [TOP, LOW, PLAYLIST[0]]) {
      await session.host.skipNow();
      assert.equal(spotify.playing, expected);
      await session.tick();
    }
  });

  test("a skip by vote does the same", async () => {
    const { guests } = await sessionWithRequests();
    await guests[0].voteSkip();
    assert.equal((await guests[1].voteSkip()).skipped, true);
    assert.equal(spotify.playing, TOP);
  });

  test("with no requests, it plays the genre the room picked", async () => {
    const { host, guests } = await startSession();
    await guests[0].pickGenre("amapiano");
    await host.skipNow();
    assert.match(spotify.playing, /^amapiano\d+$/);
  });

  test("a song that's already in Spotify's queue isn't added again", async () => {
    const session = await sessionWithRequests();
    spotify.secondsLeft(20);
    await session.tick();
    await session.host.skipNow();
    assert.deepEqual(spotify.queued, [TOP]);
    assert.equal(spotify.playing, TOP);
  });

  test("the engine doesn't queue a second song while the skip is under way", async () => {
    const session = await sessionWithRequests();
    spotify.secondsLeft(20);
    const beforeThePress = await session.room();
    await db().from("room_secrets").update({ last_tick_at: null }).eq("room_id", session.id);

    const skip = session.host.skipNow();
    while (!spotify.queued.length && !spotify.skips) await new Promise((r) => setTimeout(r, 1));
    await tick(beforeThePress); // a phone's refresh that began just before the press
    await skip;
    assert.deepEqual(spotify.queued, [TOP]);
  });

  test("if the song can't be queued, the skip still happens", async () => {
    const { host } = await sessionWithRequests();
    expectErrors();
    spotify.asleepFor = 1; // only the queueing fails
    assert.equal((await host.skipNow()).status, 200);
    assert.equal(spotify.skips, 1);
  });

  test("with requests paused by the host, nothing is queued", async () => {
    const { host } = await sessionWithRequests();
    await host.hostAction({ action: "settings", voting_open: false });
    await host.skipNow();
    assert.deepEqual(spotify.queued, []);
    assert.equal(spotify.playing, PLAYLIST[0]);
  });
});

describe("near the end of a song", () => {
  test("the winner is locked in during the last 25 seconds, and only once", async () => {
    const session = await sessionWithRequests();
    spotify.secondsLeft(30);
    await session.tick();
    assert.deepEqual(spotify.queued, []);

    spotify.secondsLeft(20);
    await session.tick();
    await session.tick();
    assert.deepEqual(spotify.queued, [TOP]);

    const screen = await session.host.screen();
    assert.equal(screen.up_next.track_id, TOP);
    assert.deepEqual(screen.queue.map((q) => q.track_id), [LOW]);
  });

  test("a song that's locked in can't be removed, and the host is told so", async () => {
    const session = await sessionWithRequests();
    const { id } = await session.request(TOP);
    spotify.secondsLeft(20);
    await session.tick();
    assert.equal((await session.host.hostAction({ action: "remove", requestId: id })).status, 409);

    const low = await session.request(LOW);
    assert.equal((await session.host.hostAction({ action: "remove", requestId: low.id })).status, 200);
    assert.deepEqual((await session.host.screen()).queue, []);
  });

  test("nor while it's on its way to Spotify", async () => {
    const session = await sessionWithRequests();
    const { id } = await session.request(TOP);
    spotify.secondsLeft(20);
    spotify.queueTakesMs = 100;
    const engine = session.tick();
    while (!spotify.queued.length) await new Promise((r) => setTimeout(r, 1));
    assert.equal((await session.host.hostAction({ action: "remove", requestId: id })).status, 409);
    await engine;
    assert.equal((await session.request(TOP)).status, "queued");
  });

  test("when it starts, it leaves the list and the next one can be locked in", async () => {
    const session = await sessionWithRequests();
    spotify.secondsLeft(20);
    await session.tick();
    spotify.playNext();
    await session.tick();
    assert.equal((await session.request(TOP)).status, "played");
    assert.equal((await session.host.screen()).up_next, null);

    spotify.secondsLeft(20);
    await session.tick();
    assert.deepEqual(spotify.queued, [TOP, LOW]);
  });

  test("a skip at the same moment doesn't queue it a second time", async () => {
    const session = await sessionWithRequests();
    spotify.secondsLeft(20);
    spotify.queueTakesMs = 300; // long enough for the skip to look before the engine is done
    const engine = session.tick();
    while (!spotify.queued.length) await new Promise((r) => setTimeout(r, 1));
    await Promise.all([engine, session.host.skipNow()]);
    assert.deepEqual(spotify.queued, [TOP]);
    assert.equal(spotify.playing, TOP);
  });

  test("if Spotify doesn't take it, it goes back on the list", async () => {
    const session = await sessionWithRequests();
    expectErrors();
    spotify.secondsLeft(20);
    spotify.asleepFor = 1;
    await session.tick();
    assert.deepEqual((await session.host.screen()).queue.map((q) => q.track_id), [TOP, LOW]);
    await session.tick();
    assert.deepEqual(spotify.queued, [TOP]);
  });

  test("a locked song that never starts is given up after 15 minutes", async () => {
    const session = await sessionWithRequests();
    spotify.secondsLeft(20);
    await session.tick();
    await session.changeRequest(TOP, { queued_at: minutesAgo(14) });
    await session.tick();
    assert.deepEqual(spotify.queued, [TOP]);

    await session.changeRequest(TOP, { queued_at: minutesAgo(16) });
    await session.tick();
    assert.deepEqual(spotify.queued, [TOP, LOW]);
  });

  test("however many phones ask, the engine runs once every 4 seconds", async () => {
    const session = await sessionWithRequests();
    const room = await session.tick();
    spotify.playing = "SomethingEl";
    await Promise.all([tick(room), tick(room), session.host.screen()]);
    assert.equal((await session.row()).now_playing.id, HOST_SONG);
  });
});

describe("someone asks for the song that's already on", () => {
  /** The host's song is on, a guest asks for it again, and another request is waiting behind it. */
  async function askedAgain() {
    const session = await startSession({ guests: 2 });
    await session.guests[0].request(HOST_SONG);
    await session.host.vote(HOST_SONG, 1);
    await session.guests[1].request(LOW);
    return session;
  }

  test("it plays again, and then the next request, not the host's playlist", async () => {
    const session = await askedAgain();
    spotify.secondsLeft(20);
    await session.tick();
    spotify.playNext();
    await session.tick();
    assert.equal((await session.request(HOST_SONG)).status, "played");
    assert.equal((await session.host.screen()).up_next, null);

    spotify.secondsLeft(20);
    await session.tick();
    spotify.playNext();
    assert.equal(spotify.playing, LOW);
  });

  test("the second time can be skipped too", async () => {
    const session = await askedAgain();
    await session.host.skipNow();
    assert.equal(spotify.playing, HOST_SONG);
    await session.tick();
    await session.host.skipNow();
    assert.equal(spotify.playing, LOW);
  });

  test("dragging the song back a bit doesn't count as playing it again", async () => {
    const session = await askedAgain();
    spotify.secondsLeft(10);
    await session.tick();
    spotify.secondsLeft(20);
    await session.tick();
    assert.equal((await session.request(HOST_SONG)).status, "queued");
    assert.deepEqual(spotify.queued, [HOST_SONG]);
  });
});
