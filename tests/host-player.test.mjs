/** What the host's YouTube page decides: when to ask for the next song, and what to do with the answer. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { HostPlayer } from "@/lib/host-player";

const song = (id, play_id) => ({ id, play_id, duration_ms: 200_000 });
const screen = (changes = {}) => ({ room: { skip_signal: false }, now_playing: null, queue: [], up_next: null, genres: [], ...changes });
const settle = () => new Promise((r) => setImmediate(r));

let asked, shown, answers, player;
beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  asked = [];
  shown = [];
  answers = [];
  player = new HostPlayer({
    async ask(after) {
      asked.push(after);
      const answer = answers.shift() ?? { status: 200, track: null, moved: true };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    play: (track) => shown.push(track.id),
    stop: () => shown.push("nothing"),
    flash: () => {},
    refresh: () => {},
  });
  player.mount();
});
afterEach(() => mock.timers.reset());

async function pass(ms) {
  mock.timers.tick(ms);
  await settle();
}

test("a lost answer is asked for again, and the music goes on", async () => {
  player.start(song("A", "1"));
  answers = [new Error("no signal"), { status: 200, track: song("B", "2"), moved: false }];
  await player.advance();
  assert.deepEqual(shown, ["A"]);
  await pass(3_000);
  assert.deepEqual(asked, ["1", "1"], "both times it says which play it was on");
  assert.deepEqual(shown, ["A", "B"]);
});

test("while it keeps failing, it waits longer each time, up to a minute", async () => {
  player.start(song("A", "1"));
  answers = Array.from({ length: 50 }, () => ({ status: 500, error: "Couldn't pick the next song" }));
  await player.advance();
  for (let s = 0; s < 600; s++) await pass(1_000);
  assert.ok(asked.length <= 14, `asked ${asked.length} times in 10 minutes`);
});

test("a skip that can't find a song waits too, instead of asking non-stop", async () => {
  player.start(song("A", "1"));
  const skipped = screen({ room: { skip_signal: true }, now_playing: song("A", "1") });
  answers = Array.from({ length: 50 }, () => ({ status: 500 }));
  for (let i = 0; i < 20; i++) {
    player.react(skipped); // the page shows the same skip after every failed ask
    await settle();
  }
  assert.equal(asked.length, 1);
  await pass(3_000);
  assert.equal(asked.length, 2);
});

test("but a skip pressed during a long wait asks straight away", async () => {
  player.start(song("A", "1"));
  answers = Array.from({ length: 5 }, () => ({ status: 500 }));
  await player.advance(); // the video ended
  for (const s of [3, 6, 12, 24]) await pass(s * 1_000);
  player.react(screen({ room: { skip_signal: true }, now_playing: song("A", "1") }));
  await settle();
  assert.equal(asked.length, 6);
});

test("a request that comes just after the music ran out plays at once", async () => {
  player.start(song("A", "1"));
  await player.advance();
  assert.deepEqual(shown, ["A", "nothing"]);
  answers = [{ status: 200, track: song("B", "2"), moved: true }];
  player.react(screen({ queue: [{ score: 1 }] }));
  await pass(0);
  assert.deepEqual(shown, ["A", "nothing", "B"]);
});

test("a request that arrives during a long wait doesn't have to sit it out", async () => {
  player.start(song("A", "1"));
  answers = Array.from({ length: 5 }, () => ({ status: 500 }));
  await player.advance();
  for (const s of [3, 6, 12, 24]) await pass(s * 1_000);
  assert.equal(asked.length, 5); // the next try is 48 seconds away
  answers = [{ status: 200, track: song("B", "2"), moved: true }];
  player.react(screen({ queue: [{ score: 1 }] }));
  await pass(10_000);
  assert.deepEqual(shown, ["A", "B"]);
});

test("it doesn't ask again when the session has ended, or the page is closed", async () => {
  player.start(song("A", "1"));
  answers = [{ status: 410, error: "This session has ended" }];
  await player.advance();
  await pass(120_000);
  assert.equal(asked.length, 1);

  answers = [new Error("no signal")];
  const asking = player.advance();
  player.unmount();
  await asking;
  await pass(120_000);
  assert.equal(asked.length, 2);
});

test("a late screen that still shows the last skip doesn't skip the next song", async () => {
  player.start(song("A", "1"));
  const skipped = screen({ room: { skip_signal: true }, now_playing: song("A", "1") });
  answers = [{ status: 200, track: song("A", "2"), moved: true }]; // the same song, asked for again
  player.react(skipped);
  await settle();
  player.react(skipped);
  await settle();
  assert.equal(asked.length, 1);

  player.react(screen({ room: { skip_signal: true }, now_playing: song("A", "2") }));
  await settle();
  assert.equal(asked.length, 2, "a skip for the song that's on now still works");
});

test("an answer about the video that's already on leaves it playing", async () => {
  player.start(song("A", "1"));
  answers = [{ status: 200, track: song("A", "1"), moved: false }];
  await player.advance();
  assert.deepEqual(shown, ["A"]);
});

test("with nothing playing, a new request starts within 10 seconds of the last try", async () => {
  player.start(null);
  await settle();
  assert.deepEqual(shown, ["nothing"]);
  answers = [{ status: 200, track: song("B", "2"), moved: true }];
  await pass(4_000);
  player.react(screen({ queue: [{ score: 1 }] })); // the only news the page gets
  await pass(5_000);
  assert.equal(asked.length, 1);
  await pass(1_000);
  assert.deepEqual(shown, ["nothing", "B"]);
});
