/**
 * Whole pretend parties. Each of these went wrong on the code of 25 December 2026, in the way its name
 * says. For hundreds of new ones, run `npm run parties`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { playParty } from "./parties/party.mjs";
import { Referee, RULES } from "./parties/rules.mjs";

async function play(seed) {
  const referee = new Referee();
  let events = 0;
  await playParty(seed, (e) => {
    events++;
    referee.hear(e);
  });
  return { events, songs: referee.plays.map((p) => p.id), broken: referee.broken };
}

const PARTIES = {
  "the host's playlist took over": 5,
  "a late press cut off the next song": 412,
  "phones showed the wrong video": 2,
  "one skip skipped two videos": 48,
  "one lost answer stopped the music": 45,
  "a locked-in song was forgotten": 78,
  "a new request took half a minute to start": 28,
};
for (const [what, seed] of Object.entries(PARTIES)) {
  test(`party ${seed}, where ${what}`, async () => {
    const { songs, broken } = await play(seed);
    assert.ok(songs.length > 3);
    assert.deepEqual(broken.filter((b) => !RULES[b.rule].choice), []);
  });
}

test("the same seed gives the same party", async () => {
  assert.deepEqual(await play(3), await play(3));
});
