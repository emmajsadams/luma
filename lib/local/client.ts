import { ConvexHttpClient } from "convex/browser";
import { localToken } from "./runtime";

/** A Convex client acting as one local owner. Refreshes its token before the hour is up. */
export function localClient(url: string, subject: string) {
  const client = new ConvexHttpClient(url, { logger: false });
  let expires = 0;
  return async () => {
    if (Date.now() > expires) {
      client.setAuth(await localToken(subject));
      expires = Date.now() + 50 * 60_000;
    }
    return client;
  };
}
export function localDate(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
