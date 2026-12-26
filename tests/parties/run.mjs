/**
 * Plays many pretend parties and counts the rules they broke.
 *
 *   npm run parties                       parties 1 to 200
 *   npm run parties -- --from 1001 --count 500
 *   npm run parties -- --seed 17          one party, with everything that happened
 */
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: { from: { type: "string", default: "1" }, count: { type: "string", default: "200" }, seed: { type: "string" }, worker: { type: "string" }, json: { type: "boolean" } },
});
const show = console.log;

async function playOne(seed, onEvent) {
  const { playParty } = await import("./party.mjs");
  const { Referee } = await import("./rules.mjs");
  const referee = new Referee();
  const what = await playParty(seed, (e) => (referee.hear(e), onEvent?.(e, referee)));
  return { what, songs: referee.plays.length, presses: referee.presses, broken: referee.broken };
}

if (args.worker) {
  const [first, count, step] = args.worker.split(",").map(Number);
  for (let seed = first; seed < first + count * step; seed += step) show(JSON.stringify(await playOne(seed)));
} else if (args.seed) {
  await showOne(Number(args.seed));
} else {
  await showMany(Number(args.from), Number(args.count));
}

async function showOne(seed) {
  const { result } = await import("./story.mjs").then(async ({ tellStory }) => {
    const story = tellStory(show);
    return { result: await playOne(seed, story) };
  });
  show("\nParty:", JSON.stringify(result.what));
  for (const b of result.broken) show(`Minute ${b.minute}: ${b.rule}: ${b.detail}`);
  if (!result.broken.length) show("No rule was broken.");
}

async function showMany(from, count) {
  const { RULES } = await import("./rules.mjs");
  const workers = Math.min(availableParallelism(), count);
  const parties = [];
  await Promise.all(
    Array.from({ length: workers }, (_, i) => new Promise((done, failed) => {
      const share = Math.floor(count / workers) + (i < count % workers ? 1 : 0);
      const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--worker", `${from + i},${share},${workers}`], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      child.stdout.on("data", (d) => (text += d));
      child.on("close", (code) => {
        if (code) return failed(new Error(`a worker stopped with code ${code}`));
        parties.push(...text.trim().split("\n").map((l) => JSON.parse(l)));
        done();
      });
    })),
  );
  parties.sort((a, b) => a.what.seed - b.what.seed);
  if (args.json) return show(JSON.stringify(parties));

  const total = (key) => parties.reduce((n, p) => n + p[key], 0);
  show(`${count} parties (seeds ${from} to ${from + count - 1}), ${total("songs")} songs, ${total("presses")} skip presses.\n`);
  let broken = 0;
  for (const [rule, about] of Object.entries(RULES)) {
    const hit = parties.filter((p) => p.broken.some((b) => b.rule === rule));
    const times = parties.reduce((n, p) => n + p.broken.filter((b) => b.rule === rule).length, 0);
    if (!about.choice) broken += times;
    if (!times) continue;
    show(`${about.choice ? "(a choice) " : ""}${rule}: ${times} times in ${hit.length} parties. ${about.text ?? about}`);
    show(`  Look at: ${hit.slice(0, 6).map((p) => `--seed ${p.what.seed}`).join(", ")}`);
  }
  show(broken ? `\n${broken} broken rules.` : "\nNo rule was broken.");
  process.exitCode = broken ? 1 : 0;
}
