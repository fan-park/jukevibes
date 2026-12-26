/**
 * Stand-in for @supabase/supabase-js: the tables from supabase/migrations, held in memory.
 * It covers the calls the app makes today. When a migration adds a column or a function, add it
 * here too: an unknown one fails the test and says so.
 */
import { randomUUID } from "node:crypto";
import { problems } from "./problems.mjs";

// Postgres keeps microseconds. Here every "now" is at least 1 ms after the last, so order is certain.
let lastNow = 0;
const now = () => new Date((lastNow = Math.max(Date.now(), lastNow + 1))).toISOString();

/** Each table's key columns, and a new row with the database's defaults. */
const TABLES = {
  rooms: {
    key: ["id"],
    row: () => ({
      id: randomUUID(), code: null, name: "Jukevibe", mode: "car", provider: "spotify", data_saver: true,
      host_display_name: null, skip_ratio: 0.5, max_pending_per_guest: 2, voting_open: true, locked: false,
      now_playing: null, locked_request_id: null, last_skipped_track_id: null,
      created_at: now(), last_active_at: now(), ended_at: null,
    }),
  },
  room_secrets: {
    key: ["room_id"],
    row: () => ({
      room_id: null, host_token_hash: null, spotify_user_id: null, spotify_access_token: null,
      spotify_refresh_token: null, token_expires_at: null, last_tick_at: null,
    }),
  },
  guests: {
    key: ["id"],
    row: () => ({
      id: randomUUID(), room_id: null, nickname: null, is_host: false, genre_vote: null, token_hash: null,
      created_at: now(), last_seen_at: now(),
    }),
  },
  requests: {
    key: ["id"],
    row: () => ({
      id: randomUUID(), room_id: null, guest_id: null, track_id: null, uri: null, name: null, artists: null,
      image: null, duration_ms: null, source: "guest", status: "pending",
      created_at: now(), queued_at: null, played_at: null,
    }),
  },
  votes: {
    key: ["request_id", "guest_id"],
    row: () => ({ request_id: null, guest_id: null, room_id: null, value: null, created_at: now() }),
  },
  skip_votes: {
    key: ["room_id", "track_id", "guest_id"],
    row: () => ({ room_id: null, track_id: null, guest_id: null, created_at: now() }),
  },
  search_cache: {
    key: ["provider", "query"],
    row: () => ({ provider: null, query: null, results: null, created_at: now() }),
  },
  rate_limits: { key: ["key"], row: () => ({ key: null, window_start: now(), count: 0 }) },
  cron_nonces: { key: ["nonce"], row: () => ({ nonce: null, created_at: now() }) },
};

const data = Object.fromEntries(Object.keys(TABLES).map((t) => [t, []]));

/**
 * For the pretend parties (tests/parties): the rows as they are now, and a call after every write.
 * `limits` turns the limits on.
 */
export const inside = { rows: (table) => data[table], onWrite: null, limits: false };
const written = (table, action, rows, before) => inside.onWrite?.(table, action, rows, before);

/** Something the stand-in doesn't know. The app might swallow the error, so note it as a problem too. */
function unknown(what) {
  const message = `The test database has no ${what}. Add it to tests/support/supabase.mjs.`;
  problems.logged.push(message);
  throw new Error(message);
}

const age = (iso) => Date.now() - new Date(iso).getTime();

/** The same rules as the SQL functions in supabase/migrations. */
const FUNCTIONS = {
  claim_tick({ p_room_id, p_interval_seconds }) {
    const row = data.room_secrets.find((r) => r.room_id === p_room_id);
    if (!row || (row.last_tick_at && age(row.last_tick_at) <= p_interval_seconds * 1000)) return false;
    row.last_tick_at = now();
    return true;
  },
  claim_skip({ p_room_id, p_track_id }) {
    const row = data.rooms.find((r) => r.id === p_room_id);
    if (!row || row.last_skipped_track_id === p_track_id) return false;
    const before = { ...row };
    row.last_skipped_track_id = p_track_id;
    written("rooms", "update", [row], [before]);
    return true;
  },
  // Nobody is ever over a limit, unless a test turns the limits on.
  rate_hit({ p_key, p_window, p_max }) {
    if (!inside.limits) return true;
    let row = data.rate_limits.find((r) => r.key === p_key);
    if (!row) data.rate_limits.push((row = { ...TABLES.rate_limits.row(), key: p_key }));
    if (age(row.window_start) > p_window * 1000) Object.assign(row, { window_start: now(), count: 0 });
    return ++row.count <= p_max;
  },
};

class Query {
  #table;
  #filters = [];
  #sort = [];
  #limit = Infinity;
  #action = "select";
  #values = null;
  #options = {};
  #returns = null;
  #count = false;
  #one = null;

  constructor(table) {
    if (!TABLES[table]) unknown(`table "${table}"`);
    this.#table = table;
  }

  #known(column) {
    if (!(column in TABLES[this.#table].row())) unknown(`column "${column}" in ${this.#table}`);
    return column;
  }
  #where(column, test) {
    // A value inside a json column, such as now_playing->>id.
    const [whole, inner] = column.split("->>");
    this.#known(whole);
    if (inner) {
      this.#filters.push((row) => test(row[whole]?.[inner] ?? null));
      return this;
    }
    this.#filters.push((row) => test(row[column]));
    return this;
  }
  #write(action, values, options = {}) {
    Object.keys(values ?? {}).forEach((c) => this.#known(c));
    this.#action = action;
    this.#values = values;
    this.#options = options;
    return this;
  }

  select(columns = "*", { count, head } = {}) {
    this.#returns = columns === "*" ? "*" : columns.split(",").map((c) => this.#known(c.trim()));
    this.#count = !!count;
    if (head) this.#returns = null;
    return this;
  }
  insert(values) { return this.#write("insert", values); }
  upsert(values, options) { return this.#write("upsert", values, options); }
  update(values) { return this.#write("update", values); }
  delete() { return this.#write("delete", null); }

  // As in SQL, a comparison with an empty (null) column is never true. Use is() for that.
  eq(column, value) { return this.#where(column, (v) => v !== null && v === value); }
  neq(column, value) { return this.#where(column, (v) => v !== null && v !== value); }
  gte(column, value) { return this.#where(column, (v) => v !== null && v >= value); }
  is(column, value) { return this.#where(column, (v) => v === value); }
  not(column, test, value) {
    if (test !== "is") unknown(`not("${test}")`);
    return this.#where(column, (v) => v !== value);
  }
  in(column, values) { return this.#where(column, (v) => values.includes(v)); }

  order(column, { ascending = true } = {}) {
    this.#known(column);
    const way = ascending ? 1 : -1;
    this.#sort.push((a, b) => (a[column] < b[column] ? -way : a[column] > b[column] ? way : 0));
    return this;
  }
  limit(n) { this.#limit = n; return this; }
  single() { this.#one = "single"; return this; }
  maybeSingle() { this.#one = "maybe"; return this; }

  /** The index requests_one_waiting: a session has one waiting entry per song. */
  #alreadyWaiting(rows, row) {
    if (this.#table !== "requests" || row.status !== "pending") return false;
    return rows.some((r) => r !== row && r.id !== row.id && r.status === "pending" && r.room_id === row.room_id && r.track_id === row.track_id);
  }

  #insert(rows) {
    const { key, row: blank } = TABLES[this.#table];
    const row = { ...blank(), ...structuredClone(this.#values) };
    const same = rows.find((r) => key.every((k) => r[k] === row[k]));
    const codeTaken = this.#table === "rooms" && rows.some((r) => r.code === row.code);
    if (this.#action === "upsert" && same) {
      if (this.#options?.ignoreDuplicates) return [];
      return [Object.assign(same, structuredClone(this.#values))];
    }
    if (same || codeTaken || this.#alreadyWaiting(rows, row)) throw Object.assign(new Error("duplicate key"), { code: "23505" });
    rows.push(row);
    return [row];
  }

  #delete(found) {
    data[this.#table] = data[this.#table].filter((r) => !found.includes(r));
    const ids = found.map((r) => r.id);
    // "on delete cascade" and "on delete set null", as in the first migration.
    if (this.#table === "guests") {
      for (const t of ["votes", "skip_votes"]) data[t] = data[t].filter((r) => !ids.includes(r.guest_id));
      for (const r of data.requests) if (ids.includes(r.guest_id)) r.guest_id = null;
    }
    if (this.#table === "rooms") {
      for (const t of ["room_secrets", "guests", "requests", "votes", "skip_votes"]) {
        data[t] = data[t].filter((r) => !ids.includes(r.room_id));
      }
    }
    return found;
  }

  #run() {
    const rows = data[this.#table];
    let found;
    if (this.#action === "insert" || this.#action === "upsert") {
      found = this.#insert(rows);
      if (found.length) written(this.#table, "insert", found);
    } else {
      found = rows.filter((r) => this.#filters.every((f) => f(r)));
      const before = inside.onWrite && found.map((r) => ({ ...r }));
      if (this.#action === "update" && found.some((r) => this.#alreadyWaiting(rows, { ...r, ...this.#values }))) {
        throw Object.assign(new Error("duplicate key"), { code: "23505" });
      }
      if (this.#action === "update") found.forEach((r) => Object.assign(r, structuredClone(this.#values)));
      if (this.#action === "delete") found = this.#delete(found);
      if (this.#action !== "select" && found.length) written(this.#table, this.#action, found, before);
    }
    const count = this.#count ? found.length : null;
    if (!this.#returns) return { data: null, count, error: null };
    const picked = found
      .toSorted((a, b) => this.#sort.reduce((order, by) => order || by(a, b), 0))
      .slice(0, this.#limit)
      .map((r) => structuredClone(this.#returns === "*" ? r : Object.fromEntries(this.#returns.map((c) => [c, r[c]]))));
    if (!this.#one) return { data: picked, count, error: null };
    const wrong = picked.length > 1 || (picked.length === 0 && this.#one === "single");
    return { data: wrong ? null : picked[0] ?? null, count, error: wrong ? new Error("expected one row") : null };
  }

  /** Runs when awaited, with a short pause there and back, so two requests at once really do overlap. */
  then(resolve, reject) {
    return new Promise((r) => setImmediate(r))
      .then(() => {
        try {
          return this.#run();
        } catch (error) {
          return { data: null, count: null, error };
        }
      })
      .then((result) => new Promise((r) => setImmediate(() => r(result))))
      .then(resolve, reject);
  }
}

export function createClient() {
  return {
    from: (table) => new Query(table),
    async rpc(name, args) {
      await new Promise((r) => setImmediate(r));
      if (!FUNCTIONS[name]) unknown(`function "${name}"`);
      const result = FUNCTIONS[name](args);
      await new Promise((r) => setImmediate(r));
      return { data: result, error: null };
    },
  };
}
