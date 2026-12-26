"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HostPlayer } from "@/lib/host-player";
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

/**
 * The host's screen is the player in YouTube sessions. It plays whatever the server says
 * is next, reports progress so everyone sees it, and moves on when a video ends or the
 * room votes to skip. What to play and when is decided in src/lib/host-player.ts.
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

  const host = useMemo(
    () =>
      new HostPlayer({
        async ask(after) {
          const res = await fetch(`${base}/advance`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ after }),
            cache: "no-store",
          });
          return { ...(await res.json().catch(() => ({}))), status: res.status };
        },
        play(track, startMs) {
          setIdle(false);
          player.current?.loadVideoById({ videoId: track.id, startSeconds: Math.floor(startMs / 1000) });
        },
        stop() {
          setIdle(true);
          player.current?.stopVideo?.();
        },
        flash,
        refresh,
      }),
    [base, flash, refresh],
  );
  useEffect(() => {
    host.mount();
    return () => host.unmount();
  }, [host]);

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
            if (e.data === YT.PlayerState.ENDED) host.advance();
          },
          onError: () => {
            flash("That video can't play here, moving on");
            host.advance();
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
      if (!p?.getPlayerState || !host.videoId) return;
      const playing = p.getPlayerState() === 1;
      fetch(`${base}/player`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: host.videoId,
          playId: host.playId,
          positionMs: (p.getCurrentTime?.() ?? 0) * 1000,
          durationMs: (p.getDuration?.() ?? 0) * 1000,
          playing,
        }),
      }).catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [base, host]);

  // React to the room: skip votes, and new requests arriving while nothing is playing.
  useEffect(() => host.react(state), [host, state, started, idle]);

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
    const elapsed = np?.is_playing ? Date.now() - receivedAt : 0;
    host.start(np, np ? np.progress_ms + elapsed : 0);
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
