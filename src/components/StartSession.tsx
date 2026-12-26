"use client";

import { useEffect, useRef, useState } from "react";

const MODES = [
  { value: "car", label: "Car" },
  { value: "party", label: "Party" },
] as const;

const SERVICES = [
  { value: "youtube", name: "YouTube", note: "Free. Plays on this device, so keep it on." },
  { value: "spotify", name: "Spotify", note: "Needs Premium. Only invited accounts for now." },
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
        className="main"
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
      className="start"
      aria-label="Start a session"
      action={spotify ? "/api/auth/login" : "/api/rooms/create"}
      method="get"
    >
      <div className="seg" role="group" aria-label="Where are you?">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            aria-pressed={mode === m.value}
            onClick={() => setMode(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <input type="hidden" name="mode" value={mode} />
      <fieldset>
        <legend>Play music from</legend>
        {SERVICES.map((s) => (
          <label key={s.value} className="service">
            <input
              type="radio"
              name="service"
              value={s.value}
              checked={service === s.value}
              onChange={() => setService(s.value)}
            />
            <span>
              <b>{s.name}</b>
              {s.note}
            </span>
          </label>
        ))}
      </fieldset>
      {!spotify && (
        <div>
          <label htmlFor="host-name">Your name</label>
          <input id="host-name" className="input" name="name" maxLength={24} autoComplete="given-name" />
        </div>
      )}
      <button className="main">{spotify ? "Continue with Spotify" : "Start session"}</button>
    </form>
  );
}
