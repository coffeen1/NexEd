# NexEd

**Learn anything, from where you are to where you want to be.**

You tell NexEd a topic, your current level and the level you want to reach. It:

1. **Measures** what you already know with a short placement quiz.
2. **Plans** a full curriculum: modules, units and concrete objectives, ordered by dependency, with what you already know cut out and the highest-leverage material first.
3. **Remembers** you in a per-course memory folder: mastery of every objective, a spaced-review schedule, a learner profile and a journal of every session.
4. **Teaches** each unit first with a **lesson** you read and watch: short parts, each with a narrated animated explainer that plays like a video (made in the browser with an on-device neural voice, no video files or paid APIs) and a written explanation with a worked example, a question that stops you before the next part, a write-it-from-memory recap, and a quiz at the end. Then it **practises** the unit with an AI tutor built on learning science: retrieval warm-ups, worked then faded examples, Socratic questions with minimal hints, misconception repair, and an unaided transfer problem before anything counts as mastered.
5. **Reviews** what you learned on a spaced schedule so it sticks, and offers **mixed practice**: varied problems across units you have studied, weakest areas first.
6. **Applies** each module in a realistic project with a deliverable and an expert rubric, coached like a mentor would.
7. **Measures honestly**: mastery is calibrated from counted evidence (being told earns nothing, hints earn partial credit), and reviews follow a forgetting-curve model so they land just before you'd forget.
8. **Adapts**: test out of any unit you already know, or tell it how to change the plan ("more on taxes", "too basic") and it rewrites the curriculum while keeping your progress.

## Quick start

```bash
npm install
cp .env.example .env.local      # add your ANTHROPIC_API_KEY (or run `ant auth login`)
npm run dev                     # http://localhost:3000
```

### Use your own AI account

Open **AI account** in the top bar to choose what powers the tutor:

- **Claude API key**: paste it on the AI account page (NexEd checks it with Anthropic before saving), or set `ANTHROPIC_API_KEY` in `.env.local` / run `ant auth login`. Billed per token.
- **ChatGPT Plus or Pro**: click *Continue with ChatGPT*, sign in on openai.com and approve plan usage. NexEd then runs on your ChatGPT plan through OpenAI's official [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) flow (OAuth with PKCE; no API key, and tokens stay in `data/settings/provider.json`). Usage counts against your plan's limits and shows as $0 in cost tracking. Open NexEd on the machine it runs on, since OpenAI redirects back to `127.0.0.1`. OpenAI allows this for open-source and self-hosted apps only, so it is turned off when `NEXED_HOSTED=1`.
- **Claude Pro or Max can't be connected.** Anthropic doesn't allow third-party apps to offer Claude.ai login or use subscription plan limits ([policy](https://code.claude.com/docs/en/legal-and-compliance)), so Claude access goes through the API.

You can switch at any time; courses and memory are unaffected.

Without an AI account connected, NexEd won't create courses: it points you to **AI account** instead. To click through the app with no account at all, demo mode serves the same sample real-estate course whatever topic you enter, with a banner saying so (and courses made this way are marked "Demo content"):

```bash
NEXED_FAKE_LLM=1 npm run dev
```

Checks:

```bash
npm run eval      # tutoring-quality evals against the real model (see docs/LEARNING-SCIENCE.md)
npm test          # engine + full learning loop against a fake model
npm run typecheck
npm run build
```

## Study for a class (Canvas)

Click **Study for a class** on the home page. NexEd pulls a course from Canvas (syllabus, modules, pages, slides and files read as text, assignment and quiz instructions with due dates, exam dates from the calendar, announcements), and you can add your own PDFs, PowerPoint or Word files, links and notes. It then writes a study guide that matches each quiz and exam to the topics it covers, plans units around those dates (soonest test first), and grounds every lesson, check and tutor session in the passages of your class material on that topic, in your instructor's notation. The dashboard shows what's coming up, how ready you are for each test, and a "Practice for the exam" button that drills only that test's material.

To connect Canvas, paste the link to your class (copy it from your browser while you're on the class in Canvas) and click **Sign in with my school login**. NexEd opens a browser window (the Edge or Chrome already on your computer) on your school's own sign-in page. Sign in as usual, including Duo or any other second step. NexEd never sees or saves your password: once Canvas says you're in, it copies that Canvas session into memory, closes the window and reads the class as you. The session is forgotten when NexEd stops; **Sign out** also deletes the window's saved browser profile (`data/canvas-browser`). This only works in NexEd on your own computer.

If your school lets students make one, a personal access token works too (**Account → Settings → Approved Integrations → + New Access Token**, under "Have a Canvas access token instead?"). It is stored only in your data folder (`settings/provider.json`) and sent only to your school's Canvas. The hosted demo never connects to Canvas and offers a sample finance class instead.

Code: `src/class/` (Canvas client, `browser-login.ts` for the school sign-in window, text extraction, retrieval and prompts), class routes under `app/api/classes`, `app/api/canvas` and `app/api/courses/[courseId]/class`.

## The memory folder

Every course is a folder of plain files you can open, back up or edit:

```
data/learners/<learner>/courses/<course>/
  course.json       topic, levels, hours per week, status
  placement.json    the placement quiz and how you did
  curriculum.json   the plan (machine readable)
  curriculum.md     the plan (human readable)
  progress.json     mastery (0–1), memory stability and next review date for every objective
  profile.md        how you learn, strengths, misconceptions (AI-maintained)
  journal.md        one entry per session: what was covered, evidence, what's next
  sessions/*.json   full tutoring transcripts
  checks/*.json     test-out quizzes
  lessons/*.json    each unit's lesson (reading, explainer scenes, checks, quiz with answer keys)
  lesson-progress/*.json  your answers to a lesson's checks, your recap and quiz result
  history/*.json    earlier versions of the plan
  usage.json        tokens and estimated AI cost, per purpose
```

You can also read the profile, journal and plan in the app from a course's **Memory** page.

## Deploy to Vercel (hosted prototype)

1. Import the repo in Vercel (framework: Next.js, production branch: `main`). Pushes to `main` deploy to production and every pull request gets a preview URL.
2. In the project's **Storage** tab, create a **Blob** store with **Private** access and connect it to the project. NexEd then keeps the memory folder there (same layout as `data/`), because a serverless disk doesn't persist.
3. Pick how it gets its AI, in **Settings → Environment Variables**:
   - **UI prototyping (free):** `NEXED_FAKE_LLM=1`. Every course uses canned sample content, so no AI is billed and the site can stay open to anyone with the link (add `NEXED_ACCESS_PASSWORD` if you'd rather not).
   - **Real tutoring:** `NEXED_ACCESS_PASSWORD` (a password you share with testers; every page asks for it once and remembers it for 30 days), then paste a Claude API key on the app's **AI account** page, or set `ANTHROPIC_API_KEY` here. Hosted deployments with no password and no demo mode refuse all requests, so nobody can spend your AI credits by finding the URL.
4. Redeploy.

On Vercel, hosted mode is on automatically (`VERCEL=1`, or set `NEXED_HOSTED=1` elsewhere): ChatGPT plan sign-in is off (OpenAI only allows it for apps you run yourself, and it redirects to `127.0.0.1`). In demo mode each browser gets its own sample courses (a `nexed_visitor` cookie), so public visitors don't see each other's work. Otherwise everyone who can open the site shares one learner, which is fine for a password-protected prototype; real accounts come with Auth.js (see `docs/ARCHITECTURE.md`).

## How it works

See [docs/LEARNING-SCIENCE.md](docs/LEARNING-SCIENCE.md) for the teaching method and how it is measured, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the code layout and the plan for a hosted service (accounts, database, payments).

```
app/                     Next.js UI and API routes (thin)
src/server.ts            composition root: storage + model + learner identity
src/engine/
  service.ts             the learning loop: create → placement → plan → session ⇄ tutor → review
  scheduler.ts           pure logic: next unit, prerequisites, warm-ups, practice, progress updates
  memory-model.ts        pure logic: forgetting curve, review scheduling, calibrated mastery
  lesson.ts              unit lessons: schema, prompt, grading, what the tutor is told afterwards
  prompts.ts             every prompt in one place
  llm.ts                 model port + Anthropic implementation (Claude, structured outputs, streaming)
  fake-llm.ts            offline model for tests and demos
  types.ts               data model and the JSON schemas the model fills
src/storage/
  storage.ts             persistence port
  file-storage.ts        the memory-folder implementation
```

- **Curriculum, placement and session reviews** use structured outputs, so the model's plan is validated JSON, not free text.
- **The tutor** streams replies. Each session's context is the course, the curriculum outline, the unit's objectives with your current mastery, your profile and recent journal.
- **During a lesson** the tutor marks each objective the learner demonstrates, which drives a live checklist.
- **Ending a session** (or leaving one idle for 2 hours) sends the transcript to a reviewer prompt that scores each objective *from evidence in your answers*, then the scheduler updates mastery, unlocks units and sets review dates.
- **Cost tracking:** every model call's tokens are priced at list rates and summed per course (`usage.json`). The dashboard shows total cost and cost per study hour, which is the key input for pricing a hosted plan.
- **Model:** `claude-opus-5-5` by default (`NEXED_MODEL` to change). Server-side refusal fallbacks are on so a false-positive decline doesn't dead-end a lesson.

## Built to run self-hosted or as a service

The engine never touches the filesystem, the user, or a specific model directly. Three seams in `src/server.ts` decide how it runs:

| Seam | Self-hosted (today) | Hosted service |
| --- | --- | --- |
| `Storage` | `FileStorage` memory folder | Postgres/S3 implementation of the same interface |
| `LLM` | your own API key or ChatGPT plan (`ProviderRouter`) | managed key, usage metering, per-plan model choice |
| `currentLearnerId` | single local learner | the signed-in user |

So the same codebase can ship as an open-source app, a paid hosted service, or both (open core). A hosted or paid NexEd that wants to offer "Continue with ChatGPT" must apply to OpenAI first; until then set `NEXED_HOSTED=1`.

## Credits

The teaching approach (measure, plan, teach in single reasoning steps, practice) is inspired by [LearnHarness](https://github.com/amosblomqvist/learnharness). NexEd is an independent codebase and contains none of its code.

## License

Not yet chosen. All rights reserved until a license is added.

Made with the assistance of AI coding tools.
