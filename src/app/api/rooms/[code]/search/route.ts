import { NextResponse } from "next/server";
import { clientKey, jsonError, requireGuest, tooMany, withinLimit } from "@/lib/server";
import { searchFor } from "@/lib/music";
import { YouTubeQuotaError } from "@/lib/youtube";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const auth = await requireGuest(code);
  if ("response" in auth) return auth.response;

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ tracks: [] });
  if (!(await withinLimit(`search:${auth.guest.id}`, 60, 15))) return tooMany("Too many searches. Wait a minute.");
  try {
    return NextResponse.json({ tracks: await searchFor(auth.room, q, await clientKey()) });
  } catch (err) {
    console.error(err);
    if (err instanceof YouTubeQuotaError) {
      return jsonError(503, err.message);
    }
    return jsonError(502, `${auth.room.provider === "youtube" ? "YouTube" : "Spotify"} search isn't working right now`);
  }
}
