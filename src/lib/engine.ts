import "server-only";
import { db, type Guest, type NowPlaying, type Room } from "./server";
import { addToQueue, currentlyPlaying, skipNext } from "./spotify";
import { genreTracks } from "./music";
import type { QueueItem, RoomState } from "./shared";

/** Lock in the next song when this much of the current song is left. */
const LOCK_WINDOW_MS = 25_000;
/** A queued song that still hasn't started after this long is treated as gone. */
const LOCK_TIMEOUT_MS = 15 * 60_000;
/** A song that's still on its way into the queue after this long never got there. */
const SENDING_TIMEOUT_MS = 15_000;
/** Guests seen within this window count as "in the room" for skip thresholds. */
const ACTIVE_WINDOW_MS = 2 * 60_000;
/**
 * Genre votes count for anyone seen in the session recently, even if their page is in the
 * background (e.g. the host is in the Spotify app), so a vote isn't lost when the screen locks.
 */
const GENRE_WINDOW_MS = 3 * 60 * 60_000;

type RequestRow = {
  id: string;
  guest_id: string | null;
  track_id: string;
  uri: string;
  name: string;
  artists: string;
  image: string | null;
  duration_ms: number | null;
  source: "guest" | "genre";
  status: "pending" | "queued" | "played" | "removed";
  created_at: string;
  queued_at: string | null;
};
type VoteRow = { request_id: string; guest_id: string; value: number };

function since(windowMs: number): string {
  return new Date(Date.now() - windowMs).toISOString();
}

export async function activeGuests(roomId: string, windowMs = ACTIVE_WINDOW_MS) {
  const { data, error } = await db()
    .from("guests")
    .select("id, nickname, is_host, genre_vote")
    .eq("room_id", roomId)
    .gte("last_seen_at", since(windowMs))
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data as { id: string; nickname: string; is_host: boolean; genre_vote: string | null }[];
}

export function skipVotesNeeded(room: Room, activeCount: number): number {
  return Math.max(1, Math.ceil(Math.max(activeCount, 1) * room.skip_ratio));
}

/**
 * Orders pending requests. Net votes come first; small boosts go to people who haven't
 * had a song played yet and to songs that have been waiting a while, so one loud voice
 * can't hog the queue.
 */
function rank(requests: RequestRow[], votes: VoteRow[], guestsWithPlays: Set<string>) {
  const now = Date.now();
  const tally = new Map<string, { score: number; ups: number; downs: number }>();
  for (const v of votes) {
    const t = tally.get(v.request_id) ?? { score: 0, ups: 0, downs: 0 };
    t.score += v.value;
    if (v.value > 0) t.ups++;
    else t.downs++;
    tally.set(v.request_id, t);
  }
  return requests
    .map((r) => {
      const t = tally.get(r.id) ?? { score: 0, ups: 0, downs: 0 };
      const waitedMin = (now - new Date(r.created_at).getTime()) / 60_000;
      const fairness = r.guest_id && !guestsWithPlays.has(r.guest_id) ? 0.5 : 0;
      const rankValue = t.score + fairness + Math.min(waitedMin * 0.05, 1);
      return { request: r, ...t, rankValue };
    })
    .sort(
      (a, b) =>
        b.rankValue - a.rankValue ||
        new Date(a.request.created_at).getTime() - new Date(b.request.created_at).getTime(),
    );
}

async function loadQueue(roomId: string) {
  const [pending, votes, history] = await Promise.all([
    db().from("requests").select("*").eq("room_id", roomId).eq("status", "pending"),
    db().from("votes").select("request_id, guest_id, value").eq("room_id", roomId),
    db().from("requests").select("guest_id").eq("room_id", roomId).in("status", ["queued", "played"]),
  ]);
  if (pending.error) throw pending.error;
  if (votes.error) throw votes.error;
  if (history.error) throw history.error;
  const guestsWithPlays = new Set(
    ((history.data ?? []) as { guest_id: string | null }[])
      .map((r) => r.guest_id)
      .filter((g): g is string => !!g),
  );
  return rank((pending.data ?? []) as RequestRow[], (votes.data ?? []) as VoteRow[], guestsWithPlays);
}

async function genreFallback(room: Room): Promise<RequestRow | null> {
  const guests = await activeGuests(room.id, GENRE_WINDOW_MS);
  const counts = new Map<string, number>();
  for (const g of guests) if (g.genre_vote) counts.set(g.genre_vote, (counts.get(g.genre_vote) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!top) return null;

  const { data: recent } = await db()
    .from("requests")
    .select("track_id")
    .eq("room_id", room.id)
    .order("created_at", { ascending: false })
    .limit(200);
  const seen = new Set<string>(((recent ?? []) as { track_id: string }[]).map((r) => r.track_id));
  if (room.now_playing) seen.add(room.now_playing.id);

  const tracks = (await genreTracks(room, top)).filter((t) => !seen.has(t.id));
  const track = tracks[Math.floor(Math.random() * tracks.length)];
  if (!track) return null;

  const { data, error } = await db()
    .from("requests")
    .insert({
      room_id: room.id,
      guest_id: null,
      track_id: track.id,
      uri: track.uri,
      name: track.name,
      artists: track.artists,
      image: track.image,
      duration_ms: track.duration_ms,
      source: "genre",
    })
    .select("*")
    .single();
  if (error?.code === "23505") {
    // Someone asked for this very song a moment ago, and a song has one waiting entry. Play that one.
    const { data: waiting } = await db()
      .from("requests")
      .select("*")
      .eq("room_id", room.id)
      .eq("track_id", track.id)
      .eq("status", "pending")
      .maybeSingle();
    return waiting as RequestRow | null;
  }
  if (error) throw error;
  return data as RequestRow;
}

/**
 * Picks the next song and locks it in. The engine and a skip can both be here at once, but the
 * database lets only one of them lock a song, so the other can't line up a second one.
 */
async function lockNext(room: Room): Promise<RequestRow | "nothing" | "taken"> {
  const ranked = await loadQueue(room.id);
  // Songs the room has voted down (net negative) are passed over.
  const next = ranked.find((r) => r.score >= 0)?.request ?? (await genreFallback(room));
  if (!next) return "nothing";
  await db().from("requests").update({ queued_at: new Date().toISOString() }).eq("id", next.id);
  const { data } = await db()
    .from("rooms")
    .update({ locked_request_id: next.id })
    .eq("id", room.id)
    .is("locked_request_id", null)
    .select("id");
  if (!data?.length) return "taken";
  // The host may have removed it in the meantime.
  const { data: still } = await db().from("requests").select("status").eq("id", next.id).maybeSingle();
  if (still?.status === "pending") return next;
  await unlock(room.id, next.id);
  return "taken";
}

async function unlock(roomId: string, requestId: string): Promise<void> {
  await db().from("rooms").update({ locked_request_id: null }).eq("id", roomId).eq("locked_request_id", requestId);
}

/** Puts a locked-in song in the host's Spotify queue. If Spotify refuses, it goes back on the list. */
async function sendToSpotify(room: Room, next: RequestRow): Promise<void> {
  try {
    await addToQueue(room.id, next.uri);
  } catch (err) {
    await unlock(room.id, next.id);
    throw err;
  }
  await db().from("requests").update({ status: "queued" }).eq("id", next.id);
}

/**
 * The queue engine. Called on every state poll but runs at most once every few seconds
 * per room. Reads what Spotify is playing, marks finished requests, and near the end of
 * each song pushes the top-voted request into the host's Spotify queue.
 */
export async function tick(room: Room): Promise<Room> {
  if (room.ended_at) return room;
  const { data: claimed, error: claimError } = await db().rpc("claim_tick", {
    p_room_id: room.id,
    p_interval_seconds: 4,
  });
  if (claimError || !claimed) return room;
  return room.provider === "youtube" ? tickPlayerRoom(room) : tickSpotify(room);
}

/**
 * The locked-in song and whether it has been sent to the player yet. Lets go of one that has played,
 * or has been waiting too long (e.g. the host cleared their queue).
 */
async function checkLock(room: Room): Promise<{ id: string; sent: boolean } | null> {
  const id = room.locked_request_id;
  if (!id) return null;
  const { data: locked } = await db().from("requests").select("status, queued_at").eq("id", id).maybeSingle();
  const waited = locked?.queued_at ? Date.now() - new Date(locked.queued_at).getTime() : 0;
  if (locked?.status === "queued" && waited <= LOCK_TIMEOUT_MS) return { id, sent: true };
  if (locked?.status === "pending" && waited <= SENDING_TIMEOUT_MS) return { id, sent: false };
  if (locked?.status === "queued") {
    await db().from("requests").update({ status: "played", played_at: new Date().toISOString() }).eq("id", id);
  }
  await unlock(room.id, id);
  return null;
}

/** A new song starts with no skip votes, so votes from the last time it played don't count again. */
async function clearSkipVotes(roomId: string): Promise<void> {
  await db().from("skip_votes").delete().eq("room_id", roomId);
}

/**
 * YouTube rooms: the host's page is the player and reports progress. Near the end of a
 * song we lock in the winner so everyone sees "up next"; the host page then asks
 * /advance for it when the video ends.
 */
async function tickPlayerRoom(room: Room): Promise<Room> {
  try {
    const nowIso = new Date().toISOString();
    let lockedId = (await checkLock(room))?.id ?? null;
    const np = room.now_playing;
    const fresh = np && Date.now() - new Date(np.fetched_at).getTime() < 60_000;
    if (np && fresh && np.is_playing && !lockedId && room.voting_open && np.duration_ms > 0) {
      const progress = np.progress_ms + (Date.now() - new Date(np.fetched_at).getTime());
      if (np.duration_ms - progress < LOCK_WINDOW_MS) {
        const next = await lockNext(room);
        if (typeof next === "object") {
          // Unless the video just ended and the host's page has already taken it.
          await db().from("requests").update({ status: "queued" }).eq("id", next.id).eq("status", "pending");
          lockedId = next.id;
        }
      }
    }
    await db().from("rooms").update({ last_active_at: nowIso }).eq("id", room.id);
    return { ...room, locked_request_id: lockedId, last_active_at: nowIso };
  } catch (err) {
    console.error("tick failed", room.code, err);
    return room;
  }
}

/**
 * Host page asks for the next song when a video ends or is skipped. Plays the locked-in winner, or
 * picks one now. `moved` is false when another request got there first: then `track` is what's on.
 */
export async function advance(room: Room): Promise<{ track: NowPlaying | null; moved: boolean }> {
  const nowIso = new Date().toISOString();
  let next = await lockedSong(room.id);
  let lockedHere = false;
  for (let tries = 0; !next && tries < 3; tries++) {
    const picked = await lockNext(room);
    if (picked === "nothing") break;
    lockedHere = picked !== "taken";
    next = picked === "taken" ? await lockedSong(room.id) : picked;
  }
  const track: NowPlaying | null = next && {
    id: next.track_id,
    play_id: next.id,
    uri: next.uri,
    name: next.name,
    artists: next.artists,
    image: next.image,
    duration_ms: next.duration_ms ?? 0,
    progress_ms: 0,
    is_playing: true,
    fetched_at: nowIso,
  };

  // Only one request can move the room on from a play, so asking twice never skips a song.
  const from = room.now_playing?.play_id;
  const step = db()
    .from("rooms")
    .update({ now_playing: track, last_skipped_track_id: null, last_active_at: nowIso })
    .eq("id", room.id);
  const { data: moved, error } = await (
    from ? step.eq("now_playing->>play_id", from) : step.is("now_playing->>play_id", null)
  ).select("id");
  if (error) throw error;
  if (!moved?.length) {
    if (next && lockedHere) await unlock(room.id, next.id);
    const { data: fresh } = await db().from("rooms").select("now_playing").eq("id", room.id).single();
    return { track: (fresh?.now_playing as NowPlaying | null) ?? null, moved: false };
  }

  if (next) {
    await db().from("requests").update({ status: "played", played_at: nowIso }).eq("id", next.id);
    await unlock(room.id, next.id);
  }
  await clearSkipVotes(room.id);
  return { track, moved: true };
}

/** The song that's locked in right now, as the database has it. */
async function lockedSong(roomId: string): Promise<RequestRow | null> {
  const { data: room } = await db().from("rooms").select("locked_request_id").eq("id", roomId).maybeSingle();
  if (!room?.locked_request_id) return null;
  const { data } = await db().from("requests").select("*").eq("id", room.locked_request_id).maybeSingle();
  const locked = data as RequestRow | null;
  if (locked && ["pending", "queued"].includes(locked.status)) return locked;
  await unlock(roomId, room.locked_request_id);
  return null;
}

/** Progress report from the host's player. */
export async function reportPlayer(
  room: Room,
  report: { videoId: string; playId?: string; positionMs: number; durationMs: number; playing: boolean },
) {
  const np = room.now_playing;
  if (!np || np.id !== report.videoId) return;
  if (report.playId && np.play_id && report.playId !== np.play_id) return; // the same video, but the play before
  const updated: NowPlaying = {
    ...np,
    progress_ms: Math.max(0, Math.round(report.positionMs)),
    duration_ms: report.durationMs > 0 ? Math.round(report.durationMs) : np.duration_ms,
    is_playing: report.playing,
    fetched_at: new Date().toISOString(),
  };
  // Only if nothing changed since we looked, so a report that arrives late can't put an old video back.
  await db()
    .from("rooms")
    .update({ now_playing: updated })
    .eq("id", room.id)
    .eq("now_playing->>fetched_at", np.fetched_at);
}

/** True when the song that was on has gone back to its start since we last looked. */
function startedOver(before: NowPlaying | null, playing: { progress_ms: number }): boolean {
  if (!before) return false;
  const since = Date.now() - new Date(before.fetched_at).getTime();
  const wentBack = playing.progress_ms < before.progress_ms + since - 2_000;
  return wentBack && playing.progress_ms < since + 2_000;
}

async function tickSpotify(room: Room): Promise<Room> {
  try {
    const playing = await currentlyPlaying(room.id);
    const nowIso = new Date().toISOString();
    const nowPlaying: NowPlaying | null = playing
      ? { ...playing.track, progress_ms: playing.progress_ms, is_playing: playing.is_playing, fetched_at: nowIso }
      : null;

    let newSong = !!playing && playing.track.id !== room.now_playing?.id;
    if (playing && (newSong || startedOver(room.now_playing, playing))) {
      // If it was one we queued, mark it played.
      const { data: started } = await db()
        .from("requests")
        .update({ status: "played", played_at: nowIso })
        .eq("room_id", room.id)
        .eq("status", "queued")
        .eq("track_id", playing.track.id)
        .select("id");
      // The same song from the start is only a new song if someone asked for it again.
      // Otherwise the host just played it from the start.
      if (started?.length) newSong = true;
      if (newSong) await clearSkipVotes(room.id);
    }

    let lockedId = (await checkLock(room))?.id ?? null;

    if (playing && playing.is_playing && !lockedId && room.voting_open) {
      const remaining = playing.track.duration_ms - playing.progress_ms;
      if (remaining < LOCK_WINDOW_MS) {
        const next = await lockNext(room);
        if (typeof next === "object") {
          await sendToSpotify(room, next);
          lockedId = next.id;
        }
      }
    }

    const updates = {
      now_playing: nowPlaying,
      last_active_at: nowIso,
      // Forget the last skip, so a song that was skipped before can be skipped again.
      ...(newSong && { last_skipped_track_id: null }),
    };
    await db().from("rooms").update(updates).eq("id", room.id);
    return { ...room, ...updates, locked_request_id: lockedId };
  } catch (err) {
    console.error("tick failed", room.code, err);
    return room;
  }
}

/**
 * True when someone pressed skip on a screen that still showed the song before. The button sends what
 * they saw; pages opened before an update don't.
 */
export function pressedForAnOldSong(room: Room, seen: { trackId?: unknown; playId?: unknown }): boolean {
  const on = room.now_playing;
  if (typeof seen.trackId === "string" && seen.trackId !== on?.id) return true;
  return typeof seen.playId === "string" && seen.playId !== on?.play_id;
}

/** Counts a skip vote and skips the song if enough of the room wants it gone. */
export async function voteSkip(room: Room, guest: Guest): Promise<{ skipped: boolean }> {
  const track = room.now_playing;
  if (!track) return { skipped: false };
  await db()
    .from("skip_votes")
    .upsert({ room_id: room.id, track_id: track.id, guest_id: guest.id }, { ignoreDuplicates: true });
  const [{ count }, guests] = await Promise.all([
    db()
      .from("skip_votes")
      .select("guest_id", { count: "exact", head: true })
      .eq("room_id", room.id)
      .eq("track_id", track.id),
    activeGuests(room.id),
  ]);
  if ((count ?? 0) < skipVotesNeeded(room, guests.length)) return { skipped: false };
  try {
    return { skipped: await forceSkip(room, track.id) };
  } catch (err) {
    // Take this vote back, or pressing Skip again would only remove it instead of retrying.
    await db()
      .from("skip_votes")
      .delete()
      .eq("room_id", room.id)
      .eq("track_id", track.id)
      .eq("guest_id", guest.id);
    throw err;
  }
}

/** Short pause so Spotify has taken the queued song before we ask it to skip. */
const QUEUE_SETTLE_MS = 400;

/**
 * Makes sure the room's next song is in the host's Spotify queue, so skipping plays it
 * rather than whatever comes next in the host's playlist or album.
 */
async function queueNextBeforeSkip(room: Room): Promise<void> {
  const nowIso = new Date().toISOString();
  // Hold off the background tick for a few seconds so it doesn't queue a second song.
  await db().from("room_secrets").update({ last_tick_at: nowIso }).eq("room_id", room.id);

  for (let tries = 0; tries < 10; tries++) {
    const { data: fresh } = await db()
      .from("rooms")
      .select("locked_request_id, voting_open")
      .eq("id", room.id)
      .maybeSingle();
    const current = { ...room, ...(fresh ?? {}) } as Room;
    if (!current.voting_open) return;
    const locked = await checkLock(current);
    if (locked?.sent && tries === 0) return; // already in Spotify's queue

    const next = locked ? "taken" : await lockNext(current);
    if (next === "nothing") return;
    if (typeof next === "object") await sendToSpotify(room, next);
    await new Promise((resolve) => setTimeout(resolve, QUEUE_SETTLE_MS));
    // If the engine had started just before, wait until it has sent its song.
    if (next !== "taken" || locked?.sent) return;
  }
}

/** Forgets that a song was skipped, so the next press can skip it. */
async function releaseSkip(roomId: string, trackId: string): Promise<void> {
  await db()
    .from("rooms")
    .update({ last_skipped_track_id: null })
    .eq("id", roomId)
    .eq("last_skipped_track_id", trackId);
}

/** Lets the next poll re-read Spotify straight away. */
async function readSpotifySoon(roomId: string): Promise<void> {
  await db().from("room_secrets").update({ last_tick_at: null }).eq("room_id", roomId);
}

export async function forceSkip(room: Room, trackId: string): Promise<boolean> {
  // Only one press at a time gets past here, so two quick presses skip once.
  const { data: claimed } = await db().rpc("claim_skip", { p_room_id: room.id, p_track_id: trackId });
  if (!claimed) return false;
  // A late press can land just after the next song started. Don't skip that one too.
  const { data: fresh } = await db().from("rooms").select("now_playing").eq("id", room.id).maybeSingle();
  if (fresh && (fresh.now_playing as NowPlaying | null)?.id !== trackId) {
    await releaseSkip(room.id, trackId);
    return false;
  }
  // YouTube rooms: the host's player sees the skip signal on its next poll and advances.
  if (room.provider === "youtube") return true;
  // The app only hears about a new song a few seconds after it starts, so ask Spotify what's on now.
  const playing = await currentlyPlaying(room.id).catch(() => null);
  if (playing && playing.track.id !== trackId) {
    await releaseSkip(room.id, trackId);
    await readSpotifySoon(room.id);
    return false;
  }
  const endsAt = playing?.is_playing ? Date.now() + playing.track.duration_ms - playing.progress_ms : Infinity;
  // Spotify only gets our pick in the last few seconds of a song. A skip before then would
  // jump to the next song in the host's own playlist, so put the room's pick in first.
  try {
    await queueNextBeforeSkip(room);
  } catch (err) {
    console.error("couldn't queue the next song before skipping", room.code, err);
  }
  // If the song ended by itself meanwhile, the room's pick is already on.
  if (Date.now() >= endsAt) {
    await readSpotifySoon(room.id);
    return true;
  }
  try {
    await skipNext(room.id);
  } catch (err) {
    await releaseSkip(room.id, trackId);
    throw err;
  }
  await readSpotifySoon(room.id);
  return true;
}

export async function buildState(room: Room, guest: Guest): Promise<RoomState> {
  const nowIso = new Date().toISOString();
  // Someone coming back after a long time away (e.g. yesterday's tab waking up) starts with no
  // genre pick, so an old pick doesn't quietly start steering the music again.
  const away = Date.now() - new Date(guest.last_seen_at).getTime() > GENRE_WINDOW_MS;
  if (away && guest.genre_vote) guest = { ...guest, genre_vote: null };
  await db()
    .from("guests")
    .update(away ? { last_seen_at: nowIso, genre_vote: null } : { last_seen_at: nowIso })
    .eq("id", guest.id);

  const [ranked, guests, genreVoters, myVotes, skipVotes, myPending, locked, allGuests] = await Promise.all([
    loadQueue(room.id),
    activeGuests(room.id),
    activeGuests(room.id, GENRE_WINDOW_MS),
    db().from("votes").select("request_id, value").eq("room_id", room.id).eq("guest_id", guest.id),
    room.now_playing
      ? db().from("skip_votes").select("guest_id").eq("room_id", room.id).eq("track_id", room.now_playing.id)
      : Promise.resolve({ data: [] as { guest_id: string }[] }),
    db()
      .from("requests")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id)
      .eq("guest_id", guest.id)
      .eq("status", "pending"),
    room.locked_request_id
      ? db().from("requests").select("*").eq("id", room.locked_request_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db().from("guests").select("id, nickname").eq("room_id", room.id),
  ]);

  const names = new Map<string, string>(
    ((allGuests.data ?? []) as { id: string; nickname: string }[]).map((g) => [g.id, g.nickname]),
  );
  const mine = new Map<string, number>(
    ((myVotes.data ?? []) as { request_id: string; value: number }[]).map((v) => [v.request_id, v.value]),
  );
  const skippers = ((skipVotes.data ?? []) as { guest_id: string }[]).map((s) => s.guest_id);

  const queue: QueueItem[] = ranked.map((r) => ({
    id: r.request.id,
    track_id: r.request.track_id,
    name: r.request.name,
    artists: r.request.artists,
    image: r.request.image,
    duration_ms: r.request.duration_ms,
    requested_by: r.request.guest_id ? names.get(r.request.guest_id) ?? "Someone" : null,
    source: r.request.source,
    score: r.score,
    ups: r.ups,
    downs: r.downs,
    my_vote: (mine.get(r.request.id) ?? 0) as -1 | 0 | 1,
    mine: r.request.guest_id === guest.id,
  }));

  const genreCounts = new Map<string, number>();
  for (const g of genreVoters) if (g.genre_vote) genreCounts.set(g.genre_vote, (genreCounts.get(g.genre_vote) ?? 0) + 1);

  const lockedRow = locked.data as RequestRow | null;
  const np = room.now_playing;

  return {
    room: {
      code: room.code,
      name: room.name,
      mode: room.mode,
      provider: room.provider,
      skip_signal: !!np && room.last_skipped_track_id === np.id,
      data_saver: room.data_saver,
      locked: room.locked,
      host_display_name: room.host_display_name,
      voting_open: room.voting_open,
      skip_ratio: room.skip_ratio,
      max_pending_per_guest: room.max_pending_per_guest,
      ended: !!room.ended_at,
    },
    me: {
      id: guest.id,
      nickname: guest.nickname,
      is_host: guest.is_host,
      genre_vote: guest.genre_vote,
      pending: myPending.count ?? 0,
    },
    now_playing: np
      ? {
          id: np.id,
          play_id: np.play_id ?? null,
          name: np.name,
          artists: np.artists,
          image: np.image,
          duration_ms: np.duration_ms,
          progress_ms: np.progress_ms,
          is_playing: np.is_playing,
          fetched_at: np.fetched_at,
        }
      : null,
    up_next:
      lockedRow && lockedRow.status === "queued"
        ? {
            id: lockedRow.id,
            track_id: lockedRow.track_id,
            name: lockedRow.name,
            artists: lockedRow.artists,
            image: lockedRow.image,
            duration_ms: lockedRow.duration_ms,
            requested_by: lockedRow.guest_id ? names.get(lockedRow.guest_id) ?? "Someone" : null,
          }
        : null,
    queue,
    skip: {
      votes: skippers.length,
      needed: skipVotesNeeded(room, guests.length),
      mine: skippers.includes(guest.id),
    },
    genres: [...genreCounts.entries()]
      .map(([genre, votes]) => ({ genre, votes }))
      .sort((a, b) => b.votes - a.votes),
    guests: guests.map((g) => ({ id: g.id, nickname: g.nickname, is_host: g.is_host })),
  };
}
