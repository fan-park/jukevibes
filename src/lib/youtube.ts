import "server-only";
import { db, env, usedUp, withinLimit } from "./server";
import type { Track } from "./spotify";

const API = "https://www.googleapis.com/youtube/v3";
/** Search results are cached because the Data API allows very few searches per day. */
const CACHE_DAYS = 7;
/**
 * The project gets about 100 YouTube searches a day in total. Keep a little in reserve, and
 * stop any one session or network from using more than its share. Cached searches don't count.
 */
const DAILY_SEARCHES_TOTAL = 90;
const DAILY_SEARCHES_PER_SESSION = 30;
/**
 * The same as one session gets, so a single party on one Wi-Fi never notices it. People on mobile
 * data can share an address with strangers, and then they share this too.
 */
const DAILY_SEARCHES_PER_NETWORK = 30;

export class YouTubeQuotaError extends Error {}

function key(): string {
  return env("YOUTUBE_API_KEY");
}

function region(): string {
  return process.env.YOUTUBE_REGION || "ZA";
}

/** Parses ISO 8601 durations like PT3M41S. */
function durationMs(iso: string | undefined): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? "");
  if (!m) return 0;
  const [, d, h, min, s] = m.map((x) => Number(x) || 0);
  return (((d * 24 + h) * 60 + min) * 60 + s) * 1000;
}

/**
 * "Artist - Topic" channels are YouTube Music's own catalogue uploads: the song over a still
 * album cover. Like "Official Audio" uploads, a still image streams at a tiny bitrate.
 */
function isAudioUpload(channel: string, title: string): boolean {
  return /\s-\sTopic$/i.test(channel) || /\b(official\s+)?audio\b|\blyric(s)?\b|\bvisuali[sz]er\b/i.test(title);
}

function cleanChannel(name: string): string {
  return name.replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
}

async function call(path: string, params: Record<string, string>) {
  const qs = new URLSearchParams({ ...params, key: key() });
  const res = await fetch(`${API}/${path}?${qs}`, { cache: "no-store" });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 403 && /quota/i.test(body)) throw new YouTubeQuotaError("YouTube search limit reached for today");
    throw new Error(`YouTube ${path} failed: ${res.status} ${body.slice(0, 300)}`);
  }
  return res.json();
}

/** Full details for up to 50 videos; drops ones that can't be embedded or aren't public. */
export async function ytVideos(ids: string[]): Promise<Track[]> {
  if (ids.length === 0) return [];
  const body = await call("videos", { part: "snippet,contentDetails,status", id: ids.slice(0, 50).join(","), maxResults: "50" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items: any[] = body?.items ?? [];
  const byId = new Map<string, Track>(
    items
      .filter((v) => v?.status?.embeddable !== false && v?.status?.privacyStatus !== "private")
      .filter((v) => v?.snippet?.liveBroadcastContent === "none" || !v?.snippet?.liveBroadcastContent)
      .map((v) => [
        v.id as string,
        {
          kind: isAudioUpload(v.snippet?.channelTitle ?? "", v.snippet?.title ?? "") ? "audio" : "video",
          id: v.id as string,
          uri: v.id as string,
          name: (v.snippet?.title as string) ?? "Untitled",
          artists: cleanChannel((v.snippet?.channelTitle as string) ?? ""),
          image: (v.snippet?.thumbnails?.medium?.url ?? v.snippet?.thumbnails?.default?.url ?? null) as string | null,
          duration_ms: durationMs(v.contentDetails?.duration),
        } satisfies Track,
      ]),
  );
  // Keep YouTube's relevance order, but put data-light audio uploads first.
  const ordered = ids.map((id) => byId.get(id)).filter((t): t is Track => !!t && t.duration_ms > 0);
  return [...ordered.filter((t) => t.kind === "audio"), ...ordered.filter((t) => t.kind !== "audio")];
}

/** `network` is the clientKey() of whoever typed the search. Genre picks, which nobody types, have none. */
export async function ytSearch(query: string, roomId?: string, network?: string): Promise<Track[]> {
  const norm = query.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 100);
  if (norm.length < 2) return [];

  const cutoff = new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString();
  const { data: cached } = await db()
    .from("search_cache")
    .select("results")
    .eq("provider", "youtube")
    .eq("query", norm)
    .gte("created_at", cutoff)
    .maybeSingle();
  if (cached) return cached.results as Track[];

  const DAY = 86_400;
  const session = `yt:room:${roomId}`;
  const sessionDone = "This session has used today's new YouTube searches. Songs already searched still work.";
  const allDone = "YouTube search has hit today's limit. Songs already searched still work.";
  // Look before counting, so a search that's turned down anyway doesn't use up the network's share.
  if (roomId && (await usedUp(session, DAY, DAILY_SEARCHES_PER_SESSION))) throw new YouTubeQuotaError(sessionDone);
  if (await usedUp("yt:global", DAY, DAILY_SEARCHES_TOTAL)) throw new YouTubeQuotaError(allDone);
  // The network counts first, so one it turns down doesn't use up the session's share or the day's.
  if (network && !(await withinLimit(`yt:net:${network}`, DAY, DAILY_SEARCHES_PER_NETWORK))) {
    throw new YouTubeQuotaError("Your network has used today's new YouTube searches. Songs already searched still work.");
  }
  if (roomId && !(await withinLimit(session, DAY, DAILY_SEARCHES_PER_SESSION))) throw new YouTubeQuotaError(sessionDone);
  if (!(await withinLimit("yt:global", DAY, DAILY_SEARCHES_TOTAL))) throw new YouTubeQuotaError(allDone);

  const body = await call("search", {
    part: "id",
    type: "video",
    videoCategoryId: "10",
    videoEmbeddable: "true",
    maxResults: "10",
    regionCode: region(),
    q: norm,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ids = ((body?.items ?? []) as any[]).map((i) => i?.id?.videoId as string).filter(Boolean);
  const tracks = await ytVideos(ids);

  await db()
    .from("search_cache")
    .upsert({ provider: "youtube", query: norm, results: tracks, created_at: new Date().toISOString() });
  return tracks;
}

export async function ytGetVideo(id: string): Promise<Track | null> {
  return (await ytVideos([id]))[0] ?? null;
}
