/**
 * Pretend time, so an evening of music takes a second and every party can be played again exactly.
 * Nothing waits for real: the clock jumps to whatever happens next.
 */
const RealDate = Date;
const realSetImmediate = setImmediate;

/** Random numbers that come out the same every time for the same seed. */
export class Random {
  #state;
  constructor(seed) {
    let h = 2166136261;
    for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    this.#state = h >>> 0;
  }
  next() {
    let t = (this.#state = (this.#state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  between(low, high) { return low + this.next() * (high - low); }
  whole(low, high) { return Math.floor(this.between(low, high + 1)); }
  chance(p) { return this.next() < p; }
  pick(list) { return list[Math.floor(this.next() * list.length)]; }
  /** Time until something that happens every so often, on average. */
  every(ms) { return -Math.log(1 - this.next()) * ms; }
}

let now = RealDate.UTC(2027, 0, 1);
let order = 0;
let coming = [];

export const clock = {
  now: () => now,
  after(ms, run) {
    const event = { at: now + Math.max(0, ms), order: order++, run };
    let i = coming.length;
    while (i > 0 && coming[i - 1].at > event.at) i--;
    coming.splice(i, 0, event);
    return event;
  },
  cancel(event) {
    const i = coming.indexOf(event);
    if (i >= 0) coming.splice(i, 1);
  },
  sleep: (ms) => new Promise((resolve) => clock.after(ms, resolve)),
  /** Plays everything up to `end`, or until nothing is left to happen. */
  async run(end = Infinity) {
    for (;;) {
      await new Promise((r) => realSetImmediate(r)); // let the app's code run as far as it can
      if (!coming.length || coming[0].at > end) break;
      const event = coming.shift();
      now = Math.max(now, event.at);
      event.run();
    }
    if (end !== Infinity) now = Math.max(now, end);
  },
  /** Moves to the start of the next day, so parties never touch each other. */
  nextDay() {
    coming = [];
    now = (Math.floor(now / 86_400_000) + 1) * 86_400_000;
  },
};

/** Puts the app on pretend time. `databaseDelay` is how long one trip to the database takes. */
export function usePretendTime({ random, databaseDelay }) {
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() { return now; }
  };
  Math.random = () => random().next();
  globalThis.setTimeout = (run, ms = 0, ...args) => clock.after(ms, () => run(...args));
  globalThis.clearTimeout = (event) => event && clock.cancel(event);
  // The pretend database waits with setImmediate, once on the way there and once on the way back.
  globalThis.setImmediate = (run, ...args) => clock.after(databaseDelay(), () => run(...args));
}
