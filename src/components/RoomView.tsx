"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GENRES, sourceUrl, type QueueItem, type RoomState } from "@/lib/shared";
import YouTubeHost from "./YouTubeHost";
import { useBounce, useSlide } from "./motion";
import { liveClient } from "@/lib/live";

type Invite = { joinUrl: string; qrSvg: string; displayUrl: string };
type Track = {
  id: string;
  name: string;
  artists: string;
  image: string | null;
  duration_ms: number;
  kind?: "audio" | "video";
};
type Status = "loading" | "join" | "ready" | "notfound" | "offline";

/** Without live updates, phones check every few seconds. */
const POLL_MS = 3000;
/** With live updates, a slow backup check covers missed pings and keeps "who's here" fresh. */
const LIVE_POLL_MS = 30_000;
/** How many songs to show before "Show all". */
const SHORT_LIST = 5;
/** Guess for songs whose length we don't know yet. */
const DEFAULT_SONG_MS = 3.5 * 60_000;

async function api<T = { ok: boolean }>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body?.error || "Something went wrong") as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return body as T;
}

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Provider = "spotify" | "youtube";

/** Cover art. With a link, tapping it opens the song on Spotify or YouTube. */
function Art({ src, href }: { src: string | null; href?: string }) {
  const art = src ? <img className="art" src={src} alt="" /> : <div className="art" />;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="art-link" aria-label="Open this song">
      {art}
    </a>
  ) : (
    art
  );
}

/** "Open Spotify" (their wording) / "Watch on YouTube": the link back each song needs. */
function SourceLink({ provider, trackId }: { provider: Provider; trackId: string }) {
  return (
    <a className="source-link" href={sourceUrl(provider, trackId)} target="_blank" rel="noopener noreferrer">
      {provider === "youtube" ? "Watch on YouTube" : "Open Spotify"}
    </a>
  );
}

/**
 * Spotify's own logo file, as they ask for next to their content: the white one on dark, unchanged,
 * at least 70px wide, with half the icon's height clear around it. Links to the song, or to Spotify.
 */
function SpotifyLogo({ trackId }: { trackId?: string }) {
  return (
    <a
      className="spotify-logo"
      href={trackId ? sourceUrl("spotify", trackId) : "https://open.spotify.com"}
      target="_blank"
      rel="noopener noreferrer"
    >
      <img src="/spotify-logo-white.svg" alt="Open Spotify" width={76} height={21} />
    </a>
  );
}

/** One song on its own carries the Spotify logo as its link; YouTube songs keep the text link. */
function SongLink({ provider, trackId }: { provider: Provider; trackId: string }) {
  return provider === "spotify" ? (
    <SpotifyLogo trackId={trackId} />
  ) : (
    <SourceLink provider={provider} trackId={trackId} />
  );
}

/** Skip has its own icon, so it never looks like voting a waiting song down. */
function SkipIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 5.5v13a1 1 0 0 0 1.55.83L15 13v5.5a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-13a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1V11L5.55 4.67A1 1 0 0 0 4 5.5Z" />
    </svg>
  );
}

function SkipVote({ skip, label, onVote }: { skip: RoomState["skip"]; label: string; onVote: () => void }) {
  const count = useBounce<HTMLSpanElement>(skip.mine);
  return (
    <button
      className={`btn skip${skip.mine ? " on" : ""}`}
      aria-pressed={skip.mine}
      aria-label={`Vote to skip this song, ${skip.votes} of ${skip.needed} votes`}
      onClick={onVote}
    >
      <SkipIcon />
      {label}
      <span className="count" ref={count}>
        {skip.votes}/{skip.needed}
      </span>
    </button>
  );
}

/**
 * The playing song, shown once. It stays pinned to the top while scrolling, except on a YouTube
 * host's screen: there it sits under the video, which already shows the cover and progress
 * (and YouTube doesn't allow anything on top of its player).
 */
function NowPlaying({
  np,
  progress,
  provider,
  skip,
  isHost,
  underVideo,
  act,
}: {
  np: NonNullable<RoomState["now_playing"]>;
  progress: number;
  provider: Provider;
  skip: RoomState["skip"];
  isHost: boolean;
  underVideo?: boolean;
  act: (path: string, body: unknown, success?: string) => Promise<void>;
}) {
  const vote = () => act("skip", { trackId: np.id, playId: np.play_id }, skip.mine ? "Skip vote removed" : "Voted to skip");
  return (
    <section className={underVideo ? "now" : "now pinned"} aria-label="Now playing">
      <div className="row">
        {/* The key makes a new song fade in. Spotify doesn't allow its covers to be animated. */}
        <div className="row grow" key={np.id}>
          {!underVideo && (
            <div className={provider === "youtube" ? "fade-in" : undefined}>
              <Art src={np.image} href={sourceUrl(provider, np.id)} />
            </div>
          )}
          <div className="grow">
            <div className="fade-in">
              <div className="title">{np.name}</div>
              <div className="sub">
                {!np.is_playing && "Paused · "}
                {np.artists}
              </div>
            </div>
            {!underVideo && <SongLink provider={provider} trackId={np.id} />}
          </div>
        </div>
        {!isHost && <SkipVote skip={skip} label="Skip" onVote={vote} />}
      </div>
      {isHost && (
        <div className="row now-actions">
          <SkipVote skip={skip} label="Vote to skip" onVote={vote} />
          <button
            className="btn solid"
            onClick={() => act("host", { action: "skip", trackId: np.id, playId: np.play_id }, "Skipped")}
          >
            Skip now
          </button>
        </div>
      )}
      {!underVideo && (
        <div
          className="now-progress"
          style={{ width: `${np.duration_ms ? (progress / np.duration_ms) * 100 : 0}%` }}
        />
      )}
    </section>
  );
}

export default function RoomView({ code, invite }: { code: string; invite?: Invite }) {
  const base = `/api/rooms/${encodeURIComponent(code)}`;
  const [status, setStatus] = useState<Status>("loading");
  const [state, setState] = useState<RoomState | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [toast, setToast] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api<RoomState>(`${base}/state`);
      setState(data);
      setReceivedAt(Date.now());
      setStatus("ready");
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401) setStatus("join");
      else if (status === 404) setStatus("notfound");
      else setStatus((s) => (s === "ready" ? s : "offline"));
    }
  }, [base]);

  useEffect(() => {
    refresh();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(clock);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // Backup polling: fast until live updates connect, slow after.
  useEffect(() => {
    const poll = setInterval(
      () => {
        if (document.visibilityState === "visible") refresh();
      },
      live ? LIVE_POLL_MS : POLL_MS,
    );
    return () => clearInterval(poll);
  }, [refresh, live]);

  // Live updates: the database pings jv:<CODE> whenever something changes; we re-fetch once.
  useEffect(() => {
    const sb = liveClient();
    if (!sb) return;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const channel = sb
      .channel(`jv:${code}`)
      .on("broadcast", { event: "update" }, () => {
        // One change can send a few pings in a row; fetch once.
        if (pending) return;
        pending = setTimeout(() => {
          pending = null;
          refresh();
        }, 250);
      })
      .subscribe((status) => {
        const ok = status === "SUBSCRIBED";
        setLive(ok);
        if (ok) refresh();
      });
    return () => {
      if (pending) clearTimeout(pending);
      setLive(false);
      sb.removeChannel(channel);
    };
  }, [code, refresh]);

  const act = useCallback(
    async (path: string, body: unknown, success?: string) => {
      try {
        await api(`${base}/${path}`, { method: "POST", body: JSON.stringify(body) });
        if (success) flash(success);
        await refresh();
      } catch (e) {
        flash((e as Error).message);
      }
    },
    [base, flash, refresh],
  );

  const songList = useSlide<HTMLUListElement>(`${showAll} ${state?.queue.map((q) => q.id).join()}`);

  if (status === "loading") {
    return (
      <main className="wrap">
        <p className="muted">Loading…</p>
      </main>
    );
  }
  if (status === "notfound") {
    return (
      <main className="wrap stack">
        <h1>No session called {code}</h1>
        <p className="lead">Check the code with the host, or scan their QR code again.</p>
        <a className="btn" href="/">
          Back
        </a>
      </main>
    );
  }
  if (status === "join") return <JoinRoom code={code} base={base} onJoined={refresh} />;
  if (status === "offline" || !state) {
    return (
      <main className="wrap stack">
        <p className="muted">Can&apos;t reach Jukevibe right now. Retrying…</p>
      </main>
    );
  }

  const { room, me, now_playing: np } = state;
  const progress = np ? Math.min(np.duration_ms, np.progress_ms + (np.is_playing ? now - receivedAt : 0)) : 0;
  const nowLeft = np ? Math.max(0, np.duration_ms - progress) : 0;
  const upNextMs = state.up_next ? state.up_next.duration_ms || DEFAULT_SONG_MS : 0;
  /** Rough minutes until queue item i starts. */
  const etaMin = (i: number) => {
    let ms = nowLeft + upNextMs;
    for (let k = 0; k < i; k++) ms += state.queue[k].duration_ms || DEFAULT_SONG_MS;
    return Math.max(1, Math.round(ms / 60_000));
  };
  const myIndex = state.queue.findIndex((q) => q.mine);
  const visibleQueue = showAll ? state.queue : state.queue.slice(0, SHORT_LIST);

  /** A YouTube host's own screen is the player. */
  const videoHere = me.is_host && room.provider === "youtube";
  const nowPlaying = np && (
    <NowPlaying
      np={np}
      progress={progress}
      provider={room.provider}
      skip={state.skip}
      isHost={me.is_host}
      underVideo={videoHere}
      act={act}
    />
  );

  if (room.ended) {
    return (
      <main className="wrap stack">
        <h1>That&apos;s a wrap</h1>
        <p className="lead">{room.name} has ended. Thanks for the vibes.</p>
        <a className="btn primary" href="/">
          Start or join another
        </a>
      </main>
    );
  }

  return (
    <main className="wrap">
      <div className="row">
        <div className="brand grow">
          <img src="/icon.svg" alt="" />
          <span className="title">{room.name}</span>
        </div>
        {room.locked && <span className="pill">🔒 Locked</span>}
        {!me.is_host && <span className="pill">{room.provider === "youtube" ? "YouTube" : "Spotify"}</span>}
        {!(me.is_host && invite) && <span className="pill">{room.code}</span>}
        {me.is_host && (
          <button
            className={`btn settings-btn${settingsOpen ? " solid" : ""}`}
            aria-expanded={settingsOpen}
            aria-controls="settings"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            Settings
          </button>
        )}
      </div>

      {me.is_host && settingsOpen && <HostSettings state={state} act={act} />}

      {np && !videoHere && nowPlaying}

      {me.is_host && invite && (
        <section className="card stack" style={{ marginTop: 16 }}>
          <div className="row">
            <div className="qr" dangerouslySetInnerHTML={{ __html: invite.qrSvg }} />
            <div className="grow">
              <div className="muted small">Scan to join, or enter</div>
              <div className="big-code">{room.code}</div>
              <div className="sub small">{invite.displayUrl}</div>
            </div>
          </div>
          <ShareButtons code={room.code} roomName={room.name} flash={flash} />
        </section>
      )}

      {videoHere && (
        <YouTubeHost base={base} state={state} receivedAt={receivedAt} refresh={refresh} flash={flash}>
          {nowPlaying}
        </YouTubeHost>
      )}

      {!np && !videoHere && (
        <section className="card muted" style={{ marginTop: 16 }}>
          {me.is_host
            ? "Nothing playing. Press play in Spotify and Jukevibe takes it from there."
            : room.provider === "youtube"
              ? "Nothing playing yet. Add a song or pick a genre."
              : "Nothing playing yet. Waiting for the host to press play."}
        </section>
      )}

      {state.up_next && (
        <>
          <h2>Up next · locked in</h2>
          <section className="card row">
            <Art src={state.up_next.image} href={sourceUrl(room.provider, state.up_next.track_id)} />
            <div className="grow">
              <div className="title">{state.up_next.name}</div>
              <div className="sub">
                {state.up_next.artists}
                {state.up_next.requested_by ? ` · ${state.up_next.requested_by}` : " · genre pick"}
              </div>
              <SongLink provider={room.provider} trackId={state.up_next.track_id} />
            </div>
          </section>
        </>
      )}

      <div className="row heading">
        <h2 className="grow">
          Vote on what&apos;s next{state.queue.length > 0 && ` · ${state.queue.length}`}
        </h2>
        {state.queue.length > 0 && (room.voting_open || me.is_host) && (
          <button
            className="link"
            onClick={() => {
              const box = document.getElementById("song-search");
              box?.scrollIntoView({ block: "center" });
              box?.focus({ preventScroll: true });
            }}
          >
            Add a song
          </button>
        )}
      </div>
      {myIndex >= 0 && (
        <div className="mine-banner">
          Your song is <b>#{myIndex + 1}</b>, about {etaMin(myIndex)} min
        </div>
      )}
      <section className="card">
        {state.queue.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No requests yet. Add one below{state.genres.length ? ", or the top genre picks." : "."}
          </p>
        ) : (
          <>
            <ul className="list songs" ref={songList}>
              {visibleQueue.map((q, i) => (
                <QueueRow
                  key={q.id}
                  item={q}
                  position={i + 1}
                  isHost={me.is_host}
                  provider={room.provider}
                  onVote={(value) => act("vote", { requestId: q.id, value })}
                  onRemove={() => act("host", { action: "remove", requestId: q.id }, "Removed")}
                />
              ))}
              {!showAll && myIndex >= SHORT_LIST && (
                <>
                  <li className="gap" aria-hidden>
                    ⋯
                  </li>
                  <QueueRow
                    item={state.queue[myIndex]}
                    position={myIndex + 1}
                    isHost={me.is_host}
                    provider={room.provider}
                    onVote={(value) => act("vote", { requestId: state.queue[myIndex].id, value })}
                    onRemove={() => act("host", { action: "remove", requestId: state.queue[myIndex].id }, "Removed")}
                  />
                </>
              )}
            </ul>
            <div className="row list-end">
              {room.provider === "spotify" && <SpotifyLogo />}
              {state.queue.length > SHORT_LIST && (
                <button className="btn small grow" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? "Show top 5 only" : `Show all ${state.queue.length} songs`}
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <h2>Request a song</h2>
      <Search
        base={base}
        provider={room.provider}
        disabled={!room.voting_open && !me.is_host}
        remaining={me.is_host ? null : room.max_pending_per_guest - me.pending}
        onRequest={(t) => act("requests", { trackId: t.id }, `Requested ${t.name}`)}
      />

      <h2>Vibe check · pick a genre</h2>
      <p className="muted small" style={{ marginTop: -4 }}>
        Kicks in when the current song ends: if there are no requests, the top genre picks the next song.
      </p>
      <div className="chips">
        {GENRES.map((g) => {
          const votes = state.genres.find((x) => x.genre === g)?.votes ?? 0;
          const on = me.genre_vote === g;
          return (
            <button key={g} className={`chip${on ? " on" : ""}`} onClick={() => act("genre", { genre: on ? null : g })}>
              {g}
              {votes > 0 && <b>{votes}</b>}
            </button>
          );
        })}
      </div>

      <h2>In the {room.mode === "car" ? "car" : "room"} · {state.guests.length}</h2>
      <div className="chips">
        {state.guests.map((g) => (
          <span key={g.id} className={`chip person${me.is_host && !g.is_host ? " can-remove" : ""}`}>
            {g.is_host ? "🎧 " : ""}
            {g.nickname}
            {g.id === me.id ? " (you)" : ""}
            {me.is_host && !g.is_host && (
              <button
                className="chip-x"
                aria-label={`Remove ${g.nickname}`}
                onClick={() => {
                  if (confirm(`Remove ${g.nickname}? Their votes and waiting songs go too.`)) {
                    act("host", { action: "kick", guestId: g.id }, `Removed ${g.nickname}`);
                  }
                }}
              >
                ✕
              </button>
            )}
          </span>
        ))}
      </div>

      {!me.is_host && (
        <>
          <h2>Invite friends</h2>
          <ShareButtons code={room.code} roomName={room.name} flash={flash} />
        </>
      )}

      {me.is_host && (
        <button
          className="btn block danger"
          style={{ marginTop: 28 }}
          onClick={() => {
            if (confirm("End this session for everyone?")) act("host", { action: "end" });
          }}
        >
          End session
        </button>
      )}

      <p className="footer">
        {room.provider === "youtube" ? "Songs and videos from YouTube." : "Music and song details from Spotify."}{" "}
        Jukevibe isn&apos;t made by or connected to {room.provider === "youtube" ? "YouTube" : "Spotify"}.
        <br />
        <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a>
      </p>

      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}

function ShareButtons({ code, roomName, flash }: { code: string; roomName: string; flash: (msg: string) => void }) {
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator !== "undefined" && "share" in navigator), []);

  const link = () => `${window.location.origin}/r/${code}`;
  const message = () => `Join ${roomName} on Jukevibe and vote on what plays next 🎶 ${link()}`;

  return (
    <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
      <a
        className="btn small whatsapp grow"
        href="#"
        onClick={(e) => {
          e.preventDefault();
          window.open(`https://wa.me/?text=${encodeURIComponent(message())}`, "_blank", "noopener");
        }}
      >
        WhatsApp
      </a>
      {canShare && (
        <button
          className="btn small grow"
          onClick={() =>
            navigator.share({ title: "Jukevibe", text: `Join ${roomName} on Jukevibe 🎶`, url: link() }).catch(() => {})
          }
        >
          Share…
        </button>
      )}
      <button
        className="btn small grow"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link());
            flash("Link copied");
          } catch {
            flash(link());
          }
        }}
      >
        Copy link
      </button>
    </div>
  );
}

function QueueRow({
  item,
  position,
  isHost,
  provider,
  onVote,
  onRemove,
}: {
  item: QueueItem;
  position: number;
  isHost: boolean;
  provider: Provider;
  onVote: (value: -1 | 0 | 1) => void;
  onRemove: () => void;
}) {
  const ups = useBounce<HTMLSpanElement>(item.my_vote === 1);
  const downs = useBounce<HTMLSpanElement>(item.my_vote === -1);
  return (
    <li className={item.mine ? "is-mine" : undefined} data-id={item.id}>
      <span className="pos">{position}</span>
      <Art src={item.image} href={sourceUrl(provider, item.track_id)} />
      <div className="grow">
        <div className="title">{item.name}</div>
        <div className="sub">{item.artists}</div>
        <SourceLink provider={provider} trackId={item.track_id} />
        <div className="row small" style={{ gap: 8, marginTop: isHost ? 8 : 4 }}>
          <span className={item.mine ? "sr-only" : "muted by"}>
            {item.source === "genre" ? "Genre pick" : item.mine ? "Your request" : `by ${item.requested_by}`}
          </span>
          {isHost && (
            <button className="btn danger remove" onClick={onRemove}>
              Remove
            </button>
          )}
        </div>
      </div>
      <div className="votes">
        <button
          className={`vote up${item.my_vote === 1 ? " on" : ""}`}
          aria-label={`Vote up, ${item.ups} so far`}
          onClick={() => onVote(item.my_vote === 1 ? 0 : 1)}
        >
          👍 <span className="count" ref={ups}>{item.ups}</span>
        </button>
        <button
          className={`vote down${item.my_vote === -1 ? " on" : ""}`}
          aria-label={`Vote down, ${item.downs} so far`}
          onClick={() => onVote(item.my_vote === -1 ? 0 : -1)}
        >
          👎 <span className="count" ref={downs}>{item.downs}</span>
        </button>
      </div>
    </li>
  );
}

function Search({
  base,
  provider,
  disabled,
  remaining,
  onRequest,
}: {
  base: string;
  provider: "spotify" | "youtube";
  disabled: boolean;
  remaining: number | null;
  onRequest: (t: Track) => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // YouTube allows very few searches a day, so only search when the person asks.
  // Spotify searches as you type (after a short pause).
  const searchAsYouType = provider === "spotify";

  const runSearch = useCallback(
    async (query: string) => {
      setBusy(true);
      try {
        const { tracks } = await api<{ tracks: Track[] }>(`${base}/search?q=${encodeURIComponent(query)}`);
        setResults(tracks);
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [base],
  );

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults([]);
      return;
    }
    if (!searchAsYouType) return;
    const handle = setTimeout(() => runSearch(query), 500);
    return () => clearTimeout(handle);
  }, [q, searchAsYouType, runSearch]);

  if (disabled) return <section className="card muted">The host has paused requests for now.</section>;

  return (
    <section className="card stack">
      <form
        className="row"
        style={{ gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          const query = q.trim();
          if (query.length >= 2) runSearch(query);
        }}
      >
        <input
          id="song-search"
          className="input grow"
          placeholder={searchAsYouType ? "Search songs or artists" : "Song and artist, then Search"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          enterKeyHint="search"
          maxLength={100}
        />
        {!searchAsYouType && (
          <button className="btn primary" disabled={busy || q.trim().length < 2}>
            Search
          </button>
        )}
      </form>
      {remaining !== null && (
        <div className="muted small">
          {remaining > 0
            ? `You can have ${remaining} more request${remaining === 1 ? "" : "s"} waiting.`
            : "Your requests are full. Wait for one to play."}
        </div>
      )}
      {busy && <div className="muted small">Searching…</div>}
      {error && <p className="error">{error}</p>}
      {results.length > 0 && provider === "spotify" && <SpotifyLogo />}
      {results.length > 0 && (
        <ul className="list">
          {results.map((t) => (
            <li key={t.id}>
              <Art src={t.image} href={sourceUrl(provider, t.id)} />
              <div className="grow">
                <div className="title">{t.name}</div>
                <div className="sub">
                  {t.kind === "audio" && <span className="audio-tag">AUDIO · LOW DATA</span>}
                  {t.artists} · {fmt(t.duration_ms)}
                </div>
                <SourceLink provider={provider} trackId={t.id} />
              </div>
              <button
                className="btn small primary"
                disabled={remaining !== null && remaining <= 0}
                onClick={async () => {
                  await onRequest(t);
                  setQ("");
                  setResults([]);
                }}
              >
                Add
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HostSettings({
  state,
  act,
}: {
  state: RoomState;
  act: (path: string, body: unknown, success?: string) => Promise<void>;
}) {
  const { room } = state;
  const youtube = room.provider === "youtube";
  const set = (patch: Record<string, unknown>) => act("host", { action: "settings", ...patch }, "Saved");
  const skipOptions = [
    { ratio: 0.34, label: "A third" },
    { ratio: 0.5, label: "Half" },
    { ratio: 0.75, label: "Most" },
    { ratio: 1, label: "Everyone" },
  ];
  // Older sessions may hold 0.6; show it as the nearest option.
  const currentSkip = skipOptions.reduce((best, o) =>
    Math.abs(o.ratio - room.skip_ratio) < Math.abs(best.ratio - room.skip_ratio) ? o : best,
  );

  return (
    <section id="settings" className="card settings stack" aria-label="Settings">
      <Choice
        title="Quick setup"
        options={[
          {
            label: "🚗 Car",
            on: room.mode === "car",
            pick: () =>
              set({ mode: "car", skip_ratio: 0.5, max_pending_per_guest: 2, ...(youtube && { data_saver: true }) }),
          },
          {
            label: "🎉 Party",
            on: room.mode === "party",
            pick: () =>
              set({ mode: "party", skip_ratio: 0.75, max_pending_per_guest: 1, ...(youtube && { data_saver: false }) }),
          },
        ]}
      />
      <Choice
        title="Votes to skip"
        options={skipOptions.map((o) => ({
          label: o.label,
          on: o === currentSkip,
          pick: () => set({ skip_ratio: o.ratio }),
        }))}
      />
      <Choice
        title="Songs each"
        options={[1, 2, 3, 5].map((n) => ({
          label: String(n),
          on: room.max_pending_per_guest === n,
          pick: () => set({ max_pending_per_guest: n }),
        }))}
      />
      <Toggle
        title="Guests can add songs"
        on={room.voting_open}
        onChange={() => set({ voting_open: !room.voting_open })}
      />
      <Toggle title="Lock session" on={room.locked} onChange={() => set({ locked: !room.locked })} />
      {youtube && (
        <Toggle title="Save data" on={room.data_saver} onChange={() => set({ data_saver: !room.data_saver })} />
      )}
    </section>
  );
}

function Choice({
  title,
  options,
}: {
  title: string;
  options: { label: string; on: boolean; pick: () => void }[];
}) {
  return (
    <div className="setting-block" role="group" aria-label={title}>
      <div className="setting-title">{title}</div>
      <div className="seg">
        {options.map((o) => (
          <button key={o.label} className={o.on ? "on" : ""} aria-pressed={o.on} onClick={o.pick}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Toggle({ title, on, onChange }: { title: string; on: boolean; onChange: () => void }) {
  return (
    <div className="setting">
      <div className="setting-title grow">{title}</div>
      <button
        className={`switch${on ? " on" : ""}`}
        role="switch"
        aria-checked={on}
        aria-label={title}
        onClick={onChange}
      >
        <span />
      </button>
    </div>
  );
}

function JoinRoom({ code, base, onJoined }: { code: string; base: string; onJoined: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="wrap">
      <div className="brand">
        <img src="/icon.svg" alt="" />
        Jukevibe
      </div>
      <h1>
        Join <em>{code}</em>
      </h1>
      <p className="lead">Pick a name so everyone knows who requested the bangers (and the duds).</p>
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api(`${base}/join`, { method: "POST", body: JSON.stringify({ nickname: name }) });
            await onJoined();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <input
          className="input"
          placeholder="Your name"
          value={name}
          maxLength={24}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        <button className="btn primary block" disabled={busy || !name.trim()}>
          Let&apos;s go
        </button>
        {error && <p className="error">{error}</p>}
      </form>
      <p className="footer">
        By joining you agree to the <a href="/terms">terms</a> and to us keeping your name and votes for this
        session. <a href="/privacy">Privacy</a>
      </p>
    </main>
  );
}
