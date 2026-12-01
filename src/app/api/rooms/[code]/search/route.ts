import { NextResponse } from "next/server";
import { jsonError, requireGuest } from "@/lib/server";
import { searchFor } from "@/lib/music";
import { YouTubeQuotaError } from "@/lib/youtube";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const auth = await requireGuest(code);
  if ("response" in auth) return auth.response;

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ tracks: [] });
  try {
    return NextResponse.json({ tracks: await searchFor(auth.room, q) });
  } catch (err) {
    console.error(err);
    if (err instanceof YouTubeQuotaError) {
      return jsonError(503, "YouTube search has hit its daily limit. Songs already searched today still work.");
    }
    return jsonError(502, `${auth.room.provider === "youtube" ? "YouTube" : "Spotify"} search isn't working right now`);
  }
}
