/** Stand-in for next/headers: each pretend person has their own cookies. */
import { AsyncLocalStorage } from "node:async_hooks";

const browser = new AsyncLocalStorage();

/** Runs a request as the person holding these cookies. */
export const withCookies = (jar, run) => browser.run(jar, run);

export async function cookies() {
  const jar = browser.getStore() ?? {};
  return {
    get: (name) => (name in jar ? { name, value: jar[name] } : undefined),
    set: (name, value) => void (jar[name] = value),
    delete: (name) => void delete jar[name],
  };
}

export async function headers() {
  return new Headers({ "x-forwarded-for": "192.0.2.1" });
}
