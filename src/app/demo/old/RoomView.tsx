"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GENRES, sourceUrl, type QueueItem, type RoomState } from "@/lib/shared";
import YouTubeHost from "./YouTubeHost";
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
function Art({ src, big, href }: { src: string | null; big?: boolean; href?: string }) {
  const art = src ? (
    <img className={`art${big ? " big" : ""}`} src={src} alt="" />
  ) : (
    <div className={`art${big ? " big" : ""}`} />
  );
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="art-link" aria-label="Open this song">
      {art}
    </a>
  ) : (
    art
  );
}

/** "Open in Spotify" / "Watch on YouTube": the link back each song needs. */
function SourceLink({ provider, trackId }: { provider: Provider; trackId: string }) {
  return (
    <a className="source-link" href={sourceUrl(provider, trackId)} target="_blank" rel="noopener noreferrer">
      {provider === "youtube" ? "Watch on YouTube" : "Open in Spotify"}
    </a>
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
  const hiddenCount = state.queue.length - visibleQueue.length;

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
        <span className="pill">{room.provider === "youtube" ? "YouTube" : "Spotify"}</span>
        <span className="pill">{room.code}</span>
      </div>

      {np && (
        <div className="mini" role="region" aria-label="Now playing">
          <Art src={np.image} href={sourceUrl(room.provider, np.id)} />
          <div className="grow">
            <div className="title">{np.name}</div>
            <div className="sub">{np.artists}</div>
          </div>
          <button
            className={`btn small${state.skip.mine ? " danger" : ""}`}
            onClick={() => act("skip", {}, state.skip.mine ? "Skip vote removed" : "Voted to skip")}
            aria-label="Vote to skip"
          >
            👎 {state.skip.votes}/{state.skip.needed}
          </button>
          <div className="mini-progress" style={{ width: `${np.duration_ms ? (progress / np.duration_ms) * 100 : 0}%` }} />
        </div>
      )}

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

      {me.is_host && room.provider === "youtube" && (
        <YouTubeHost base={base} state={state} receivedAt={receivedAt} refresh={refresh} flash={flash} />
      )}

      <h2>Now playing</h2>
      {np ? (
        <section className="card">
          <div className="row">
            <Art src={np.image} big href={sourceUrl(room.provider, np.id)} />
            <div className="grow">
              <div className="title">{np.name}</div>
              <div className="sub">{np.artists}</div>
              <SourceLink provider={room.provider} trackId={np.id} />
              {!np.is_playing && <span className="pill">Paused</span>}
            </div>
          </div>
          <div className="progress">
            <div style={{ width: `${np.duration_ms ? (progress / np.duration_ms) * 100 : 0}%` }} />
          </div>
          <div className="row small muted" style={{ marginTop: 6 }}>
            <span className="grow">{fmt(progress)}</span>
            <span>{fmt(np.duration_ms)}</span>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button
              className={`btn small grow${state.skip.mine ? " danger" : ""}`}
              onClick={() => act("skip", {}, state.skip.mine ? "Skip vote removed" : undefined)}
            >
              👎 {state.skip.mine ? "Voted to skip" : "Vote to skip"} ({state.skip.votes}/{state.skip.needed})
            </button>
            {me.is_host && (
              <button className="btn small" onClick={() => act("host", { action: "skip" }, "Skipped")}>
                ⏭ Skip now
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="card muted">
          {room.provider === "youtube"
            ? me.is_host
              ? "Nothing playing. Tap Start the music above, then request a song or pick a genre."
              : "Nothing playing yet. Request a song or pick a genre below to get things going."
            : me.is_host
              ? "Nothing playing. Open Spotify on your phone and press play. Jukevibe takes it from there."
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
              <SourceLink provider={room.provider} trackId={state.up_next.track_id} />
            </div>
          </section>
        </>
      )}

      <h2>Request a song</h2>
      <Search
        base={base}
        provider={room.provider}
        disabled={!room.voting_open && !me.is_host}
        remaining={me.is_host ? null : room.max_pending_per_guest - me.pending}
        onRequest={(t) => act("requests", { trackId: t.id }, `Requested ${t.name}`)}
      />

      <h2>
        Vote on what&apos;s next{state.queue.length > 0 ? ` · ${state.queue.length} song${state.queue.length === 1 ? "" : "s"}` : ""}
      </h2>
      {myIndex >= 0 && (
        <div className="mine-banner">
          🎵 Your song <b>{state.queue[myIndex].name}</b> is <b>#{myIndex + 1}</b> in line · about{" "}
          {etaMin(myIndex)} min
        </div>
      )}
      <section className="card">
        {state.queue.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No requests yet. Search above to add one{state.genres.length ? ", or the top genre picks." : "."}
          </p>
        ) : (
          <>
            <ul className="list">
              {visibleQueue.map((q, i) => (
                <QueueRow
                  key={q.id}
                  item={q}
                  position={i + 1}
                  first={i === 0}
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
                    first={false}
                    isHost={me.is_host}
                    provider={room.provider}
                    onVote={(value) => act("vote", { requestId: state.queue[myIndex].id, value })}
                    onRemove={() => act("host", { action: "remove", requestId: state.queue[myIndex].id }, "Removed")}
                  />
                </>
              )}
            </ul>
            {state.queue.length > SHORT_LIST && (
              <button className="btn small block" style={{ marginTop: 10 }} onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show top 5 only" : `Show all ${state.queue.length} songs (${hiddenCount} more)`}
              </button>
            )}
          </>
        )}
      </section>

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
          <span key={g.id} className="chip">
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
      {me.is_host && state.guests.length > 1 && (
        <p className="muted small">Tap ✕ to remove someone. Lock the session in Host controls to stop new people joining.</p>
      )}

      {!me.is_host && (
        <>
          <h2>Invite friends</h2>
          <ShareButtons code={room.code} roomName={room.name} flash={flash} />
        </>
      )}

      {me.is_host && <HostSettings state={state} act={act} />}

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
  first,
  isHost,
  provider,
  onVote,
  onRemove,
}: {
  item: QueueItem;
  position: number;
  first: boolean;
  isHost: boolean;
  provider: Provider;
  onVote: (value: -1 | 0 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <li className={item.mine ? "is-mine" : undefined}>
      <span className="pos">{position}</span>
      <Art src={item.image} href={sourceUrl(provider, item.track_id)} />
      <div className="grow">
        <div className="title">{item.name}</div>
        <div className="sub">{item.artists}</div>
        <SourceLink provider={provider} trackId={item.track_id} />
        <div className="row small" style={{ gap: 6, marginTop: 4 }}>
          {first && <span className="pill hot">Leading</span>}
          <span className="muted">
            {item.source === "genre" ? "Genre pick" : item.mine ? "Your request" : `by ${item.requested_by}`}
          </span>
          {isHost && (
            <button className="btn small danger" style={{ padding: "2px 10px" }} onClick={onRemove}>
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
          👍 {item.ups}
        </button>
        <button
          className={`vote down${item.my_vote === -1 ? " on" : ""}`}
          aria-label={`Vote down, ${item.downs} so far`}
          onClick={() => onVote(item.my_vote === -1 ? 0 : -1)}
        >
          👎 {item.downs}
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
  const set = (patch: Record<string, unknown>) => act("host", { action: "settings", ...patch }, "Saved");
  const people = Math.max(state.guests.length, 1);
  const votesFor = (ratio: number) => Math.max(1, Math.ceil(people * ratio));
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
  const needed = votesFor(room.skip_ratio);

  return (
    <>
      <h2>Host controls</h2>
      <section className="card settings stack">
        <div className="setting">
          <div className="grow">
            <div className="setting-title">Let guests add songs and vote</div>
            <div className="setting-help">
              {room.voting_open
                ? "On. Everyone can request songs and vote."
                : "Paused. Guests can't add songs. What's already lined up still plays."}
            </div>
          </div>
          <button
            className={`switch${room.voting_open ? " on" : ""}`}
            role="switch"
            aria-checked={room.voting_open}
            aria-label="Let guests add songs and vote"
            onClick={() => set({ voting_open: !room.voting_open })}
          >
            <span />
          </button>
        </div>

        <div className="setting">
          <div className="grow">
            <div className="setting-title">Lock the session</div>
            <div className="setting-help">
              {room.locked
                ? "Locked. Nobody new can join. Everyone already here stays."
                : "Open. Anyone with the code or link can join."}
            </div>
          </div>
          <button
            className={`switch${room.locked ? " on" : ""}`}
            role="switch"
            aria-checked={room.locked}
            aria-label="Lock the session"
            onClick={() => set({ locked: !room.locked })}
          >
            <span />
          </button>
        </div>

        {room.provider === "youtube" && (
          <div className="setting">
            <div className="grow">
              <div className="setting-title">Save mobile data</div>
              <div className="setting-help">
                {room.data_saver
                  ? "On. Small video player, low quality. Best in the car."
                  : "Off. Big, sharp video. Best on Wi-Fi with a TV."}
              </div>
            </div>
            <button
              className={`switch${room.data_saver ? " on" : ""}`}
              role="switch"
              aria-checked={room.data_saver}
              aria-label="Save mobile data"
              onClick={() => set({ data_saver: !room.data_saver })}
            >
              <span />
            </button>
          </div>
        )}

        <div className="setting-block">
          <div className="setting-title">How many people must vote to skip a song?</div>
          <div className="seg">
            {skipOptions.map((o) => (
              <button
                key={o.ratio}
                className={o === currentSkip ? "on" : ""}
                onClick={() => set({ skip_ratio: o.ratio })}
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="setting-help">
            With {people} {people === 1 ? "person" : "people"} here now, a song is skipped after{" "}
            <b>
              {needed} skip vote{needed === 1 ? "" : "s"}
            </b>
            . You can always skip straight away with ⏭ Skip now.
          </div>
        </div>

        <div className="setting-block">
          <div className="setting-title">How many songs can each person have waiting?</div>
          <div className="seg">
            {[1, 2, 3, 5].map((n) => (
              <button
                key={n}
                className={room.max_pending_per_guest === n ? "on" : ""}
                onClick={() => set({ max_pending_per_guest: n })}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="setting-help">
            Stops one person filling the list. Once one of their songs plays, they can add another. You (the host) have
            no limit.
          </div>
        </div>

        <div className="setting-block">
          <div className="setting-title">Quick setup</div>
          <div className="seg">
            <button
              className={room.mode === "car" ? "on" : ""}
              onClick={() =>
                set({
                  mode: "car",
                  skip_ratio: 0.5,
                  max_pending_per_guest: 2,
                  ...(room.provider === "youtube" ? { data_saver: true } : {}),
                })
              }
            >
              🚗 Car
            </button>
            <button
              className={room.mode === "party" ? "on" : ""}
              onClick={() =>
                set({
                  mode: "party",
                  skip_ratio: 0.75,
                  max_pending_per_guest: 1,
                  ...(room.provider === "youtube" ? { data_saver: false } : {}),
                })
              }
            >
              🎉 Party
            </button>
          </div>
          <div className="setting-help">
            Car: half the car skips a song, 2 songs each
            {room.provider === "youtube" ? ", data saver on" : ""}. Party: most of the room skips, 1 song each
            {room.provider === "youtube" ? ", big player" : ""}. You can still change anything above.
          </div>
        </div>

        <button
          className="btn block danger"
          style={{ marginTop: 8 }}
          onClick={() => {
            if (confirm("End this session for everyone?")) act("host", { action: "end" });
          }}
        >
          End session
        </button>
      </section>
      <p className="muted small">
        {room.provider === "youtube"
          ? "This screen is the player: keep it open and on. The winning song plays when the current one ends."
          : "Keep Spotify playing on your phone. Jukevibe adds the winning song to your Spotify queue about 25 seconds before each song ends."}
      </p>
    </>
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
