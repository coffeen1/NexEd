/**
 * Mutual exclusion per key (one learner's course). The self-hosted build runs
 * as one process, so an in-process promise chain is enough. A hosted service
 * with several instances must swap in a distributed implementation (Postgres
 * advisory locks, or row locks inside a transaction) behind this interface.
 */
export interface Locks {
  withLock<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export class InProcessLocks implements Locks {
  private chains = new Map<string, Promise<unknown>>();

  withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => {
      if (this.chains.get(key) === tail) this.chains.delete(key);
    });
    return run;
  }
}
