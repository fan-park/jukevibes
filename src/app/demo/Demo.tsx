"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const NewRoom = dynamic(() => import("@/components/RoomView"), { ssr: false });
const OldRoom = dynamic(() => import("./old/Old"), { ssr: false });

const cover = (a: string, b: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="56" height="56" fill="url(#g)"/></svg>`,
  )}`;

function install(p: Record<string, string>) {
  const isHost = p.as === "host";
  const youtube = p.on !== "spotify";
  const song = (id: string, name: string, artists: string, by: string, ups: number, downs: number, a: string, b: string, mine = false) => ({
    id, track_id: id, name, artists, image: cover(a, b), duration_ms: 200000, requested_by: by,
    source: by ? "guest" : "genre", score: ups - downs, ups, downs, my_vote: mine ? 1 : 0, mine,
  });
  const me = isHost ? "h" : "g1";
  let queue: any[] = [
    song("a", "Midnight on the N3", "The Umgeni Set", "Priya", 4, 0, "#5b8cff", "#a05bff"),
    song("b", "Marine Parade", "Sunday Skaters", "Thabo", 3, 1, "#ff8a3d", "#ffd23d"),
    song("c", "Bunny Chow Blues", "Kesh & the Quarters", isHost ? "Leo" : "Mia", 1, 0, "#7cf2b4", "#2b9ed8", !isHost),
    song("d", "A Very Long Song Title That Has To Be Cut Off Somewhere (Extended Mix)", "A Band With A Long Name Too, Featuring Someone Else", "Leo", 1, 1, "#ff5d8f", "#7a1fa2"),
    song("e", "Load Shedding Lullaby", "Stage Six", "", 0, 0, "#444a5e", "#9aa3b8"),
    song("f", "Umhlanga Lights", "Coastal Drift", "Thabo", 0, 0, "#1fa28a", "#d8e36b"),
    song("g", "Last One Home", "Kloof Street Choir", "Priya", 0, 1, "#d8572b", "#5a1a1a"),
  ].slice(0, p.songs ? Number(p.songs) : 7);
  let np: any =
    p.playing === "none"
      ? null
      : youtube
        ? { id: "SkCDO2G7cyc", name: "Sorry Batswadi Baka (Official Music Video)", artists: "DJ Maphorisa, XDuppy", image: cover("#ffb13d", "#1c6f8c"), duration_ms: 275000, progress_ms: 96000, is_playing: p.paused !== "1" }
        : { id: "n0", name: "Golden Mile", artists: "Sunday Skaters", image: cover("#ffb13d", "#1c6f8c"), duration_ms: 212000, progress_ms: 96000, is_playing: p.paused !== "1" };
  const room: any = {
    code: "K7M2QX", name: p.name || "Sam's ride", mode: "car", provider: youtube ? "youtube" : "spotify", skip_signal: false,
    data_saver: true, locked: p.locked === "1", host_display_name: "Sam", voting_open: true, skip_ratio: 0.5, max_pending_per_guest: 2, ended: false,
  };
  let skip = { votes: 1, needed: 3, mine: false };
  let genre: string | null = null;
  const rank = () => queue.sort((x, y) => y.ups - y.downs - (x.ups - x.downs));
  const next = () => {
    const q = queue.shift();
    if (q) np = { id: q.track_id, name: q.name, artists: q.artists, image: q.image, duration_ms: 200000, progress_ms: 0, is_playing: true };
    skip = { votes: 0, needed: 3, mine: false };
  };
  const real = window.fetch.bind(window);
  window.fetch = async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (!url.startsWith("/api/rooms/")) return real(input, init);
    const action = url.split("/")[4].split("?")[0];
    const body = init?.body ? JSON.parse(init.body) : {};
    const ok = (x: any = { ok: true }) => new Response(JSON.stringify(x), { headers: { "Content-Type": "application/json" } });
    if (action === "vote") {
      const q = queue.find((x) => x.id === body.requestId);
      if (q.my_vote === 1) q.ups--;
      if (q.my_vote === -1) q.downs--;
      if (body.value === 1) q.ups++;
      if (body.value === -1) q.downs++;
      q.my_vote = body.value;
      rank();
    }
    if (action === "skip") skip = { ...skip, mine: !skip.mine, votes: skip.votes + (skip.mine ? -1 : 1) };
    if (action === "genre") genre = body.genre;
    if (action === "host") {
      if (body.action === "settings") Object.assign(room, body);
      if (body.action === "remove") queue = queue.filter((x) => x.id !== body.requestId);
      if (body.action === "skip") next();
    }
    if (action === "advance") return ok({ track: null });
    if (action === "search") return ok({ tracks: [["s1", "Golden Mile", "Sunday Skaters"], ["s2", "Umgeni Morning", "The Umgeni Set"], ["s3", "Night Drive Home To The Valley", "Coastal Drift"]].map(([id, name, artists], i) => ({ id, name, artists, image: cover(["#5b8cff", "#ff8a3d", "#1fa28a"][i], "#7a1fa2"), duration_ms: 201000 + i * 7000 })) });
    if (action !== "state") return ok();
    return ok({
      room: { ...room },
      me: { id: me, nickname: isHost ? "Sam" : "Mia", is_host: isHost, genre_vote: genre, pending: isHost ? 0 : 1 },
      now_playing: np && { ...np, fetched_at: "" },
      up_next: p.next ? { track_id: "z", name: "Point Road Shuffle", artists: "Kesh & the Quarters", image: cover("#d8572b", "#ffd23d"), requested_by: "Leo", duration_ms: 200000 } : null,
      queue: queue.map((q) => ({ ...q })),
      skip,
      genres: genre ? [{ genre, votes: 1 }] : [],
      guests: [["h", "Sam"], ["g1", "Mia"], ["g2", "Priya"], ["g3", "Thabo"], ["g4", "Leo"]].map(([id, nickname]) => ({ id, nickname, is_host: id === "h" })),
    });
  };
  // Keys: "u" others vote the last visible song up, "n" next song.
  window.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    if (e.key === "u") { queue[Math.min(4, queue.length - 1)].ups += 9; rank(); }
    if (e.key === "n") next();
  });
  // Hide Vercel's own toolbar, and try narrower phones than the browser window allows.
  const css = document.createElement("style");
  css.textContent = `vercel-live-feedback{display:none!important}${p.w ? `body{width:${Number(p.w)}px}` : ""}`;
  document.head.appendChild(css);
  if (p.w) {
    // The window can't get this narrow, so apply the narrow-phone rules by hand.
    const extra: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules) as any[]) {
          const max = /max-width:\s*(\d+)px/.exec(rule.media?.mediaText ?? "");
          if (max && Number(p.w) <= Number(max[1])) for (const r of Array.from(rule.cssRules) as any[]) extra.push(r.cssText);
        }
      } catch {}
    }
    css.textContent += extra.join("\n");
  }
  if (p.slow) {
    // Near-still animations, so a picture can catch them.
    setInterval(() => document.getAnimations().forEach((a) => (a.playbackRate = Number(p.slow))), 16);
  }
  if (p.reduce) {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = ((q: string) => (q.includes("reduced-motion") ? { matches: true } : mm(q))) as any;
  }
}

export default function Demo({ params, qrSvg, children }: { params: Record<string, string>; qrSvg: string; children: any }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    install(params);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!ready) return null;
  if (params.home) return children;
  const Room = params.v === "old" ? OldRoom : NewRoom;
  const invite = params.as === "host" ? { joinUrl: "", qrSvg, displayUrl: "jukevibes.vercel.app/r/K7M2QX" } : undefined;
  return <Room code="K7M2QX" invite={invite} />;
}
