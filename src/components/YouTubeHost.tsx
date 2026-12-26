"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { RoomState } from "@/lib/shared";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytReady: Promise<any> | null = null;
function loadYouTubeApi(): Promise<any> {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve) => {
    if (window.YT?.Player) return resolve(window.YT);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(script);
  });
  return ytReady;
}

type Track = { id: string; name: string; artists: string; duration_ms: number; progress_ms?: number };

/**
 * The host's screen is the player in YouTube sessions. It plays whatever the server says
 * is next, reports progress so everyone sees it, and moves on when a video ends or the
 * room votes to skip.
 */
export default function YouTubeHost({
  base,
  state,
  receivedAt,
  refresh,
  flash,
  children,
}: {
  base: string;
  state: RoomState;
  receivedAt: number;
  refresh: () => Promise<void>;
  flash: (msg: string) => void;
  /** The playing song and its skip buttons, shown under the video. */
  children?: ReactNode;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const player = useRef<any>(null);
  const current = useRef<string | null>(null);
  const busy = useRef(false);
  const lastIdleTry = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeLock = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [idle, setIdle] = useState(true);

  const keepAwake = useCallback(async () => {
    try {
      const nav = navigator as any;
      if (nav.wakeLock && !wakeLock.current) {
        wakeLock.current = await nav.wakeLock.request("screen");
        wakeLock.current.addEventListener?.("release", () => (wakeLock.current = null));
      }
    } catch {
      /* not supported or denied */
    }
  }, []);

  const play = useCallback((track: Track, startMs = 0) => {
    current.current = track.id;
    setIdle(false);
    player.current?.loadVideoById({ videoId: track.id, startSeconds: Math.floor(startMs / 1000) });
  }, []);

  const advance: () => Promise<void> = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    if (retry.current) clearTimeout(retry.current);
    let tryAgain = true;
    try {
      const res = await fetch(`${base}/advance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ after: current.current }),
        cache: "no-store",
      });
      tryAgain = res.ok || res.status >= 500;
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) throw new Error(body?.error || "Couldn't get the next song");
      if (body.track) {
        // "Not moved" with the video we're already on means this was an old request: let it play.
        if (body.moved || body.track.id !== current.current) play(body.track as Track);
      } else {
        current.current = null;
        setIdle(true);
        player.current?.stopVideo?.();
      }
    } catch (e) {
      flash((e as Error).message);
      // Without this, one lost answer on a bad signal would stop the music for good.
      if (tryAgain) retry.current = setTimeout(advance, 3000);
    } finally {
      busy.current = false;
      refresh();
    }
  }, [base, play, flash, refresh]);

  // Create the player once.
  useEffect(() => {
    let cancelled = false;
    loadYouTubeApi().then((YT) => {
      if (cancelled || !mount.current) return;
      // Give YouTube its own node so React never touches the iframe it swaps in.
      const el = document.createElement("div");
      mount.current.appendChild(el);
      player.current = new YT.Player(el, {
        width: "100%",
        height: "100%",
        playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: () => setReady(true),
          onStateChange: (e: any) => {
            if (e.data === YT.PlayerState.ENDED) advance();
          },
          onError: () => {
            flash("That video can't play here, moving on");
            advance();
          },
        },
      });
    });
    return () => {
      cancelled = true;
      if (retry.current) clearTimeout(retry.current);
      player.current?.destroy?.();
      player.current = null;
      wakeLock.current?.release?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Report progress so guests see the progress bar and the server can lock in the next song.
  useEffect(() => {
    const timer = setInterval(() => {
      const p = player.current;
      if (!p?.getPlayerState || !current.current) return;
      const playing = p.getPlayerState() === 1;
      fetch(`${base}/player`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: current.current,
          positionMs: (p.getCurrentTime?.() ?? 0) * 1000,
          durationMs: (p.getDuration?.() ?? 0) * 1000,
          playing,
        }),
      }).catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [base]);

  // React to the room: skip votes, and new requests arriving while nothing is playing.
  useEffect(() => {
    if (!started) return;
    // Screens can arrive late, so check that the skip is for the video that's on now.
    if (state.room.skip_signal && current.current && state.now_playing?.id === current.current) {
      advance();
      return;
    }
    const hasSomething = state.queue.length > 0 || !!state.up_next || state.genres.length > 0;
    if (!idle || !hasSomething) return;
    // At most one try every 10 seconds. If it's too soon now, wait out the rest.
    const timer = setTimeout(
      () => {
        lastIdleTry.current = Date.now();
        advance();
      },
      Math.max(0, lastIdleTry.current + 10_000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [state, started, idle, advance]);

  // Re-acquire the wake lock when coming back to the tab.
  useEffect(() => {
    const onVisible = () => started && document.visibilityState === "visible" && keepAwake();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [started, keepAwake]);

  const start = () => {
    setStarted(true);
    keepAwake();
    const np = state.now_playing;
    if (np && np.id) {
      // Resume where the room left off (e.g. after a page reload).
      const elapsed = np.is_playing ? Date.now() - receivedAt : 0;
      play(np, np.progress_ms + elapsed);
    } else {
      lastIdleTry.current = Date.now();
      advance();
    }
  };

  return (
    <section className="card stack" style={{ marginTop: 16 }}>
      <div className={`yt-frame${state.room.data_saver ? " saver" : ""}`} ref={mount} />
      {started && children}
      {!started ? (
        <button className="btn primary block" disabled={!ready} onClick={start}>
          {ready ? "▶ Start the music" : "Loading player…"}
        </button>
      ) : (
        <p className="muted small" style={{ margin: "12px 0 0" }}>
          {idle ? "Waiting for a song. Add one below." : "Keep this screen open. It\u2019s the speaker."}
        </p>
      )}
    </section>
  );
}
