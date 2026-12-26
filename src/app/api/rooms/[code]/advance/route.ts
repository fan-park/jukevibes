import { NextResponse } from "next/server";
import { advance } from "@/lib/engine";
import { jsonError, readJson, requireGuest } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * YouTube rooms: the host's player asks what to play next. It says which video it was on (`after`),
 * so asking twice for the same step, on a bad signal or from an old screen, gives the same song
 * and doesn't skip one. Pages opened before an update don't send it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const auth = await requireGuest(code, { host: true });
  if ("response" in auth) return auth.response;
  if (auth.room.provider !== "youtube") return jsonError(400, "Only for YouTube sessions");
  const { after } = await readJson(req);
  const on = auth.room.now_playing;
  if (after !== undefined && after !== (on?.id ?? null)) return NextResponse.json({ track: on, moved: false });
  try {
    return NextResponse.json({ track: await advance(auth.room), moved: true });
  } catch (err) {
    console.error(err);
    return jsonError(500, "Couldn't pick the next song");
  }
}
