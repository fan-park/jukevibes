/** Votes, and the order of the list. The list on screen and the song that plays use the same order. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@/lib/server";
import { PLAYLIST, spotify } from "./support/services.mjs";
import { hoursAgo, minutesAgo, startSession } from "./support/session.mjs";
import { inside } from "./support/supabase.mjs";

const [A, B, C] = ["SongNumberA", "SongNumberB", "SongNumberC"];
const list = async (person) => (await person.screen()).queue.map((q) => q.track_id);

/** Three guests who each ask for one song, with their own vote on it. */
async function threeRequests() {
  const session = await startSession({ guests: 3 });
  const songs = [A, B, C];
  for (const [i, guest] of session.guests.entries()) await guest.request(songs[i]);
  return session;
}

/** Marks a guest as having had a song played, so they lose the "first song" boost. */
async function hadASongPlayed(session, guest, trackId) {
  await guest.request(trackId);
  await session.changeRequest(trackId, { status: "played" });
}

describe("the order of the list", () => {
  test("more votes go first, and a down vote counts against", async () => {
    const { host, guests } = await threeRequests();
    await host.vote(C, 1);
    await host.vote(A, -1);
    assert.deepEqual(await list(guests[0]), [C, B, A]);
  });

  test("with equal votes, the song asked for first goes first", async () => {
    const session = await threeRequests();
    assert.deepEqual(await list(session.host), [A, B, C]);

    // Also once they've all waited so long that the wait itself makes no difference.
    await session.changeRequest(A, { created_at: minutesAgo(40) });
    await session.changeRequest(B, { created_at: minutesAgo(50) });
    await session.changeRequest(C, { created_at: minutesAgo(60) });
    assert.deepEqual(await list(session.host), [C, B, A]);
  });

  test("with equal votes, someone who hasn't had a song yet goes first", async () => {
    const session = await threeRequests();
    await hadASongPlayed(session, session.guests[0], "PlayedSong1");
    assert.deepEqual(await list(session.host), [B, C, A]);
  });

  test("a long wait is worth up to one vote and no more", async () => {
    const session = await threeRequests();
    await session.changeRequest(C, { created_at: minutesAgo(15) });
    assert.deepEqual(await list(session.host), [C, A, B]);

    await session.changeRequest(C, { created_at: hoursAgo(2) });
    await session.host.vote(A, 1);
    await session.guests[1].vote(A, 1);
    assert.deepEqual(await list(session.host), [A, C, B]);
  });

  test("the song at the top of the list is the one that plays", async () => {
    const { host } = await threeRequests();
    await host.vote(B, 1);
    const [first] = await list(host);
    await host.skipNow();
    assert.equal(first, B);
    assert.equal(spotify.playing, B);
  });
});

describe("songs the room votes down", () => {
  test("are passed over, even when a long wait would put them on top", async () => {
    const session = await startSession({ guests: 2 });
    const { host, guests } = session;
    await guests[0].request(A);
    await host.vote(A, -1);
    await guests[1].vote(A, -1); // net -1, plus 1 for the wait and 0.5 for a first song
    await session.changeRequest(A, { created_at: hoursAgo(2) });
    await hadASongPlayed(session, guests[1], "PlayedSong1");
    await guests[1].request(B);
    await host.vote(B, -1); // net 0

    assert.deepEqual(await list(host), [A, B]);
    await host.skipNow();
    assert.equal(spotify.playing, B);
  });

  test("never play, even when nothing else is waiting", async () => {
    const { host, guests } = await startSession();
    await guests[0].request(A);
    await guests[0].vote(A, -1);
    await host.skipNow();
    assert.equal(spotify.playing, PLAYLIST[0]);
  });
});

describe("one person, one vote", () => {
  test("changing or removing a vote replaces the old one", async () => {
    const { host, guests } = await threeRequests();
    const song = async () => {
      const { score, ups, downs, my_vote } = (await host.screen()).queue.find((q) => q.track_id === A);
      return { score, ups, downs, my_vote };
    };
    await host.vote(A, 1);
    await host.vote(A, 1);
    assert.deepEqual(await song(), { score: 2, ups: 2, downs: 0, my_vote: 1 });
    await host.vote(A, -1);
    assert.deepEqual(await song(), { score: 0, ups: 1, downs: 1, my_vote: -1 });
    await host.vote(A, 0);
    assert.deepEqual(await song(), { score: 1, ups: 1, downs: 0, my_vote: 0 });
    assert.equal(guests.length, 3);
  });

  test("asking for a song that's already waiting counts as a vote for it", async () => {
    const { host, guests } = await threeRequests();
    assert.equal((await guests[1].request(A)).duplicate, true);
    const { queue } = await host.screen();
    assert.equal(queue.length, 3);
    assert.equal(queue.find((q) => q.track_id === A).ups, 2);
  });

  test("two people asking for the same song at the same moment share one entry", async () => {
    // The second one is a little later each time, so every order of the two gets a turn.
    for (let wait = 0; wait < 25; wait++) {
      const { host, guests } = await startSession({ guests: 2 });
      const later = async () => {
        for (let i = 0; i < wait; i++) await new Promise((r) => setImmediate(r));
        return guests[1].request(A);
      };
      const answers = await Promise.all([guests[0].request(A), later()]);
      assert.deepEqual(answers.map((a) => a.status), [200, 200]);
      const { queue } = await host.screen();
      assert.deepEqual(queue.map((q) => [q.track_id, q.ups]), [[A, 2]], `${wait} steps apart`);
    }
  });

  /** The genre picks `song`, but just before it's added a guest asks for it, and for song B. */
  async function clashWithGenre(session, address, song) {
    spotify.during[address] = async () => {
      spotify.during = {};
      const answers = [await session.guests[1].request(song), await session.guests[2].request(B)];
      assert.deepEqual(answers.map((a) => a.status), [200, 200]);
    };
    await session.guests[0].pickGenre("afrobeats");
  }

  test("a song someone asks for just as the genre picks it plays once", async (t) => {
    t.mock.method(Math, "random", () => 0); // the genre picks its first song
    const session = await startSession({ guests: 3 });
    await clashWithGenre(session, "/v1/search", "afrobeats0");
    await session.host.skipNow();
    assert.deepEqual(spotify.queued, ["afrobeats0"]);
    assert.deepEqual(await list(session.host), [B]);
  });

  test("a genre pick that clashes with a song that's then gone makes way for the next request", async () => {
    // A little later each time, so one of these falls right after the clash.
    for (let wait = 0; wait < 25; wait++) {
      const session = await startSession({ provider: "youtube", guests: 3 });
      await db().from("search_cache").delete();
      await clashWithGenre(session, "/youtube/v3/search", "FoundVideo1");
      inside.onWrite = async (table) => {
        if (table !== "search_cache") return; // the last thing before the genre adds its pick
        inside.onWrite = null;
        for (let i = 0; i < wait; i++) await new Promise((r) => setImmediate(r));
        await session.changeRequest("FoundVideo1", { status: "removed" });
      };
      assert.ok((await session.host.advance()).track, `nothing came on, ${wait} steps later`);
    }
  });

  test("a request still counts when the other one stops waiting at that very moment", async () => {
    // A little later each time, so one of these falls right between the clash and the vote.
    for (let wait = 0; wait < 25; wait++) {
      const session = await startSession({ guests: 2 });
      spotify.during[`/v1/tracks/${A}`] = async () => {
        spotify.during = {};
        await session.guests[0].request(A);
        const later = async () => {
          for (let i = 0; i < wait; i++) await new Promise((r) => setImmediate(r));
          await session.changeRequest(A, { status: "played" });
        };
        void later();
      };
      assert.equal((await session.guests[1].request(A)).status, 200, `${wait} steps later`);
    }
  });

  test("the same song can be asked for again once it has played", async () => {
    const session = await startSession({ guests: 2 });
    await session.guests[0].request(A);
    await session.changeRequest(A, { status: "played" });
    assert.equal((await session.guests[1].request(A)).status, 200);
    assert.deepEqual(await list(session.host), [A]);
  });

  test("a song that's locked in or played can't be voted on", async () => {
    const session = await threeRequests();
    await session.changeRequest(A, { status: "queued" });
    assert.equal((await session.host.vote(A, -1)).status, 409);
  });

  test("a guest can't have more songs waiting than the host allows", async () => {
    const { guests } = await startSession({ max_pending_per_guest: 2 });
    assert.equal((await guests[0].request(A)).status, 200);
    assert.equal((await guests[0].request(B)).status, 200);
    assert.equal((await guests[0].request(C)).status, 429);
  });
});
