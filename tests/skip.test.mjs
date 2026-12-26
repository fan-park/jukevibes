/** Skipping. These began as the 31 checks behind pull request 6 ("Let a failed skip be retried"). */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { forceSkip } from "@/lib/engine";
import { HOST_SONG, PLAYLIST, spotify } from "./support/services.mjs";
import { expectErrors, startSession } from "./support/session.mjs";

const REQUEST = "TopRequest1";

describe("when Spotify doesn't skip", () => {
  test("the host is told, and pressing Skip now again works", async () => {
    const { host, guests } = await startSession();
    await guests[0].request(REQUEST);
    expectErrors();
    spotify.asleepFor = 2; // neither the queueing nor the skip gets through

    const first = await host.skipNow();
    assert.equal(first.status, 502);
    assert.equal(spotify.playing, HOST_SONG);

    const second = await host.skipNow();
    assert.equal(second.status, 200);
    assert.equal(spotify.playing, REQUEST);
  });

  test("the request isn't queued a second time by the retry", async () => {
    const { host, guests } = await startSession();
    await guests[0].request(REQUEST);
    expectErrors();
    spotify.skipFailsFor = 1; // the song is queued, then the skip fails

    assert.equal((await host.skipNow()).status, 502);
    assert.equal((await host.skipNow()).status, 200);
    assert.deepEqual(spotify.calls, [`queue ${REQUEST}`, "skip"]);
    assert.equal(spotify.playing, REQUEST);
  });

  test("a guest's vote is taken back, so one more press retries", async () => {
    const { guests } = await startSession();
    const [guest] = guests;
    expectErrors();
    spotify.skipFailsFor = 1;

    assert.equal((await guest.voteSkip()).status, 502);
    assert.deepEqual((await guest.screen()).skip, { votes: 0, needed: 1, mine: false });

    assert.equal((await guest.voteSkip()).skipped, true);
    assert.equal(spotify.skips, 1);
  });

  test("other guests keep their votes", async () => {
    const { guests } = await startSession({ guests: 3 });
    expectErrors();
    spotify.skipFailsFor = 1;

    assert.equal((await guests[0].voteSkip()).skipped, false);
    assert.equal((await guests[1].voteSkip()).status, 502);
    assert.deepEqual((await guests[0].screen()).skip, { votes: 1, needed: 2, mine: true });

    assert.equal((await guests[1].voteSkip()).skipped, true);
    assert.equal(spotify.skips, 1);
  });
});

describe("one press, one skip", () => {
  test("two quick presses skip once", async () => {
    const { host } = await startSession();
    await Promise.all([host.skipNow(), host.skipNow()]);
    assert.equal(spotify.skips, 1);

    await host.skipNow(); // the screen still shows the old song
    assert.equal(spotify.skips, 1);
  });

  test("a late press can't skip the song that just started", async () => {
    const session = await startSession();
    const before = await session.room();
    await session.host.skipNow();
    await session.tick();

    assert.equal(await forceSkip(before, HOST_SONG), false);
    assert.equal(spotify.skips, 1);
    assert.equal((await session.row()).last_skipped_track_id, null, "the late press leaves no mark");

    await session.host.skipNow(); // a press meant for the new song still works
    assert.equal(spotify.skips, 2);
  });
});

describe("a press just after the song changed, before the app has noticed", () => {
  test("doesn't skip the song that just started", async () => {
    const { host, guests } = await startSession();
    await guests[0].request(REQUEST);
    spotify.playNext(); // the screen still shows the host's song
    assert.equal((await host.skipNow()).status, 409);
    assert.equal((await guests[0].voteSkip()).skipped, false);
    assert.equal(spotify.skips, 0);
    assert.equal((await host.screen()).now_playing.id, PLAYLIST[0], "and the screen catches up straight away");
    assert.deepEqual(spotify.queued, []);
    assert.equal(spotify.playing, PLAYLIST[0]);
  });

  test("nor when the song ends by itself while the skip is under way", async () => {
    const { host, guests } = await startSession();
    await guests[0].request(REQUEST);
    spotify.secondsLeft(0.2);
    setTimeout(() => spotify.playNext(), 200);
    await host.skipNow();
    assert.equal(spotify.skips, 0);
    assert.equal(spotify.playing, REQUEST);
  });
});

describe("a press on a screen that's behind", () => {
  test("doesn't count against the song that's on now", async () => {
    const session = await startSession();
    const { host, guests } = session;
    spotify.playNext();
    await session.tick(); // the app knows, but these two screens still show the song before
    assert.equal((await host.skipNow({ trackId: HOST_SONG })).status, 409);
    assert.equal((await guests[0].voteSkip({ trackId: HOST_SONG })).status, 409);
    assert.equal(spotify.skips, 0);
    assert.equal((await host.screen()).skip.votes, 0);

    assert.equal((await host.skipNow({ trackId: PLAYLIST[0] })).status, 200);
    assert.equal(spotify.skips, 1);
  });
});

describe("a song that comes back", () => {
  test("starts with no old skip votes and can be skipped again", async () => {
    const session = await startSession({ guests: 3 });
    const { host, guests } = session;
    await guests[0].voteSkip();
    await guests[1].voteSkip();
    await session.tick();
    assert.equal(spotify.playing, PLAYLIST[0]);

    spotify.playing = HOST_SONG;
    await session.tick();
    assert.deepEqual((await guests[0].screen()).skip, { votes: 0, needed: 2, mine: false });

    assert.equal((await guests[2].voteSkip()).skipped, false, "one new vote isn't enough");
    await host.skipNow();
    assert.equal(spotify.skips, 2);
  });

  test("while a song keeps playing, its votes stay", async () => {
    const session = await startSession({ guests: 3 });
    await session.guests[0].voteSkip();
    await session.tick();
    await session.tick();
    assert.equal((await session.guests[0].screen()).skip.votes, 1);
  });
});

describe("the skip vote", () => {
  test("skips once enough of the room agrees", async () => {
    const { guests } = await startSession({ guests: 3 });
    assert.equal((await guests[0].voteSkip()).skipped, false);
    assert.equal(spotify.skips, 0);
    assert.equal((await guests[1].voteSkip()).skipped, true);
    assert.equal(spotify.skips, 1);
  });

  test("a second press takes the vote back", async () => {
    const { guests } = await startSession({ guests: 3 });
    await guests[0].voteSkip();
    await guests[0].voteSkip();
    assert.equal((await guests[1].voteSkip()).skipped, false);
    assert.equal(spotify.skips, 0);
  });

  test("only the host has Skip now", async () => {
    const { guests } = await startSession();
    assert.equal((await guests[0].skipNow()).status, 403);
    assert.equal(spotify.skips, 0);
  });
});

describe("YouTube sessions", () => {
  const FIRST = "VideoNumOne"; // 11 letters, like a real YouTube id
  const SECOND = "VideoNumTwo";

  async function startYouTube(options) {
    const session = await startSession({ provider: "youtube", ...options });
    await session.guests[0].request(FIRST);
    await session.guests[0].request(SECOND);
    await session.host.advance();
    return session;
  }

  test("a skip tells the host's page to move on, and Spotify isn't touched", async () => {
    const { host, guests } = await startYouTube({ guests: 3 });
    assert.equal((await host.screen()).now_playing.id, FIRST);
    await guests[0].voteSkip();
    assert.equal((await guests[1].voteSkip()).skipped, true);
    assert.equal((await host.screen()).room.skip_signal, true);

    await host.advance();
    const screen = await host.screen();
    assert.equal(screen.now_playing.id, SECOND);
    assert.equal(screen.room.skip_signal, false);
    assert.deepEqual(spotify.calls, []);
  });

  test("a video that comes back has no old skip votes and can be skipped again", async () => {
    const { host, guests } = await startYouTube({ guests: 3 });
    await guests[0].voteSkip();
    await guests[1].voteSkip();
    await host.advance();
    await guests[0].request(FIRST);
    await host.advance();

    const screen = await guests[0].screen();
    assert.equal(screen.now_playing.id, FIRST);
    assert.equal(screen.skip.votes, 0);
    await host.skipNow();
    assert.equal((await host.screen()).room.skip_signal, true);
  });

  /** Which play is on, as the host's page knows it. */
  const playOn = async ({ host }) => (await host.screen()).now_playing.play_id;

  test("asking twice for the same step gives the same song, so a lost answer loses no song", async () => {
    const session = await startYouTube();
    const first = await playOn(session);
    assert.equal((await session.host.advance(first)).track.id, SECOND); // say the page never hears this
    const again = await session.host.advance(first);
    assert.deepEqual([again.track.id, again.moved], [SECOND, false]);
    assert.equal((await session.host.screen()).now_playing.id, SECOND);
  });

  test("that also holds for the same song twice in a row", async () => {
    const session = await startSession({ provider: "youtube" });
    await session.guests[0].request(FIRST);
    await session.host.advance();
    const first = await playOn(session);
    await session.guests[0].request(FIRST);
    await session.host.advance(first);
    assert.equal((await session.host.advance(first)).track.id, FIRST);
    assert.equal((await session.host.screen()).now_playing.id, FIRST);

    // A press or a progress report that belongs to the first time doesn't count for the second.
    const seen = { trackId: FIRST, playId: first };
    assert.equal((await session.host.skipNow(seen)).status, 409);
    assert.equal((await session.guests[0].voteSkip(seen)).status, 409);
    await session.host.report(FIRST, first);
    const { room, now_playing } = await session.host.screen();
    assert.deepEqual([room.skip_signal, now_playing.progress_ms], [false, 0]);
    assert.equal((await session.host.skipNow({ trackId: FIRST, playId: now_playing.play_id })).status, 200);
  });

  /** Tries the two at many different moments, so a slip in timing can't hide. */
  async function atEveryMoment(check) {
    for (let wait = 0; wait <= 24; wait++) {
      const session = await startYouTube();
      const later = async (run) => {
        for (let i = 0; i < wait; i++) await new Promise((r) => setImmediate(r));
        return run();
      };
      await check(session, later);
    }
  }

  test("a progress report that arrives late doesn't put the old video back", () =>
    atEveryMoment(async ({ host }, later) => {
      const first = await playOn({ host });
      await Promise.all([host.advance(first), later(() => host.report(FIRST))]);
      assert.equal((await host.screen()).now_playing.id, SECOND);
    }));

  test("a song locked in just as a video ends is never lost or played twice", () =>
    atEveryMoment(async (session, later) => {
      const { host, guests } = session;
      const THIRD = "VideoNumTre";
      await guests[0].request(THIRD);
      await host.report(FIRST); // one second left, so the engine wants to lock the next one in
      const first = await playOn(session);
      await Promise.all([session.tick(), later(() => host.advance(first))]);
      const heard = [(await host.screen()).now_playing.id];
      heard.push((await host.advance(await playOn(session))).track?.id);
      assert.deepEqual(heard, [SECOND, THIRD]);
      assert.equal((await host.advance(await playOn(session))).track, null);
    }));

  test("two requests for the same step move the music on once", () =>
    atEveryMoment(async (session, later) => {
      const { host, guests } = session;
      await guests[0].request("VideoNumTre");
      const first = await playOn(session);
      const answers = await Promise.all([host.advance(first), later(() => host.advance(first))]);
      assert.deepEqual(answers.map((a) => a.track.id), [SECOND, SECOND]);
      assert.equal((await host.screen()).now_playing.id, SECOND);
      assert.equal((await session.request("VideoNumTre")).status, "pending");
      assert.equal((await session.row()).locked_request_id, null);
    }));

  test("of two quick presses, one counts", async () => {
    const session = await startYouTube();
    const room = await session.room();
    const presses = await Promise.all([forceSkip(room, FIRST), forceSkip(room, FIRST)]);
    assert.deepEqual(presses.toSorted(), [false, true]);
  });
});
