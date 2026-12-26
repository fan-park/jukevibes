/** Stand-in for next/headers: each pretend person has their own cookies. */
import { AsyncLocalStorage } from "node:async_hooks";

const browser = new AsyncLocalStorage();

/** Runs a request as the person holding these cookies, on this network. */
export const withCookies = (jar, run, network = "192.0.2.1") => browser.run({ jar, network }, run);

export async function cookies() {
  const { jar } = browser.getStore() ?? { jar: {} };
  return {
    get: (name) => (name in jar ? { name, value: jar[name] } : undefined),
    set: (name, value) => void (jar[name] = value),
    delete: (name) => void delete jar[name],
  };
}

export async function headers() {
  return new Headers({ "x-forwarded-for": browser.getStore()?.network ?? "192.0.2.1" });
}
