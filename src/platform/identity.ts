/** The request has no signed-in user. */
export class UnauthorizedError extends Error {}

/**
 * Who is learning. Self-hosted has one learner ("local"). A hosted build
 * implements this with its auth provider's session (e.g. Auth.js or Clerk)
 * and returns that user's stable id; every storage call is already scoped by it.
 */
export interface Identity {
  learnerId(req?: Request): Promise<string>;
}

export class LocalIdentity implements Identity {
  async learnerId(): Promise<string> {
    return "local";
  }
}

/** Cookie that gives each browser its own learner in demo mode (set by proxy.ts). */
export const VISITOR_COOKIE = "nexed_visitor";
const VISITOR_ID = /^v-[a-f0-9]{32}$/;

export function newVisitorId(): string {
  return `v-${crypto.randomUUID().replace(/-/g, "")}`;
}

export function isVisitorId(id: string | undefined | null): id is string {
  return !!id && VISITOR_ID.test(id);
}

/** Reads one cookie from a request's Cookie header. */
export function readCookie(req: Request | undefined, name: string): string | undefined {
  const header = req?.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/**
 * Public demo: each browser is its own learner, so visitors don't see or change
 * each other's courses. Requests without a valid visitor cookie share "demo".
 */
export class DemoVisitorIdentity implements Identity {
  async learnerId(req?: Request): Promise<string> {
    const id = readCookie(req, VISITOR_COOKIE);
    return isVisitorId(id) ? id : "demo";
  }
}
