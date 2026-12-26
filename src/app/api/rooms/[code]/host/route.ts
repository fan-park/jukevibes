import { NextResponse } from "next/server";
import { forceSkip, pressedForAnOldSong } from "@/lib/engine";
import { db, endRoom, jsonError, readJson, requireGuest } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Host-only controls: skip, remove a request or a guest, change settings, end the session. */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const auth = await requireGuest(code, { host: true });
  if ("response" in auth) return auth.response;
  const { room } = auth;
  const body = await readJson(req);

  switch (body.action) {
    case "skip": {
      if (!room.now_playing) return jsonError(409, "Nothing is playing");
      if (pressedForAnOldSong(room, body)) return jsonError(409, "That song is already over");
      try {
        if (!(await forceSkip(room, room.now_playing.id))) return jsonError(409, "Already skipped. Give it a moment");
      } catch (err) {
        console.error(err);
        return jsonError(502, "Spotify didn't skip. Is Spotify open on your phone?");
      }
      return NextResponse.json({ ok: true });
    }
    case "remove": {
      const requestId = String(body.requestId ?? "");
      const { data: removed } = await db()
        .from("requests")
        .update({ status: "removed" })
        .eq("id", requestId)
        .eq("room_id", room.id)
        .eq("status", "pending")
        .select("id");
      // A song that's locked in may already be on its way to the player.
      const { data: now } = await db().from("rooms").select("locked_request_id").eq("id", room.id).single();
      if (!removed?.length || now?.locked_request_id === requestId) {
        return jsonError(409, "Too late to remove that song. It's no longer on the list");
      }
      return NextResponse.json({ ok: true });
    }
    case "settings": {
      const updates: Record<string, unknown> = {};
      if (typeof body.voting_open === "boolean") updates.voting_open = body.voting_open;
      if (typeof body.data_saver === "boolean") updates.data_saver = body.data_saver;
      if (typeof body.locked === "boolean") updates.locked = body.locked;
      if (body.mode === "car" || body.mode === "party") updates.mode = body.mode;
      const ratio = Number(body.skip_ratio);
      if (Number.isFinite(ratio) && ratio > 0 && ratio <= 1) updates.skip_ratio = ratio;
      const max = Number(body.max_pending_per_guest);
      if (Number.isInteger(max) && max >= 1 && max <= 10) updates.max_pending_per_guest = max;
      if (typeof body.name === "string" && body.name.trim()) updates.name = body.name.trim().slice(0, 40);
      if (Object.keys(updates).length) await db().from("rooms").update(updates).eq("id", room.id);
      return NextResponse.json({ ok: true });
    }
    case "kick": {
      // Removes the guest and everything they did: votes, skip votes, waiting requests.
      const guestId = String(body.guestId ?? "");
      const { data: target } = await db()
        .from("guests")
        .select("id, is_host")
        .eq("id", guestId)
        .eq("room_id", room.id)
        .maybeSingle();
      if (!target) return jsonError(404, "That person isn't in this session");
      if (target.is_host) return jsonError(400, "You can't remove the host");
      await db()
        .from("requests")
        .update({ status: "removed" })
        .eq("room_id", room.id)
        .eq("guest_id", guestId)
        .eq("status", "pending");
      await db().from("guests").delete().eq("id", guestId).eq("room_id", room.id);
      return NextResponse.json({ ok: true });
    }
    case "end": {
      await endRoom(room.id);
      return NextResponse.json({ ok: true });
    }
    default:
      return jsonError(400, "Unknown action");
  }
}
