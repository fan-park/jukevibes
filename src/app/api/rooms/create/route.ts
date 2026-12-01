import { NextResponse } from "next/server";
import { appUrl, clientKey, db, newRoomCode, randomToken, setGuestCookie, sha256, withinLimit } from "@/lib/server";

export const dynamic = "force-dynamic";

function fail(reason: string) {
  return NextResponse.redirect(`${appUrl()}/?error=${encodeURIComponent(reason)}`, 303);
}

/** Starts a YouTube session. No login needed: the host's browser is the player. */
export async function GET(req: Request) {
  if (!(await withinLimit(`create:${await clientKey()}`, 3600, 10))) {
    return fail("You've started a lot of sessions. Try again in an hour.");
  }
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") === "party" ? "party" : "car";
  const hostName = (url.searchParams.get("name") ?? "").trim().replace(/\s+/g, " ").slice(0, 24) || "Host";

  let room: { id: string; code: string } | null = null;
  for (let attempt = 0; attempt < 6 && !room; attempt++) {
    const { data, error } = await db()
      .from("rooms")
      .insert({
        code: newRoomCode(),
        name: `${hostName.split(" ")[0]}'s ${mode === "party" ? "party" : "ride"}`,
        mode,
        provider: "youtube",
        // Cars run on mobile data; parties are usually on Wi-Fi with a TV.
        data_saver: mode === "car",
        host_display_name: hostName,
        skip_ratio: mode === "party" ? 0.6 : 0.5,
        max_pending_per_guest: mode === "party" ? 1 : 2,
      })
      .select("id, code")
      .single();
    if (!error) room = data;
    else if (error.code !== "23505") {
      console.error(error);
      return fail("Couldn't create the session.");
    }
  }
  if (!room) return fail("Couldn't create the session.");

  const token = randomToken();
  const { data: guest, error: guestError } = await db()
    .from("guests")
    .insert({ room_id: room.id, nickname: hostName, is_host: true, token_hash: sha256(token) })
    .select("id")
    .single();
  const { error: secretError } = await db()
    .from("room_secrets")
    .insert({ room_id: room.id, host_token_hash: sha256(token) });
  if (guestError || secretError || !guest) {
    console.error(guestError ?? secretError);
    await db().from("rooms").delete().eq("id", room.id);
    return fail("Couldn't create the session.");
  }

  await setGuestCookie(room.code, guest.id, token);
  return NextResponse.redirect(`${appUrl()}/host/${room.code}`, 303);
}
