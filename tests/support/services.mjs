/**
 * Stand-ins for Spotify and YouTube. Every fetch in a test comes here, and any address the app
 * isn't expected to call fails the test.
 */
import { problems } from "./problems.mjs";

/** What the host hears first, then what their own playlist would play next. */
export const HOST_SONG = "HostSongNow";
export const PLAYLIST = ["HostList001", "HostList002", "HostList003", "HostList004"];
const SONG_MS = 200_000;

/** The host's Spotify app. A song that Jukevibe queues plays before the host's own playlist. */
export const spotify = {
  reset() {
    Object.assign(this, {
      playing: HOST_SONG,
      progressMs: 50_000,
      queue: [],
      playlist: [...PLAYLIST],
      /** How many of the next queue or skip calls find no phone awake. */
      asleepFor: 0,
      /** How many of the next skip calls fail while queueing still works. */
      skipFailsFor: 0,
      /** How long Spotify takes to answer when a song is queued. */
      queueTakesMs: 0,
      /** Things that happen while Spotify is answering, by address, such as "/api/token" for a new login. */
      during: {},
      /** The account that logs in. */
      account: "host-account",
      /** What Jukevibe asked Spotify to do, in order. */
      calls: [],
    });
  },
  /** The song ends (or is skipped) and the next one starts. */
  playNext() {
    this.playing = this.queue.shift() ?? this.playlist.shift();
    this.progressMs = 0;
  },
  /** Moves the song to this many seconds before its end. */
  secondsLeft(s) {
    this.progressMs = SONG_MS - s * 1000;
  },
  get skips() {
    return this.calls.filter((c) => c === "skip").length;
  },
  get queued() {
    return this.calls.filter((c) => c.startsWith("queue ")).map((c) => c.slice(6));
  },
};
spotify.reset();

const track = (id) => ({
  id,
  uri: `spotify:track:${id}`,
  name: id,
  artists: [{ name: "Test artist" }],
  album: { images: [] },
  duration_ms: SONG_MS,
});
const done = () => new Response(null, { status: 204 });

function spotifyApi(path, params) {
  if (path === "/me") return Response.json({ id: spotify.account, display_name: "Test Host" });
  if (path === "/me/player/currently-playing") {
    if (!spotify.playing) return done();
    return Response.json({
      item: track(spotify.playing),
      currently_playing_type: "track",
      progress_ms: spotify.progressMs,
      is_playing: true,
    });
  }
  if (path.startsWith("/tracks/")) return Response.json(track(path.slice(8)));
  if (path === "/search") {
    // genre:"amapiano" at offset 10 gives amapiano10 to amapiano19.
    const genre = /^genre:"(.+)"$/.exec(params.get("q"))?.[1] ?? "search";
    const first = Number(params.get("offset"));
    return Response.json({ tracks: { items: Array.from({ length: 10 }, (_, i) => track(`${genre}${first + i}`)) } });
  }
  if (path !== "/me/player/queue" && path !== "/me/player/next") return null;

  if (spotify.asleepFor > 0) {
    spotify.asleepFor--;
    return new Response("NO_ACTIVE_DEVICE", { status: 404 });
  }
  if (path === "/me/player/queue") {
    const id = params.get("uri").split(":")[2];
    spotify.calls.push(`queue ${id}`);
    spotify.queue.push(id);
    return done();
  }
  if (spotify.skipFailsFor > 0) {
    spotify.skipFailsFor--;
    return new Response("Bad gateway", { status: 502 });
  }
  spotify.calls.push("skip");
  spotify.playNext();
  return done();
}

export const youtube = {
  /** New searches that reached YouTube, in order. */
  searches: [],
};

const video = (id) => ({
  id,
  snippet: { title: id, channelTitle: "Test artist", liveBroadcastContent: "none" },
  contentDetails: { duration: "PT3M20S" },
  status: { embeddable: true, privacyStatus: "public" },
});

export async function fakeFetch(input) {
  const url = new URL(input);
  await new Promise((r) => setTimeout(r, 5));
  if (url.hostname.endsWith("spotify.com")) await spotify.during[url.pathname]?.();
  let res = null;
  if (url.origin === "https://api.spotify.com") res = spotifyApi(url.pathname.replace("/v1", ""), url.searchParams);
  if (url.href === "https://accounts.spotify.com/api/token") {
    res = Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 });
  }
  if (url.origin === "https://www.googleapis.com" && url.pathname === "/youtube/v3/videos") {
    res = Response.json({ items: url.searchParams.get("id").split(",").map(video) });
  }
  if (url.origin === "https://www.googleapis.com" && url.pathname === "/youtube/v3/search") {
    youtube.searches.push(url.searchParams.get("q"));
    res = Response.json({ items: [{ id: { videoId: "FoundVideo1" } }] });
  }
  if (url.pathname === "/v1/me/player/queue" && spotify.queueTakesMs) await new Promise((r) => setTimeout(r, spotify.queueTakesMs));
  if (res) return res;
  const message = `The app called ${url.origin}${url.pathname}, which tests/support/services.mjs doesn't stand in for.`;
  problems.logged.push(message);
  throw new Error(message);
}
