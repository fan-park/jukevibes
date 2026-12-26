"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function JoinForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (clean.length >= 4) router.push(`/r/${clean}`);
      }}
    >
      <label htmlFor="code">Got a code?</label>
      <div className="join">
        <input
          id="code"
          className="input code-input"
          value={clean}
          onChange={(e) => setCode(e.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
          inputMode="text"
        />
        <button className="key" disabled={clean.length < 4}>
          Join
        </button>
      </div>
    </form>
  );
}
