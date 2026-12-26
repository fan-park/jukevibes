/** Sharing out the day's YouTube searches, and how long the counters behind the limits are kept. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { db } from "@/lib/server";
import { inside } from "./support/supabase.mjs";
import { youtube } from "./support/services.mjs";
import { expectErrors, startSession } from "./support/session.mjs";

const [HOME, ELSEWHERE] = ["192.0.2.10", "192.0.2.20"];
let n = 0;

/** Searches for this many songs nobody has searched for before. Returns how many worked. */
async function newSearches(session, times, network) {
  let worked = 0;
  for (let i = 0; i < times; i++) {
    // The one-minute limit is a different one, so start each search with a fresh minute.
    await db().from("rate_limits").delete().eq("key", `search:${session.guests[0].id}`);
    if ((await session.guests[0].search(`new song ${++n}`, network)).status === 200) worked++;
  }
  return worked;
}

describe("the day's YouTube searches", () => {
  beforeEach(async () => {
    inside.limits = true;
    await db().from("rate_limits").delete();
    youtube.searches = [];
    expectErrors(); // the app notes every search it turns down
  });
  afterEach(() => void (inside.limits = false));
  const session = () => startSession({ provider: "youtube" });

  test("one network gets 30 new ones, however many sessions it's in", async () => {
    assert.equal(await newSearches(await session(), 20, HOME), 20);
    assert.equal(await newSearches(await session(), 20, HOME), 10);
    assert.equal(await newSearches(await session(), 5, HOME), 0);
    assert.equal(youtube.searches.length, 30);
  });

  test("another network still has its own", async () => {
    await newSearches(await session(), 35, HOME);
    assert.equal(await newSearches(await session(), 35, ELSEWHERE), 30);
  });

  test("a search that's turned down doesn't use up the session's share", async () => {
    await newSearches(await session(), 30, HOME);
    const shared = await session();
    assert.equal(await newSearches(shared, 10, HOME), 0);
    assert.equal(await newSearches(shared, 30, ELSEWHERE), 30);
  });

  test("nor does one that the session turns down use up the network's share", async () => {
    const full = await session();
    await newSearches(full, 30, ELSEWHERE);
    assert.equal(await newSearches(full, 10, HOME), 0);
    assert.equal(await newSearches(await session(), 30, HOME), 30);
  });

  test("everyone together gets 90", async () => {
    let worked = 0;
    for (let i = 1; i <= 4; i++) worked += await newSearches(await session(), 30, `192.0.2.${i}`);
    assert.equal(worked, 90);
  });

  test("one session gets 30, however many networks its people are on", async () => {
    const one = await session();
    assert.equal(await newSearches(one, 20, HOME), 20);
    assert.equal(await newSearches(one, 20, ELSEWHERE), 10);
  });

  test("a song that was searched before still comes up", async () => {
    const one = await session();
    await newSearches(one, 31, HOME);
    const { status, tracks } = await one.guests[0].search(youtube.searches[0], HOME);
    assert.equal(status, 200);
    assert.equal(tracks.length, 1);
  });
});

describe("the counters behind the limits", () => {
  test("are cleared within a day, as the privacy page says", () => {
    const folder = new URL("../supabase/migrations/", import.meta.url);
    const cleanUps = readdirSync(folder)
      .sort()
      .map((f) => /delete from public\.rate_limits where window_start < now\(\) - interval '(\d+) (hour|day)s?'/.exec(readFileSync(new URL(f, folder), "utf8")))
      .filter(Boolean);
    const [, count, unit] = cleanUps.at(-1);
    const hours = Number(count) * (unit === "day" ? 24 : 1);
    assert.ok(hours + 1 <= 24, `kept for ${hours} hours, and the clean-up runs once an hour`);

    const page = readFileSync(new URL("../src/app/privacy/page.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
    assert.match(page, /counters keyed to a scrambled version of your network address, cleared within a day/);
  });
});
