"use client";

import { useEffect, useRef, useState } from "react";

const MODES = [
  { value: "car", label: "🚗 Car" },
  { value: "party", label: "🎉 Party" },
] as const;

const SERVICES = [
  { value: "youtube", name: "YouTube", note: "Free, no account. This device plays the music, so keep it on." },
  { value: "spotify", name: "Spotify", note: "Needs Spotify Premium. Only invited accounts can host for now." },
] as const;

/** One Start button. The choices (where, and which service plays) only show after it. */
export default function StartSession({ startOpen = false }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [mode, setMode] = useState<"car" | "party">("car");
  const [service, setService] = useState<"youtube" | "spotify">("youtube");
  const form = useRef<HTMLFormElement>(null);
  const tapped = useRef(false);

  // The Start button is gone once the choices show, so move the keyboard there too.
  useEffect(() => {
    if (open && tapped.current) form.current?.focus();
  }, [open]);

  if (!open) {
    return (
      <button
        className="btn primary block"
        onClick={() => {
          tapped.current = true;
          setOpen(true);
        }}
      >
        Start a session
      </button>
    );
  }

  const spotify = service === "spotify";
  return (
    <form
      ref={form}
      tabIndex={-1}
      className="card stack start fade-in"
      aria-label="Start a session"
      action={spotify ? "/api/auth/login" : "/api/rooms/create"}
      method="get"
    >
      <div className="title">Start a session</div>
      <div className="seg" role="group" aria-label="Where are you?">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            className={mode === m.value ? "on" : ""}
            aria-pressed={mode === m.value}
            onClick={() => setMode(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <input type="hidden" name="mode" value={mode} />
      <fieldset className="services">
        <legend>Play music from</legend>
        {SERVICES.map((s) => (
          <label key={s.value} className={`service${service === s.value ? " on" : ""}`}>
            <input
              type="radio"
              name="service"
              value={s.value}
              checked={service === s.value}
              onChange={() => setService(s.value)}
            />
            <span>
              <b>{s.name}</b>
              <span className="muted small">{s.note}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {!spotify && (
        <input
          className="input"
          name="name"
          placeholder="Your name"
          aria-label="Your name"
          maxLength={24}
          autoComplete="given-name"
        />
      )}
      <button className="btn primary block">{spotify ? "Continue with Spotify" : "Start"}</button>
    </form>
  );
}
