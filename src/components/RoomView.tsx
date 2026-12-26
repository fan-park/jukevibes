"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { GENRES, sourceUrl, type QueueItem, type RoomState } from "@/lib/shared";
import Arch, { Brand } from "./Arch";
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
type Tab = "vote" | "add" | "invite" | "settings";
/** Sends something to the server and says so. True if it worked. */
type Act = (path: string, body: unknown, success?: string) => Promise<boolean>;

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

/** Up for yes, down for no. */
function Arrow({ down }: { down?: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={down ? "M12 20 3 10h5.5V4h7v6H21z" : "M12 4 3 14h5.5v6h7v-6H21z"} />
    </svg>
  );
}

function SkipVote({ skip, label, onVote }: { skip: RoomState["skip"]; label: string; onVote: () => void }) {
  const count = useBounce<HTMLSpanElement>(skip.mine);
  return (
    <button
      className="key skip"
      aria-pressed={skip.mine}
      aria-label={`Vote to skip this song, ${skip.votes} of ${skip.needed} votes`}
      onClick={onVote}
    >
      <span>
        <SkipIcon />
        {label}
      </span>
      <span className="count" ref={count}>
        {skip.votes} of {skip.needed}
      </span>
    </button>
  );
}

/** The second tap must come at least this long after the first, so a double tap does nothing. */
const SURE_AFTER_MS = 700;

/** A button that removes or ends something. The first tap asks, the second does it. */
function AskFirst({
  label,
  sure,
  name,
  className,
  onSure,
}: {
  label: string;
  sure: string;
  /** What it's about, for screen readers. */
  name?: string;
  className: string;
  onSure: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const askedAt = useRef(0);
  useEffect(() => {
    if (!asking) return;
    const calm = setTimeout(() => setAsking(false), 4000);
    return () => clearTimeout(calm);
  }, [asking]);
  const text = asking ? sure : label;
  return (
    <button
      className={`${className}${asking ? " asking" : ""}`}
      aria-label={name ? `${text}: ${name}` : undefined}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (!asking) {
          askedAt.current = Date.now();
          setAsking(true);
        } else if (Date.now() - askedAt.current >= SURE_AFTER_MS) {
          setAsking(false);
          onSure();
        }
      }}
    >
      {text}
    </button>
  );
}

/** The skip buttons. Guests get one vote; the host can also skip straight away. */
function SkipButtons({ state, act }: { state: RoomState; act: Act }) {
  const { now_playing: np, skip, me } = state;
  if (!np) return null;
  const vote = () => act("skip", { trackId: np.id, playId: np.play_id }, skip.mine ? "Skip vote removed" : "Voted to skip");
  if (!me.is_host) return <SkipVote skip={skip} label="Skip" onVote={vote} />;
  return (
    <div className="two">
      <SkipVote skip={skip} label="Vote to skip" onVote={vote} />
      <button
        className="key"
        onClick={() => act("host", { action: "skip", trackId: np.id, playId: np.play_id }, "Skipped")}
      >
        Skip now
      </button>
    </div>
  );
}

/** The playing song, inside the arch. A YouTube host sees it under the video instead. */
function NowPlaying({ state, progress, act }: { state: RoomState; progress: number; act: Act }) {
  const { room, me, now_playing: np } = state;
  if (!np) {
    return (
      <section aria-label="Now playing">
        <Arch off>
          <p className="brand">{room.name}</p>
          <p className="quiet">
            <b>Nothing playing</b>
            {me.is_host
              ? "Press play in Spotify and Jukevibe takes it from there."
              : room.provider === "youtube"
                ? "Add a song or pick a genre."
                : "Waiting for the host to press play."}
          </p>
        </Arch>
      </section>
    );
  }
  return (
    <section aria-label="Now playing">
      <Arch off={!np.is_playing}>
        <p className="brand">{room.name}</p>
        {/* The key makes a new song fade in. Spotify doesn't allow its covers to be animated. */}
        <div className="playing" key={np.id}>
          <div className={room.provider === "youtube" ? "fade-in" : undefined}>
            <Art src={np.image} href={sourceUrl(room.provider, np.id)} />
          </div>
          <div className="fade-in">
            <h2>{np.name}</h2>
            <p>{np.artists}</p>
          </div>
        </div>
        <div className="under">
          <SongLink provider={room.provider} trackId={np.id} />
          {!np.is_playing && <span className="paused">Paused</span>}
          {!me.is_host && <SkipButtons state={state} act={act} />}
        </div>
      </Arch>
      <div className="track">
        <div style={{ width: `${np.duration_ms ? (progress / np.duration_ms) * 100 : 0}%` }} />
      </div>
      {me.is_host && <SkipButtons state={state} act={act} />}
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
  const [tab, setTab] = useTab();
  const firstTab = useRef<Tab | null>(null);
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
        return true;
      } catch (e) {
        flash((e as Error).message);
        return false;
      }
    },
    [base, flash, refresh],
  );

  const songList = useSlide<HTMLUListElement>(`${showAll} ${state?.queue.map((q) => q.id).join()}`);

  if (status === "loading") {
    return <Notice title="Loading…" />;
  }
  if (status === "notfound") {
    return (
      <Notice title={`No session called ${code}`} back="Go to the home page">
        Check the code with the host, or scan their QR code again.
      </Notice>
    );
  }
  if (status === "join") return <JoinRoom code={code} base={base} onJoined={refresh} />;
  if (status === "offline" || !state) {
    return <Notice title="Can't reach Jukevibe">Check your signal. This page keeps trying.</Notice>;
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

  if (room.ended) {
    return (
      <Notice title="Session over" back="Start or join another">
        {room.name} has ended.
      </Notice>
    );
  }

  /** A YouTube host's own screen is the player. It stays on the page whichever tab is open. */
  const videoHere = me.is_host && room.provider === "youtube";
  // A new session has nobody in it yet, so the host starts on Invite, and stays there while friends join.
  firstTab.current ??= me.is_host && state.guests.length < 2 ? "invite" : "vote";
  const shown = !tab || (tab === "settings" && !me.is_host) ? firstTab.current : tab;
  const tabs: [Tab, string][] = [
    ["vote", "Vote"],
    ["add", "Add"],
    ["invite", "Invite"],
  ];
  if (me.is_host) tabs.push(["settings", "Settings"]);
  const row = (q: QueueItem, i: number) => (
    <QueueRow
      key={q.id}
      item={q}
      eta={q.mine ? etaMin(i) : null}
      isHost={me.is_host}
      provider={room.provider}
      onVote={(value) => act("vote", { requestId: q.id, value })}
      onRemove={() => act("host", { action: "remove", requestId: q.id }, "Removed")}
    />
  );

  return (
    <main className={`wrap room${videoHere ? " has-video" : ""}`}>
      {videoHere ? (
        <YouTubeHost base={base} state={state} receivedAt={receivedAt} refresh={refresh} flash={flash}>
          {np && (
            <section aria-label="Now playing">
              <div className="fade-in" key={np.id}>
                <h2>{np.name}</h2>
                <p>
                  {np.artists}
                  {!np.is_playing && " (paused)"}
                </p>
                <SongLink provider={room.provider} trackId={np.id} />
              </div>
              <SkipButtons state={state} act={act} />
            </section>
          )}
        </YouTubeHost>
      ) : (
        shown === "vote" && <NowPlaying state={state} progress={progress} act={act} />
      )}

      {shown === "vote" && (
        <div className="pane">
          {state.up_next && (
            <>
              <h2>Up next</h2>
              <div className="card">
                <Art src={state.up_next.image} href={sourceUrl(room.provider, state.up_next.track_id)} />
                <SongText
                  name={state.up_next.name}
                  artists={state.up_next.artists}
                  by={state.up_next.requested_by ? pickedBy(state.up_next.requested_by) : "Genre pick"}
                  provider={room.provider}
                  trackId={state.up_next.track_id}
                />
              </div>
            </>
          )}
          <h2 className={state.up_next ? undefined : "sr-only"}>
            {state.up_next ? "Vote on what's after" : "Vote on what's next"}
          </h2>
          {state.queue.length === 0 ? (
            <div className="empty">
              <p>
                No requests waiting.
                {state.genres.length > 0 && " The top genre picks the next song."}
              </p>
              <button className="main" onClick={() => setTab("add")}>
                Add a song
              </button>
            </div>
          ) : (
            <>
              <ul className="songs" ref={songList}>
                {visibleQueue.map(row)}
                {!showAll && myIndex > SHORT_LIST && (
                  <li className="between">{myIndex - SHORT_LIST} more, then yours</li>
                )}
                {!showAll && myIndex >= SHORT_LIST && row(state.queue[myIndex], myIndex)}
              </ul>
              <div className="list-end">
                {room.provider === "spotify" && <SpotifyLogo />}
                {state.queue.length > SHORT_LIST && (
                  <button className="key" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? `Show the top ${SHORT_LIST}` : `Show all ${state.queue.length} songs`}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Stays on the page while hidden, so a search is still there after a look at the list. */}
      <div className="pane" hidden={shown !== "add"}>
        <h1>Add a song</h1>
        <Search
          base={base}
          provider={room.provider}
          disabled={!room.voting_open && !me.is_host}
          remaining={me.is_host ? null : room.max_pending_per_guest - me.pending}
          onRequest={(t) => act("requests", { trackId: t.id }, `Added ${t.name}`)}
        />
        <h2 id="genres">If the requests run out, play</h2>
        <div className="genres" role="group" aria-labelledby="genres">
          {GENRES.map((g) => {
            const votes = state.genres.find((x) => x.genre === g)?.votes ?? 0;
            const on = me.genre_vote === g;
            return (
              <button key={g} aria-pressed={on} onClick={() => act("genre", { genre: on ? null : g })}>
                {g}
                {votes > 0 && <b>{votes}</b>}
              </button>
            );
          })}
        </div>
      </div>

      {shown === "invite" && (
        <div className="pane">
          <h1>Invite</h1>
          {room.locked && (
            <p className="note">
              {me.is_host ? "New people can't join. You can change that in Settings." : "The host has stopped new people joining."}
            </p>
          )}
          <div className="invite">
            {invite && me.is_host && <div className="qr" dangerouslySetInnerHTML={{ __html: invite.qrSvg }} />}
            <div>
              <p className="big-code">{room.code}</p>
              <p className="note">
                {invite && me.is_host ? `Scan it, or type the code at ${invite.displayUrl.split("/")[0]}` : "Friends type this code on Jukevibe's home page."}
              </p>
            </div>
          </div>
          <ShareButtons code={room.code} roomName={room.name} flash={flash} />
          {me.is_host && !np && !videoHere && (
            <p className="hint">Nothing is playing yet. Press play in Spotify and Jukevibe takes it from there.</p>
          )}
          <h2>{room.mode === "car" ? "In the car" : "At the party"}</h2>
          <ul className="people">
            {state.guests.map((g) => (
              <li key={g.id}>
                <span>
                  {g.nickname}
                  {g.id === me.id ? " (you)" : g.is_host ? " (host)" : ""}
                </span>
                {me.is_host && !g.is_host && (
                  <AskFirst
                    className="text-button"
                    label="Remove"
                    sure="Remove them and their songs"
                    name={g.nickname}
                    onSure={() => act("host", { action: "kick", guestId: g.id }, `Removed ${g.nickname}`)}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {shown === "settings" && (
        <div className="pane">
          <h1>Settings</h1>
          <HostSettings state={state} act={act} />
          <AskFirst
            className="end"
            label="End session"
            sure="End it for everyone"
            onSure={() => act("host", { action: "end" })}
          />
        </div>
      )}

      <footer className="footer">
        <a href="/terms">Terms</a>
        <a href="/privacy">Privacy</a>
        <p>
          {room.provider === "youtube" ? "Songs and videos from YouTube." : "Music and song details from Spotify."}{" "}
          Jukevibe isn&apos;t made by or connected to {room.provider === "youtube" ? "YouTube" : "Spotify"}.
        </p>
      </footer>

      <nav className="tabs" aria-label="Session">
        <div>
          {tabs.map(([id, label]) => (
            <button
              key={id}
              aria-current={shown === id ? "page" : undefined}
              onClick={() => {
                setTab(id);
                window.scrollTo({ top: 0 });
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      <div role="status">{toast && <div className="toast">{toast}</div>}</div>
    </main>
  );
}

const pickedBy = (name: string) => `${name}\u2019s pick`;

/** The open tab, kept in the address (#add) so a refresh stays on it. Null until someone picks one. */
function useTab(): [Tab | null, (tab: Tab) => void] {
  const [tab, setTab] = useState<Tab | null>(null);
  useEffect(() => {
    const read = () => {
      const name = window.location.hash.slice(1);
      setTab(["vote", "add", "invite", "settings"].includes(name) ? (name as Tab) : null);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const pick = useCallback((next: Tab) => {
    setTab(next);
    window.history.replaceState(null, "", `#${next}`);
  }, []);
  return [tab, pick];
}

/** A whole-page message, with the jukebox's lights off. */
function Notice({ title, back, children }: { title: string; back?: string; children?: ReactNode }) {
  return (
    <main className="wrap">
      <Arch off>
        <Brand />
        <h1>{title}</h1>
      </Arch>
      {children && <p className="lead">{children}</p>}
      {back && (
        <a className="main" href="/">
          {back}
        </a>
      )}
    </main>
  );
}

function ShareButtons({ code, roomName, flash }: { code: string; roomName: string; flash: (msg: string) => void }) {
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator !== "undefined" && "share" in navigator), []);

  const link = () => `${window.location.origin}/r/${code}`;
  const message = () => `Join ${roomName} on Jukevibe and vote on what plays next 🎶 ${link()}`;

  return (
    <div className="share">
      <a
        className="key"
        href="#"
        onClick={(e) => {
          e.preventDefault();
          window.open(`https://wa.me/?text=${encodeURIComponent(message())}`, "_blank", "noopener");
        }}
      >
        Send on WhatsApp
      </a>
      {canShare && (
        <button
          className="key"
          onClick={() =>
            navigator.share({ title: "Jukevibe", text: `Join ${roomName} on Jukevibe 🎶`, url: link() }).catch(() => {})
          }
        >
          Share…
        </button>
      )}
      <button
        className="key"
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

/** A song's name, who sings it, who picked it, and its link back to Spotify or YouTube. */
function SongText({
  name,
  artists,
  by,
  provider,
  trackId,
}: {
  name: string;
  artists: string;
  by: string;
  provider: Provider;
  trackId: string;
}) {
  return (
    <>
      <h3>{name}</h3>
      <p className="artists">{artists}</p>
      <p className="by">
        <span>{by}</span>
        <SourceLink provider={provider} trackId={trackId} />
      </p>
    </>
  );
}

function QueueRow({
  item,
  eta,
  isHost,
  provider,
  onVote,
  onRemove,
}: {
  item: QueueItem;
  /** Rough minutes until it plays, for your own song. */
  eta: number | null;
  isHost: boolean;
  provider: Provider;
  onVote: (value: -1 | 0 | 1) => void;
  onRemove: () => void;
}) {
  const ups = useBounce<HTMLSpanElement>(item.my_vote === 1);
  const downs = useBounce<HTMLSpanElement>(item.my_vote === -1);
  return (
    <li className="song" data-id={item.id}>
      <div className={`card${item.mine ? " mine" : ""}`}>
        <Art src={item.image} href={sourceUrl(provider, item.track_id)} />
        <SongText
          name={item.name}
          artists={item.artists}
          by={
            eta !== null
              ? `Yours, about ${eta} min`
              : item.source === "genre"
                ? "Genre pick"
                : pickedBy(item.requested_by ?? "Someone")
          }
          provider={provider}
          trackId={item.track_id}
        />
        {isHost && (
          <AskFirst className="text-button" label="Remove" sure="Tap again to remove" name={item.name} onSure={onRemove} />
        )}
      </div>
      <button
        className="vote up"
        aria-pressed={item.my_vote === 1}
        aria-label={`Vote ${item.name} up, ${item.ups} so far`}
        onClick={() => onVote(item.my_vote === 1 ? 0 : 1)}
      >
        <Arrow />
        <span className="count" ref={ups}>
          {item.ups}
        </span>
      </button>
      <button
        className="vote down"
        aria-pressed={item.my_vote === -1}
        aria-label={`Vote ${item.name} down, ${item.downs} so far`}
        onClick={() => onVote(item.my_vote === -1 ? 0 : -1)}
      >
        <Arrow down />
        <span className="count" ref={downs}>
          {item.downs}
        </span>
      </button>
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
  onRequest: (t: Track) => Promise<boolean>;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const typed = useRef(q);
  typed.current = q;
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

  if (disabled) return <p className="note">The host has paused requests for now.</p>;

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const query = q.trim();
          if (query.length >= 2) runSearch(query);
        }}
      >
        <label htmlFor="song-search">{searchAsYouType ? "Song or artist" : "Song and artist"}</label>
        <div className={searchAsYouType ? undefined : "join"}>
          <input
            id="song-search"
            className="input"
            type="search"
            autoComplete="off"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            enterKeyHint="search"
            maxLength={100}
          />
          {!searchAsYouType && (
            <button className="key" disabled={busy || q.trim().length < 2}>
              Search
            </button>
          )}
        </div>
      </form>
      {remaining !== null && (
        <p className="note">
          {remaining > 0 ? `You can add ${remaining} more.` : "Your requests are full. Add more once one plays."}
        </p>
      )}
      {busy && <p className="note">Searching…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {results.length > 0 && (
        <>
          <ul className="results">
            {results.map((t) => (
              <li key={t.id}>
                <Art src={t.image} href={sourceUrl(provider, t.id)} />
                <div>
                  <h3>{t.name}</h3>
                  <p>
                    {t.artists}, {fmt(t.duration_ms)}
                    {t.kind === "audio" && ". Audio only, so it uses less data"}
                  </p>
                  <SourceLink provider={provider} trackId={t.id} />
                </div>
                <button
                  className="add"
                  aria-label={`Add ${t.name}`}
                  disabled={remaining !== null && remaining <= 0}
                  onClick={async () => {
                    const added = await onRequest(t);
                    // A failed one stays, to try again. So does a new search started in the meantime.
                    if (!added || typed.current !== q) return;
                    setQ("");
                    setResults([]);
                  }}
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
          {provider === "spotify" && <SpotifyLogo />}
        </>
      )}
    </div>
  );
}

function HostSettings({
  state,
  act,
}: {
  state: RoomState;
  act: Act;
}) {
  const { room } = state;
  const youtube = room.provider === "youtube";
  const set = (patch: Record<string, unknown>) => act("host", { action: "settings", ...patch }, "Saved");
  const skipOptions = [
    { ratio: 0.34, label: "A third" },
    { ratio: 0.5, label: "Half" },
    { ratio: 0.75, label: "Most" },
    { ratio: 1, label: "All" },
  ];
  // Older sessions may hold 0.6; show it as the nearest option.
  const currentSkip = skipOptions.reduce((best, o) =>
    Math.abs(o.ratio - room.skip_ratio) < Math.abs(best.ratio - room.skip_ratio) ? o : best,
  );

  return (
    <div className="settings">
      <Choice
        title="Where are you?"
        options={[
          {
            label: "Car",
            on: room.mode === "car",
            pick: () =>
              set({ mode: "car", skip_ratio: 0.5, max_pending_per_guest: 2, ...(youtube && { data_saver: true }) }),
          },
          {
            label: "Party",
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
      <Toggle title="Stop new people joining" on={room.locked} onChange={() => set({ locked: !room.locked })} />
      {youtube && (
        <Toggle title="Save data" on={room.data_saver} onChange={() => set({ data_saver: !room.data_saver })} />
      )}
    </div>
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
    <div role="group" aria-label={title}>
      <p>{title}</p>
      <div className="seg">
        {options.map((o) => (
          <button key={o.label} aria-pressed={o.on} onClick={o.pick}>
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
      <p>{title}</p>
      <button
        className="switch"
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
      <Arch>
        <Brand />
        <h1>You&apos;re joining {code}</h1>
      </Arch>
      <form
        className="join-room"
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
        <div>
          <label htmlFor="my-name">Your name</label>
          <input
            id="my-name"
            className="input"
            value={name}
            maxLength={24}
            autoComplete="given-name"
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="main" disabled={busy || !name.trim()}>
          Join session
        </button>
      </form>
      <p className="small">
        By joining you agree to the <a href="/terms">terms</a> and to us keeping your name and votes for this
        session. <a href="/privacy">Privacy</a>
      </p>
    </main>
  );
}
