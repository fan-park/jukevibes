import { NextResponse } from "next/server";
import { advance } from "@/lib/engine";
import { jsonError, requireGuest } from "@/lib/server";

export const dynamic = "force-dynamic";

/** YouTube rooms: the host's player asks what to play next. */
export async function POST(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const auth = await requireGuest(code, { host: true });
  if ("response" in auth) return auth.response;
  if (auth.room.provider !== "youtube") return jsonError(400, "Only for YouTube sessions");
  try {
    return NextResponse.json({ track: await advance(auth.room) });
  } catch (err) {
    console.error(err);
    return jsonError(500, "Couldn't pick the next song");
  }
}
