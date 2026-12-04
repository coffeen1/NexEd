# NexEd

**Learn anything, from where you are to where you want to be.**

You tell NexEd a topic, your current level and the level you want to reach. It:

1. **Measures** what you already know with a short placement quiz.
2. **Plans** a full curriculum: modules, units and concrete objectives, ordered by dependency, with what you already know cut out and the highest-leverage material first.
3. **Remembers** you in a per-course memory folder: mastery of every objective, a spaced-review schedule, a learner profile and a journal of every session.
4. **Teaches** you through it one unit at a time with an AI tutor that explains in small steps, makes you answer, and repairs misconceptions before moving on.
5. **Reviews** what you learned on a spaced schedule so it sticks, and offers **mixed practice**: varied problems across units you have studied, weakest areas first.
6. **Adapts**: test out of any unit you already know, or tell it how to change the plan ("more on taxes", "too basic") and it rewrites the curriculum while keeping your progress.

## Quick start

```bash
npm install
cp .env.example .env.local      # add your ANTHROPIC_API_KEY (or run `ant auth login`)
npm run dev                     # http://localhost:3000
```

Try it without an API key (canned demo responses):

```bash
NEXED_FAKE_LLM=1 npm run dev
```

Checks:

```bash
npm test          # engine + full learning loop against a fake model
npm run typecheck
npm run build
```

## The memory folder

Every course is a folder of plain files you can open, back up or edit:

```
data/learners/<learner>/courses/<course>/
  course.json       topic, levels, hours per week, status
  placement.json    the placement quiz and how you did
  curriculum.json   the plan (machine readable)
  curriculum.md     the plan (human readable)
  progress.json     mastery (0–1) + next review date for every objective
  profile.md        how you learn, strengths, misconceptions (AI-maintained)
  journal.md        one entry per session: what was covered, evidence, what's next
  sessions/*.json   full tutoring transcripts
  checks/*.json     test-out quizzes
  history/*.json    earlier versions of the plan
  usage.json        tokens and estimated AI cost, per purpose
```

You can also read the profile, journal and plan in the app from a course's **Memory** page.

## How it works

```
app/                     Next.js UI and API routes (thin)
src/server.ts            composition root: storage + model + learner identity
src/engine/
  service.ts             the learning loop: create → placement → plan → session ⇄ tutor → review
  scheduler.ts           pure logic: next unit, prerequisites, spaced repetition, progress updates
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
| `LLM` | your own API key | managed key, usage metering, per-plan model choice |
| `currentLearnerId` | single local learner | the signed-in user |

So the same codebase can ship as an open-source app, a paid hosted service, or both (open core).

## Credits

The teaching approach (measure, plan, teach in single reasoning steps, practice) is inspired by [LearnHarness](https://github.com/amosblomqvist/learnharness). NexEd is an independent codebase and contains none of its code.

## License

Not yet chosen. All rights reserved until a license is added.

Made with the assistance of AI coding tools.
