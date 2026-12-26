import { NextResponse } from "next/server";
import { db, jsonError, readJson, requireGuest, tooMany, withinLimit, type Guest, type Room } from "@/lib/server";
import { trackFor, validTrackId } from "@/lib/music";

export const dynamic = "force-dynamic";

/** Votes for a song that's already waiting. False if it isn't waiting (any more). */
async function voteForWaiting(room: Room, guest: Guest, trackId: string): Promise<boolean> {
  const { data: waiting } = await db()
    .from("requests")
    .select("id")
    .eq("room_id", room.id)
    .eq("track_id", trackId)
    .eq("status", "pending")
    .limit(1)
    .maybeSingle();
  if (!waiting) return false;
  await db().from("votes").upsert({ request_id: waiting.id, guest_id: guest.id, room_id: room.id, value: 1 });
  return true;
}

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const auth = await requireGuest(code);
  if ("response" in auth) return auth.response;
  const { room, guest } = auth;

  if (!(await withinLimit(`req:${guest.id}`, 60, 10))) return tooMany();
  if (!room.voting_open && !guest.is_host) return jsonError(403, "The host has paused requests");

  const trackId = String((await readJson(req)).trackId ?? "");
  if (!validTrackId(room, trackId)) return jsonError(400, "Unknown song");

  // Already requested? Count it as an upvote instead of a duplicate.
  if (await voteForWaiting(room, guest, trackId)) return NextResponse.json({ ok: true, duplicate: true });

  if (!guest.is_host) {
    const { count } = await db()
      .from("requests")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id)
      .eq("guest_id", guest.id)
      .eq("status", "pending");
    if ((count ?? 0) >= room.max_pending_per_guest) {
      return jsonError(
        429,
        `You already have ${room.max_pending_per_guest} song${room.max_pending_per_guest === 1 ? "" : "s"} waiting. Wait for one to play.`,
      );
    }
  }

  let track;
  try {
    track = await trackFor(room, trackId);
  } catch (err) {
    console.error(err);
    track = null;
  }
  if (!track) return jsonError(400, "Couldn't find that song");

  const { id, uri, name, artists, image, duration_ms } = track;
  const add = () =>
    db()
      .from("requests")
      .insert({ room_id: room.id, guest_id: guest.id, track_id: id, uri, name, artists, image, duration_ms })
      .select("id")
      .single();
  let { data, error } = await add();
  // The database keeps one waiting entry per song, so someone else got there a moment before us.
  if (error?.code === "23505") {
    if (await voteForWaiting(room, guest, id)) return NextResponse.json({ ok: true, duplicate: true });
    ({ data, error } = await add()); // and theirs has just stopped waiting
  }
  if (error || !data) return jsonError(500, "Couldn't add your request");

  await db().from("votes").insert({ request_id: data.id, guest_id: guest.id, room_id: room.id, value: 1 });
  return NextResponse.json({ ok: true });
}
