/**
 * A single shared password in front of the whole app, for prototypes hosted
 * on the public internet. Set NEXED_ACCESS_PASSWORD to turn it on. Hosted
 * deployments without one are locked (fail closed) rather than open.
 *
 * The browser keeps an HMAC of the password in an httpOnly cookie, never the
 * password itself, so changing the password signs everyone out. Uses Web
 * Crypto only, so it runs in the proxy.
 *
 * Exception: a hosted demo (NEXED_FAKE_LLM=1, canned content, no AI cost) may
 * run without a password, so UI prototypes can be shared by link.
 */
import { isHosted } from "./hosting";

export const ACCESS_COOKIE = "nexed_access";
export const ACCESS_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export type GateState = "open" | "locked" | "misconfigured";

export function gateState(
  env: { password?: string; hosted: boolean; demo?: boolean } = {
    password: process.env.NEXED_ACCESS_PASSWORD,
    hosted: isHosted(),
    demo: process.env.NEXED_FAKE_LLM === "1",
  },
): GateState {
  if (env.password) return "locked";
  return env.hosted && !env.demo ? "misconfigured" : "open";
}

/** A hosted install that anyone with the link can use (an open demo). Real AI keys must not be saved there. */
export const isOpenToPublic = () => isHosted() && !process.env.NEXED_ACCESS_PASSWORD;

async function hmacHex(key: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The cookie value that proves someone entered `password`. */
export const accessToken = (password: string) => hmacHex(password, "nexed-access-v1");

/** Compare without leaking where two strings differ (both are hashed first, so lengths match). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([hmacHex("nexed-compare", a), hmacHex("nexed-compare", b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export async function hasAccess(cookie: string | undefined, password: string | undefined): Promise<boolean> {
  if (!password || !cookie) return false;
  return safeEqual(cookie, await accessToken(password));
}

/** Only same-site paths, so the unlock form can't be used as an open redirect. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  return next;
}
