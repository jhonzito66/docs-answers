# 01 - MVP: tasks

Reads with [spec.md](spec.md) and [plan.md](plan.md). One task is one branch and one PR.

**Every task:** smallest change that meets "Done when"; review by a separate agent before merge; typecheck, lint and tests pass; the
PR's Workflow block has real results and says what was not verified. Work found outside the task becomes a note.

**[P]** marks tasks that can run at the same time as the others named. They never share a file. All packages are installed in T01, so later
tasks do not touch the lockfile, except T12, which adds the packages of the chosen design. `docs/ai-workflow.md` changes only in T01, T08 and T17.

## Phase 0: Foundation

### T01 - Repository scaffold
- **Files:** `package.json`, `package-lock.json`, `tsconfig.json`, `.oxlintrc.json`, `.gitignore`, `.env.example`, `LICENSE`, `README.md` (stub), `.github/*`, `docs/ai-workflow.md`, `server/package.json`, `web/package.json`, one trivial test
- **What:** Workspaces, all packages from the plan, scripts `typecheck`, `lint`, `test`, `eval`. CI job 1 with a pgvector service.
- **Done when:** `npm ci` and the three checks pass locally and in CI. `npm test` fails if there are no tests.
- **Depends on:** spec approved, Q2 and Q6 answered

### T02 - Documents and questions [P with T04, T05]
- **Files:** `corpus/fastify/*`, `evaluation/questions.json`, `evaluation/README.md`, `THIRD_PARTY.md`, `server/test/unit/questions.test.ts`
- **What:** The 20 pages, unchanged, with licence, version and address. The 80 questions, written as the plan says. `evaluation/README.md` has the
  writing rules, both metrics and the decision rule. A second agent checks all labels.
- **Done when:** A test proves the counts of each group, unique ids, and that every quote is in its file (first part of AC22). `evaluation/README.md` says who checked the questions. It is merged before T07 starts.
- **Depends on:** T01, Q1 and Q5

## Phase 1: Search

### T03 - Split text into passages [P with T04, T05]
- **Files:** `server/src/passages.ts`, `server/test/unit/passages.test.ts`
- **What:** The pure function in the plan.
- **Done when:** AC4 holds for the corpus. Tests cover `#` inside a code fence, a fence that never closes, a 5,000-character line, `\r\n`, emoji at a cut, and an empty text.
- **Depends on:** T02

### T04 - Database and its guarantees [P with T03, T05]
- **Files:** `server/db/001_init.sql`, `server/src/db.ts`, `server/src/migrate.ts`, `compose.yaml` (database only), `server/test/db/helpers.ts`, `server/test/db/constraints.test.ts`
- **What:** Both tables, constraints and the word index.
- **Done when:** Migrating twice changes nothing. The same text twice, a passage without a vector and a wrong format are refused. Tests refuse a database whose name does not end in `_test`.
- **Depends on:** T01

### T05 - Search model [P with T03, T04]
- **Files:** `server/src/model-files.ts`, `server/src/embedder.ts`, `server/test/unit/embedder.test.ts`
- **What:** Download with checksum, tokenizer, model call in batches. An interface that tests can replace.
- **Done when:** A wrong checksum is refused and leaves no file. Vectors have 384 numbers and length 1. Two sentences with the same meaning are nearer than two unrelated ones. It runs on Node 26 on this Mac, and in `node:26-slim` on arm64 and x64; the PR has the times and sizes.
- **Depends on:** T01, Q2
- **Note:** This is the largest technical risk. If it fails, stop and tell the owner before changing the design.

### T06 - Documents API
- **Files:** `server/src/schema.ts`, `server/src/app.ts`, `server/src/config.ts`, `server/src/documents.ts`, `server/src/main.ts`, `server/test/db/documents.test.ts`, `server/test/unit/config.test.ts`, `docs/openapi.json`
- **What:** Routes 1 to 7 and 10, limits, error format, `Origin` and `Host` hook, log rules, the bundled documents at first start, preparing old documents again.
- **Done when:** AC3, AC5 (real SIGKILL), AC7, AC8, AC19 and the document parts of AC6, AC18 and AC20 are tested. The PR has the time to add a 200 KB document, and how many bundled passages have more than 512 tokens.
- **Depends on:** T03, T04, T05

### T07 - Search
- **Files:** `server/src/search.ts`, `server/src/app.ts`, `server/src/schema.ts`, `server/test/db/search.test.ts`, `docs/openapi.json`
- **What:** The three searches and route 8. The default is full text until T08.
- **Done when:** AC9, AC10, AC11 and the search part of AC6 are tested. Equal scores always give the same order.
- **Depends on:** T02 merged, T06

### T08 - Search evaluation and the decision
- **Files:** `server/src/eval.ts`, `server/test/unit/eval.test.ts`, `evaluation/results/*.json`, `server/src/search.ts` (default, and settings if practice changes them), `.github/workflows/ci.yml`, `docs/ai-workflow.md`
- **What:** The free evaluation. First practice questions, then fix the settings in a commit, then one held-out run. Apply the rule. Add log rows for T01 to T07. CI job 2 also runs `npm run test:model`.
- **Done when:** AC21 holds. Metrics and sign test are tested with examples worked out by hand. The commit with the settings is older than the held-out result. The PR shows the table, the decision and three misses with their reason.
- **Depends on:** T07
- **Stop:** the owner sees the numbers before T09.

## Phase 2: Answers

### T09 - Answers with checked citations [P with T11]
- **Files:** `server/src/claude.ts`, `server/src/citations.ts`, `server/src/answers.ts`, `server/src/app.ts`, `server/src/schema.ts`, `server/src/main.ts`, `server/test/unit/citations.test.ts`, `server/test/unit/claude.test.ts`, `server/test/db/answers.test.ts`, `docs/openapi.json`
- **What:** The call, the check, the limits and route 9.
- **Done when:** AC12, AC13, AC14, AC15, AC16 and AC17 (without the screen part of AC16) and the rest of AC18 and AC20 are tested with a fake client. A test proves that nothing can reach the network. One test shows the exact request, without `tools`.
- **Depends on:** T08

### T10 - Answer evaluation [P with T12]
- **Files:** `server/src/eval.ts`, `server/test/unit/eval.test.ts`
- **What:** `--live`, cost question, saving after each answer, report with the owner's `supported` marks.
- **Done when:** AC23 is tested with a fake client. A run stopped in the middle keeps its answers. Unread answers are shown as "not reviewed" and never counted as supported.
- **Depends on:** T09

## Phase 3: Screen

### T11 - Design guide [P with T09]
- **Files:** `specs/01-mvp/design.md`, preview images on the PR
- **What:** Study how good tools show sources. Propose a direction with the `impeccable` skill: layout, type, colour, every state, texts, keyboard and focus. It must not look like invoice-review with other words.
- **Done when:** The owner has approved the direction from preview images.
- **Depends on:** T08 (real passages for the previews)

### T12 - The screen [P with T10, T13]
- **Files:** `web/index.html`, `web/vite.config.ts`, `web/src/*`, `web/public/*`, `web/test/*`, `web/package.json`, `package.json`, `package-lock.json`, `THIRD_PARTY.md`
- **What:** Ask, passages, answer with citations, document with the marked quote, list, add and remove. All states in the spec.
- **Done when:** The flow works with the keyboard only and at 360 px, in both modes. Text with HTML appears as text. A changed document marks nothing and says why.
- **Depends on:** T09, T11
- **Note:** In `vite.config.ts` use the object form of the proxy with `changeOrigin: false`, or every POST gets 403.

### T13 - Run everything with Docker [P with T10, T12]
- **Files:** `Dockerfile`, `.dockerignore`, `compose.yaml`, `.github/workflows/ci.yml`
- **What:** Build the web page, fetch the search model, keep only the needed runtime files, run as a non-root user, health checks, CI job 3.
- **Done when:** A clean clone starts with one command on this Mac, and in CI on x64. Search works with the internet blocked. `npm run eval` works inside the container. Data survives a restart. No key is in the image. The PR has the image size and first start time.
- **Depends on:** T08
- **Note:** The health check calls `127.0.0.1`, not `localhost`. Set `init: true` and `log_error_verbosity=terse`, as in invoice-review.

### T14 - Browser tests, UI review and polish
- **Files:** `web/playwright.config.ts`, `web/e2e/*`, `web/src/*`, `.github/workflows/ci.yml`
- **What:** The flow in AC25, live mode with a fake client, accessibility scan. Then a separate agent reviews the screen; findings go on the PR before the fixes.
- **Done when:** AC16 (screen part), AC25 and AC26 hold. Every finding is fixed or answered with a reason.
- **Depends on:** T12, T13

## Phase 4: Real model

### T15 - Paid run (owner)
- **Files:** `evaluation/results/*.json`, `server/src/claude.ts` (only the prompt or token limit, after practice)
- **What:** An agent checks the model id and prices first. The owner sets a spend limit and the key in his own shell, runs the practice questions, then the held-out questions once. He then marks each answer as supported or not. No agent sees the key.
- **Done when:** Both result files are committed, good or bad. Any prompt change is committed before the held-out run. No key is in the diff.
- **Depends on:** T10, T14, Q4 and Q5. Skipped if Q4 is "no"

### T16 - Recorded answers
- **Files:** `server/src/answers.ts`, `server/src/schema.ts`, `server/src/main.ts`, `web/src/Ask.tsx`, `web/src/Answer.tsx`, `server/test/db/answers.test.ts`, `docs/openapi.json`
- **What:** In `passages` mode, the same question over unchanged bundled documents replays the raw answer of T15 through the same citation check, with its label. The example questions include one with "I don't know".
- **Done when:** Tests cover the replay, a changed document (no replay) and an unknown question (passages only).
- **Depends on:** T15. Skipped if there was no run

## Phase 5: Publish

### T17 - Documents and clean-clone check
- **Files:** `README.md`, `docs/architecture.md`, `docs/decisions/001-exact-quotes.md`, `002-untrusted-documents.md`, `003-which-search.md`, `docs/ai-workflow.md`, `docs/media/*`
- **What:** README with the problem, a short recording, quick start with and without a key, the measured numbers, trade-offs and known limits. Three short decision pages. Workflow log with real findings and mistakes. Then a fresh agent follows only the README, and checks the history for secrets, private paths and names.
- **Done when:** AC1, AC2, AC24 and AC27 hold, with evidence on the PR. Every statement links to code, a test or a result. The owner can explain each server file, and only he publishes the repository.
- **Depends on:** T14, and T16 or its skip

## Parallel plan

| Step | Runs together |
|---|---|
| 1 | T01 |
| 2 | T02, T04, T05 |
| 3 | T03 (T04 and T05 may still be open) |
| 4 | T06, then T07, then T08. **Owner sees the search numbers** |
| 5 | T09, T11. **Owner approves the design** |
| 6 | T10, T12, T13 |
| 7 | T14 |
| 8 | T15 (owner), then T16 |
| 9 | T17 |
