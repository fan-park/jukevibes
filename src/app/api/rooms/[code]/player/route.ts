import { NextResponse } from "next/server";
import { reportPlayer } from "@/lib/engine";
import { jsonError, readJson, requireGuest } from "@/lib/server";

export const dynamic = "force-dynamic";

/** YouTube rooms: the host's player reports where it is in the current video. */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const auth = await requireGuest(code, { host: true });
  if ("response" in auth) return auth.response;
  if (auth.room.provider !== "youtube") return jsonError(400, "Only for YouTube sessions");

  const body = await readJson(req);
  const videoId = String(body.videoId ?? "");
  const positionMs = Number(body.positionMs);
  const durationMs = Number(body.durationMs);
  if (!videoId || !Number.isFinite(positionMs)) return jsonError(400, "Bad report");

  await reportPlayer(auth.room, {
    videoId,
    playId: typeof body.playId === "string" ? body.playId : undefined,
    positionMs,
    durationMs: Number.isFinite(durationMs) ? durationMs : 0,
    playing: body.playing === true,
  });
  return NextResponse.json({ ok: true });
}
