import { safeNext } from "@/src/platform/access-gate";

export const metadata = { title: "Unlock · NexEd" };

export default async function UnlockPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto" }}>
      <h1>This NexEd is private</h1>
      <p className="muted">Enter the access password to continue.</p>
      <form method="post" action="/api/unlock">
        <input type="hidden" name="next" value={safeNext(next)} />
        <input type="password" name="password" autoFocus required autoComplete="current-password" aria-label="Access password" style={{ width: "100%", marginBottom: 12 }} />
        {error && <p className="error">That password didn&apos;t match.</p>}
        <button className="btn" type="submit">
          Unlock
        </button>
      </form>
    </div>
  );
}
