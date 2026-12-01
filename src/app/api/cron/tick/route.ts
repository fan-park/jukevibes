import { NextResponse } from "next/server";
import { tick } from "@/lib/engine";
import { db, type Room } from "@/lib/server";

export const dynamic = "force-dynamic";

/** How long after the last guest was seen a room keeps being driven by the server. */
const ACTIVE_HOURS = 3;

/**
 * The database's pg_cron job creates a fresh one-time code (cron_nonces) for every call and
 * sends it as the bearer token. We accept it only if we can delete it here, so a code can't
 * be reused and there is no long-lived shared secret to leak.
 */
async function authorised(req: Request): Promise<boolean> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!/^[0-9a-f]{48}$/.test(token)) return false;
  const { data } = await db()
    .from("cron_nonces")
    .delete()
    .eq("nonce", token)
    .gte("created_at", new Date(Date.now() - 60_000).toISOString())
    .select("nonce");
  return (data?.length ?? 0) === 1;
}

/**
 * Called every few seconds by a Supabase pg_cron job, so songs get queued even when
 * nobody has the page open (e.g. the host is in the Spotify app or the phone is locked).
 */
export async function POST(req: Request) {
  if (!(await authorised(req))) return NextResponse.json({ error: "unauthorised" }, { status: 401 });

  const since = new Date(Date.now() - ACTIVE_HOURS * 3_600_000).toISOString();
  const { data: active, error } = await db().from("guests").select("room_id").gte("last_seen_at", since);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const roomIds = [...new Set((active ?? []).map((g: { room_id: string }) => g.room_id))];
  if (roomIds.length === 0) return NextResponse.json({ rooms: 0 });

  const { data: rooms } = await db().from("rooms").select("*").in("id", roomIds).is("ended_at", null);
  await Promise.all(((rooms ?? []) as Room[]).map((r) => tick({ ...r, skip_ratio: Number(r.skip_ratio) })));
  return NextResponse.json({ rooms: rooms?.length ?? 0 });
}
