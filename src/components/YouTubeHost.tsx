"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
}: {
  base: string;
  state: RoomState;
  receivedAt: number;
  refresh: () => Promise<void>;
  flash: (msg: string) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const player = useRef<any>(null);
  const current = useRef<string | null>(null);
  const busy = useRef(false);
  const lastIdleTry = useRef(0);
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

  const advance = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await fetch(`${base}/advance`, { method: "POST", cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Couldn't get the next song");
      if (body.track) play(body.track as Track);
      else {
        current.current = null;
        setIdle(true);
        player.current?.stopVideo?.();
      }
    } catch (e) {
      flash((e as Error).message);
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
    if (state.room.skip_signal && current.current) {
      advance();
      return;
    }
    const hasSomething = state.queue.length > 0 || !!state.up_next || state.genres.length > 0;
    if (idle && hasSomething && Date.now() - lastIdleTry.current > 10_000) {
      lastIdleTry.current = Date.now();
      advance();
    }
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
      {state.room.data_saver && (
        <p className="muted small" style={{ margin: 0 }}>
          📉 Data saver on: small player so YouTube streams at low quality. Turn it off in Host controls for a TV.
        </p>
      )}
      {!started ? (
        <button className="btn primary block" disabled={!ready} onClick={start}>
          {ready ? "▶ Start the music" : "Loading player…"}
        </button>
      ) : idle ? (
        <p className="muted small" style={{ margin: 0 }}>
          Waiting for requests. Songs start playing here as soon as someone adds one.
        </p>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>
          Keep this screen on and open — this is the speaker. Connect your phone or laptop to the car or speaker.
        </p>
      )}
    </section>
  );
}
