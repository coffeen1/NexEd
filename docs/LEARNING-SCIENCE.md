# How NexEd teaches

NexEd's goal is the outcome of the best one-to-one tutoring, which in Bloom's classic studies moved the average student about two standard deviations above classroom teaching. Later replications find smaller but still large effects; the ingredients that produce them are well established. This page maps each one to where it lives in the code, so the claims can be checked and measured.

| Principle | What the research says | Where NexEd does it |
|---|---|---|
| **Mastery learning** | Don't move on until the foundation is solid; gaps compound. | A unit completes only when every objective is held (≥ 0.8) on *calibrated* evidence (`applyReview` in `src/engine/scheduler.ts`). The reviewer's own "unit complete" opinion is not enough. Prerequisites gate units. |
| **Calibrated assessment** | Tutors and LLM graders over-credit learners who were told, agreed, or needed hints. | The reviewer counts unaided / helped / wrong attempts and transfer. `calibrateMastery` (`src/engine/memory-model.ts`) combines them with a Beta-Bernoulli estimate: being told earns nothing, "held" needs two clean unaided answers, ≥ 0.9 needs transfer to a new case. |
| **Spaced retrieval** | Recall decays on a power curve; retrieving just before forgetting strengthens memory most. | FSRS-style memory model per objective (stability, difficulty, lapses). Reviews are scheduled when predicted recall drops to 90%. The dashboard shows "recall today" next to mastery. |
| **Retrieval warm-ups** | Retrieving prerequisites before new material primes it and strengthens both. | Learning sessions open with 1–2 objectives from the unit's prerequisites that have the lowest predicted recall (`pickWarmup`). |
| **Interleaving** | Mixing problem types trains choosing the right method, which blocked practice skips. | Mixed practice picks the weakest objectives across units and round-robins them; the tutor mixes partly learned objectives. |
| **Worked examples → fading** | Novices learn faster from worked examples, then partially worked ones, then solo problems. Experts are slowed by them (expertise reversal). | Tutor protocol step 3 and 2 (`TUTOR_SYSTEM` in `src/engine/prompts.ts`). |
| **Generation / Socratic questioning** | Producing an answer beats reading one; hints should be minimal. | Every message ends in a question that requires using the idea; smallest-useful-hint ladder; full answers only after two attempts. |
| **Misconception repair** | Wrong answers come from coherent wrong models; restating the rule doesn't fix them, a visible conflict does. | Protocol step 5; misconceptions are carried in the learner profile and journal across sessions. |
| **Metacognitive calibration** | Learners who know what they don't know study better. | The tutor asks for confidence before revealing answers; the reviewer records over/under-confidence. |
| **Transfer and application** | Knowledge used on realistic tasks becomes usable skill. | Mastery checks use new cases. Each module has an applied project with a deliverable and an expert rubric, coached in a dedicated session. Objectives climb from explain → apply → analyse → create. |

## How we know it works

`npm run eval` runs three suites against the real model (`evals/`):

- **Review calibration**: hand-labelled transcripts (only told, heavy hints, persistent misconception, fluent transfer...). Reports mean error and the *false mastery rate*: how often a learner would be told they've mastered something they haven't. Raw judge scores are reported next to calibrated ones so the effect of calibration is visible.
- **Tutoring**: a simulated learner with a hidden misconception talks to the tutor for several turns. An expert rubric scores diagnosis, repair, active learning, hinting, mastery checks, accuracy and concision; deterministic checks count message length, question rate, flattery and unearned progress markers.
- **Curriculum**: plans for three kinds of gap, checked for vague objectives, project coverage, unit sizing and time at the learner's budget, and graded against the best programs an expert knows.

Thresholds are in `evals/run.ts`. `--strict` makes a failing threshold fail the run.
