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
