/**
 * Loaded before every test file (see "test" in package.json). It lets Node run the app's own
 * TypeScript straight from src/, with stand-ins for Next.js, Supabase, Spotify and YouTube,
 * so nothing here can reach a live service or needs a real key.
 */
import { createRequire, registerHooks, stripTypeScriptTypes } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fakeFetch } from "./services.mjs";

const SRC = new URL("../../src/", import.meta.url);

// Set here, not read from .env.local, so a real key on this computer is never used.
Object.assign(process.env, {
  APP_URL: "http://127.0.0.1:3000",
  SPOTIFY_CLIENT_ID: "test-client",
  SPOTIFY_CLIENT_SECRET: "test-secret",
  SUPABASE_URL: "http://supabase.invalid",
  SUPABASE_SECRET_KEY: "test-key",
  YOUTUBE_API_KEY: "test-key",
});
globalThis.fetch = fakeFetch;

const STAND_INS = {
  "server-only": "./empty.mjs",
  "next/headers": "./next-headers.mjs",
  "next/server": "./next-server.mjs",
  "@supabase/supabase-js": "./supabase.mjs",
};

/** The project's TypeScript if it's installed, otherwise the converter built into Node 22 and 24. */
let ts = null;
try {
  ts = createRequire(import.meta.url)("typescript");
} catch {
  /* npm install hasn't been run */
}
function toJavaScript(source, fileName) {
  if (!ts) return stripTypeScriptTypes(source, { mode: "transform", sourceMap: true, sourceUrl: fileName });
  const { ESNext } = ts.ModuleKind;
  return ts.transpileModule(source, {
    fileName,
    compilerOptions: { module: ESNext, target: ts.ScriptTarget.ES2022, inlineSourceMap: true },
  }).outputText;
}

registerHooks({
  resolve(specifier, context, next) {
    if (STAND_INS[specifier]) return { url: new URL(STAND_INS[specifier], import.meta.url).href, shortCircuit: true };
    let file = null;
    if (specifier.startsWith("@/")) file = new URL(specifier.slice(2), SRC);
    else if (specifier.startsWith(".") && context.parentURL?.startsWith(SRC.href)) file = new URL(specifier, context.parentURL);
    if (file && existsSync(`${fileURLToPath(file)}.ts`)) {
      return { url: pathToFileURL(`${fileURLToPath(file)}.ts`).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith(SRC.href) || !url.endsWith(".ts")) return next(url, context);
    const file = fileURLToPath(url);
    return { format: "module", source: toJavaScript(readFileSync(file, "utf8"), file), shortCircuit: true };
  },
});
