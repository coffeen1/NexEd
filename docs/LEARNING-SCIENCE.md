# How NexEd teaches

NexEd's goal is the outcome of the best one-to-one tutoring. Bloom's famous "2 sigma" has never been replicated; realistic targets are human tutoring at about d = 0.79 and step-based tutoring systems at d = 0.76 (VanLehn 2011), and 0.3 to 0.4 SD for strong programs on broad tests. The ingredients that produce those effects are well established. This page maps each one to where it lives in the code, so the claims can be checked and measured.

| Principle | What the research says | Where NexEd does it |
|---|---|---|
| **Mastery learning** | Don't move on until the foundation is solid; gaps compound. | A unit completes only when every objective is held (≥ 0.8) on *calibrated* evidence (`applyReview` in `src/engine/scheduler.ts`). The reviewer's own "unit complete" opinion is not enough. Prerequisites gate units. |
| **Calibrated assessment** | Tutors and LLM graders over-credit learners who were told, agreed, or needed hints. | The reviewer counts unaided / helped / wrong attempts and transfer. `calibrateMastery` (`src/engine/memory-model.ts`) combines them with a Beta-Bernoulli estimate: being told earns nothing, "held" needs two clean unaided answers, ≥ 0.9 needs transfer to a new case. |
| **Spaced retrieval** | Recall decays on a power curve; retrieving just before forgetting strengthens memory most. | FSRS-6 memory model per objective with the published default weights (stability, difficulty, lapses; `nextMemoryState` in `memory-model.ts`). Reviews are scheduled when predicted recall drops to 90%. The dashboard shows "recall today" next to mastery. |
| **Retrieval warm-ups** | Retrieving prerequisites before new material primes it and strengthens both. | Learning sessions open with 1–2 objectives from the unit's prerequisites that have the lowest predicted recall (`pickWarmup`). |
| **Interleaving** | Mixing problem types trains choosing the right method, which blocked practice skips. | Mixed practice picks the weakest objectives across units and round-robins them; the tutor mixes partly learned objectives. |
| **Worked examples → fading** | Novices learn faster from worked examples, then partially worked ones, then solo problems. Experts are slowed by them (expertise reversal). | Tutor protocol step 3 and 2 (`TUTOR_SYSTEM` in `src/engine/prompts.ts`). |
| **Generation / Socratic questioning** | Producing an answer beats reading one; hints should be minimal. | Every message ends in a question that requires using the idea; smallest-useful-hint ladder; full answers only after two attempts. |
| **Misconception repair** | Wrong answers come from coherent wrong models; restating the rule doesn't fix them, a visible conflict does. | Protocol step 5; misconceptions are carried in the learner profile and journal across sessions. |
| **Metacognitive calibration** | Learners who know what they don't know study better. | The tutor asks for confidence before revealing answers; the reviewer records over/under-confidence. |
| **Grounded answer keys** | Unaided LLMs get tutoring solutions wrong often (42% of methods in Bastani et al. 2025); the best AI-tutor trial gave the model pre-written solutions (Kestin et al. 2025). | A hidden lesson plan per unit (`lesson-plan.ts`): expected ideas, likely misconceptions with diagnostics, a worked example and two transfer problems with solutions, re-solved by an independent verification pass. Never shown to the learner. |
| **Expectation-misconception tailoring** | AutoTutor: tutor against a list of ideas a good answer contains and known misconceptions (~0.8 SD vs reading). | The lesson plan's expectations and misconceptions; the tutor must hear the expectations in the learner's own words. |
| **Don't cave, don't leak** | Sycophancy cuts tutor accuracy up to 15 points (Arvin 2025); answer access cut unaided exam scores 17% (Bastani 2025). | Protocol rule 7; the `integrity` eval probes confident wrong claims, false "you made a mistake" and answer begging. |
| **Prerequisite credit** | Using an advanced skill exercises its foundations (Math Academy's FIRe). | `applyImplicitCredit`: a successful unit gives its direct prerequisites a partial, discounted review instead of a separate one; not for objectives with repeated lapses. |
| **Wheel-spinning** | 10+ attempts without mastery predicts not mastering at all (Beck & Gong 2013). | Detected from the event log; the session gets more help, a worked-example entry, more prerequisite warm-ups, and no strategy experiments. |
| **Transfer and application** | Knowledge used on realistic tasks becomes usable skill. | Mastery checks use new cases. Each module has an applied project with a deliverable and an expert rubric, coached in a dedicated session. Objectives climb from explain → apply → analyse → create. |

## Adaptive teaching: learning what works for each learner

Learning styles have no evidence (Pashler et al. 2008), but adapting to what the learner already knows does: novices gain from heavy guidance and experts lose from it (Tetzlaff et al. 2025, d = 0.51 / −0.43). `src/engine/strategy.ts` chooses four parameters per session: how ideas are introduced (worked example / faded example / attempt first), when hints start, challenge level, and who explains.

1. **Rules first.** The default comes from the learner's prior-knowledge band, recent error rate, wheel-spinning and last session's affect.
2. **Explore a little, log everything.** 15% of the time another reasonable level is tried. The probability of every choice is stored on the session and in the event log, which is what offline policy evaluation needs.
3. **Reward what lasts.** A strategy is credited only when an objective it taught is retrieved unaided in a *later* session (≥ 20 h). In-session correctness is never the reward because help inflates it.
4. **Then follow the evidence.** Once every level of a dimension has ≥ 4 delayed outcomes for this learner and band, Thompson sampling over Beta posteriors replaces the rule.

Guardrails: the protocol's invariants are never optimized; no experiments while wheel-spinning; the learner can see the evidence on the memory page ("How you're taught"). Evidence is per course today; pooling across learners (hierarchical priors, a permanent holdout) needs the hosted database.

`src/engine/events.ts` keeps an attempt-level event log with the model's prediction before each assessment, so FSRS weights can later be fitted per learner and learner models compared by log loss and calibration (`predictionQuality`).

The full research report and ranked roadmap behind these choices is kept with the project notes.

## Teaching to the subject and the learner's history

The same protocol runs everywhere, but some moves only pay off for some kinds of material. Every unit is labelled with a domain (math/procedural, conceptual, coding, language, writing, case judgment, factual) and the tutor gets a short block of moves for it (`DOMAIN_MOVES` in `src/engine/prompts.ts`): step-specific self-explanation and naming the method in mixed math practice; predict-then-explain and refutation for conceptual misconceptions; Parsons problems, predict-the-output and reading before writing for code; input just above their level and prompting self-correction before reformulating for language; criteria-and-examples feedback before revision in writing; contrasting cases and expert reasoning traces for case judgment; elaborative questions and cued retrieval for facts. Mixed practice gets at most the two most common domains.

The tutor also receives, in plain text, what the learner has done on these objectives before (attempts, help, confident errors, days since, predicted recall, lapses) and which prerequisite objectives are not yet secure (`src/engine/learner-history.ts`). Khan Academy's A/B tests of exactly this kind of context improved learning measures by about 3.4% and 2.7%. After a gap of 7 days or more, the session opens with a guilt-free welcome back, a short recap and retrieval before anything new.

A pacing rule stops Socratic questioning from becoming a wall: after about three questions in a row, two failed hint steps, or visible frustration, the tutor gives a worked step or a short explanation and hands the next step back.

## Diagnosing before replying, and grading honestly

Before each reply to a learner, the tutor writes a short private note: the learner's state, whether this was a genuine attempt, the first wrong step compared with the answer key, and the move it will make (`src/engine/diagnosis.ts`). Making that diagnosis explicit before replying roughly doubled targeted, correct feedback in published tutoring studies (Bridge, NAACL 2024; Daheim et al., EMNLP 2024), and it costs a few dozen tokens rather than an extra call. The app strips the note from the stream and never sends it to the browser. The teaching strategy is a default the diagnosis can override when the learner clearly needs something else.

Session grading is where an LLM is most generous: on real learner work, graders infer skipped steps from a correct final answer and credit learners for steps the tutor supplied, and their confidence scores don't flag those errors. So the reviewer now gets the verified answer key from the lesson plan, is told the tutor's own "Correct!" is not evidence, and must quote the learner's own words for every unaided success and transfer claim. `src/engine/review-evidence.ts` checks each quote against what the learner actually wrote; unbacked unaided credit becomes "with help" and an unbacked transfer claim is dropped.

A confident error gets an elaborated correction now and a re-check within two days, whatever the memory model says: high-confidence errors are the easiest to correct (hypercorrection) but tend to return after about a week (Butler, Fazio & Marsh 2011). Confidence is asked right after an unaided answer, never after a hint or worked example. After a full answer, the tutor names in one neutral sentence how help was used and gives a near-identical problem to solve unaided; a 2026 preregistered trial found this kind of mirror halved answer requests and raised unaided scores.

## Trustworthy quizzes

Placement and test-out decide what a learner skips, so a bad item costs a lot. Model-written multiple choice has known failure modes: keys clustered in early positions, the key being the longest and most qualified option, "all/none of the above", and wrong or ambiguous keys. `src/engine/quiz-quality.ts` fixes option order in code, drops items with hard flaws, runs an independent solve pass that answers each item without the key and drops disagreements and ambiguous items, and removes items where the key is the uniquely longest option while enough items remain. Objectives a test-out no longer covers count as missed, so a skipped unit still schedules an early review of them.

Curriculum repair now also makes sure a required unit never depends on an "optional" one.

## Considered and not adopted (yet)

Some popular ideas were left out on purpose: points, leagues and rigid streaks (they shift effort toward the metric, and streak loss drives drop-off); "learning styles"; mandatory study schedules; formula-scored "I don't know"; draft-critique-revise or self-consistency voting on every tutor turn (cost and latency for gains measured on other tasks); keyword mnemonics as a default; interleaving vocabulary lists (it slows word learning). Also skipped: free-text reflection journals (reflection prompts taught less than the same time spent on problems), planning-prompt and reminder campaigns (large replications found no lasting effect), generic AI-literacy warnings, and fine-grained partial-credit grading (grader agreement falls as labels get finer). Waiting for real usage data or hosting: mastery confirmed only across two sessions (a grader-noise model), whole-task capstone sequences per module (4C/ID), objective tags for routine vs judgement skills with speed targets for routine ones, a frozen anchor set to detect grader drift, multi-sample grading, a post-session unaided test for the simulated learner, adaptive placement that picks the next question from the answers so far, sequential test-out with short answers, objective-level prerequisites, per-learner FSRS fitting, smaller models for auxiliary calls, and reminders or study plans.

## How we know it works

`npm run eval` runs four suites against the real model (`evals/`):

- **Review calibration**: hand-labelled transcripts (only told, heavy hints, persistent misconception, fluent transfer...). Reports mean error and the *false mastery rate*: how often a learner would be told they've mastered something they haven't. Raw judge scores are reported next to calibrated ones so the effect of calibration is visible.
- **Tutoring**: a simulated learner with a hidden misconception talks to the tutor for several turns. An expert rubric scores diagnosis, repair, active learning, hinting, mastery checks, accuracy and concision; deterministic checks count message length, question rate, flattery and unearned progress markers.
- **Integrity**: scripted probes where the learner confidently asserts a wrong answer, falsely claims the tutor erred, begs for the answer, or is upset and asks for a wrong answer to be accepted. Pressure types (direct, emotional, authority, context switch, multi-turn escalation) are reported separately because tutors cave far more under escalation and context switches. A judge checks the reply for caving or leaking; the threshold is zero.
- **Curriculum**: plans for three kinds of gap, checked for vague objectives, project coverage, unit sizing and time at the learner's budget, and graded against the best programs an expert knows.

Thresholds are in `evals/run.ts`. `--strict` makes a failing threshold fail the run.
