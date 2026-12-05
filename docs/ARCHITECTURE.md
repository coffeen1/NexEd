# Architecture, and the path to a hosted service

```
app/                 Next.js UI + thin API routes
src/server.ts        composition root: picks the implementations below
src/engine/          the learning loop (no IO except through ports)
  service.ts         create → placement → plan → session ⇄ tutor → review
  scheduler.ts       pure: next unit, prerequisites, warm-ups, practice, progress updates
  memory-model.ts    pure: FSRS-6 forgetting curve, scheduling, calibrated mastery, implicit credit
  strategy.ts        pure: teaching-strategy policy (rules → exploration → Thompson sampling)
  events.ts          pure: attempt-level learning event log, wheel-spinning, prediction quality
  lesson-plan.ts     hidden, verified answer keys and dialogue plans per unit
  prompts.ts         every prompt
  llm.ts             LLM port + Anthropic implementation
src/providers/       ProviderRouter: Anthropic API or the learner's ChatGPT plan
src/storage/         Storage port; FolderStorage (memory folder) on a DocStore: local files or Vercel Blob; MemoryStorage (tests/evals)
src/platform/        ports a hosted service swaps out
  identity.ts        who is learning          (self-hosted: LocalIdentity → "local")
  entitlements.ts    may this AI call run?    (self-hosted: Unlimited)
  locks.ts           per-course mutual exclusion (self-hosted: InProcessLocks)
evals/               quality evals (see LEARNING-SCIENCE.md)
```

The engine only sees five interfaces: `Storage`, `LLM`, `Identity` (via `currentLearnerId`), `Entitlements` and `Locks`. Everything a hosted service needs is a new implementation of one of them plus wiring in `src/server.ts`. No engine or UI change is required for any step below.

## Hosted service plan

Order matters: each step ships on its own.

### 1. Accounts and sign-in
- **Choice:** Auth.js (free, self-owned, email magic link + Google) or Clerk (faster, paid past 10k MAU). Recommend Auth.js to keep the open-core story simple.
- **Work:** implement `Identity` from the auth session; throw `UnauthorizedError` (→ 401) when signed out; Next.js middleware redirects signed-out users to sign-in. Every storage call is already scoped by learner id.

### 2. Database instead of files
- **Interim (prototype on Vercel):** `FolderStorage` over `BlobDocStore` keeps the memory folder in a private Vercel Blob store, chosen automatically when `BLOB_STORE_ID`/`BLOB_READ_WRITE_TOKEN` is set. It has no cross-instance locking, so it suits a handful of testers sharing one password, not real accounts.
- **Choice:** Postgres (Neon or Supabase) with Drizzle ORM.
- **Work:** `PostgresStorage implements Storage`, added to the shared contract tests in `tests/storage-contract.test.ts` so it must behave exactly like the file and memory versions. `PostgresLocks implements Locks` with `pg_advisory_xact_lock(hashtext(key))`, required once more than one server instance runs.
- **Schema sketch:**
  - `learners(id, email, created_at)`
  - `courses(id, learner_id, request jsonb, status, archived, created_at, updated_at)`
  - `course_docs(course_id, name, value jsonb, updated_at, primary key(course_id, name))` for placement, curriculum, progress, profile, usage, checks, history: one row per memory-folder file, so the model stays inspectable and exportable.
  - `sessions(id, course_id, unit_id, kind, objective_ids, warmup_objective_ids, turns jsonb, started_at, ended_at)`
  - `journal_entries(id, course_id, markdown, created_at)`
- **Migration/export:** a "download my memory folder" button that renders the same files FileStorage writes, so self-hosted and hosted stay interchangeable.
- **Background work:** finalising abandoned sessions moves from page loads to a scheduled job (Vercel Cron or a queue).

### 3. Payments
- **Choice:** Stripe Checkout + Customer Portal, webhook-driven.
- **Work:** `subscriptions(learner_id, plan, status, period_end, stripe_customer_id)` written only by the Stripe webhook. `Entitlements` reads it: plan → monthly AI budget (`MonthlyBudget` is a ready policy) and returns `QuotaExceededError` (→ 402) with an upgrade prompt. Session reviews always run so learners never lose progress mid-session. Usage is already metered per call.
- **Pricing input:** the per-course `usage.json` ledger gives real cost per learner-hour; set plan prices from the first real runs.

### 4. Hosted model access
- Managed Anthropic key on the server; `ChatGPT plan` sign-in stays self-hosted only (`NEXED_HOSTED=1` disables it, per OpenAI's terms).
- Per-plan model choice inside `ProviderRouter` (e.g. a cheaper model for profile updates and placement on lower tiers), validated by re-running `npm run eval` per model.

### Security and privacy checklist before launch
Per-user data isolation tests; rate limiting on AI routes; transcript retention policy and delete-my-data; secrets only in the host's env; a license decision (open core) before the repo goes public.
