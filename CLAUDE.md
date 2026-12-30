# Project rules

Search finds passages, a model may write an answer from them, and code proves that every quote is real. Read before coding:

- [spec.md](specs/01-mvp/spec.md): behavior and acceptance criteria
- [plan.md](specs/01-mvp/plan.md): architecture, data model, API
- [tasks.md](specs/01-mvp/tasks.md): the only source of work
- `specs/01-mvp/design.md`: the visual reference for the screen (made in T11)

## Work

- Everything is in simple English: code, comments, commits, PRs, screen text.
- One task, one branch, one PR. Make the smallest change that meets "Done when". Other work you find becomes a note in the PR.
- Conventional commits (`feat: ...`, `fix: ...`, `chore: ...`).
- Do not add a dependency or touch the lockfile without a reason in the PR. No RAG framework.
- Report only what you ran and saw. Say what was not verified.

## Rules that never bend

- **A quote on screen is a slice of a stored document.** It is never text from the model. If code cannot find it, it is not shown.
- **No key, no generated answer.** The app shows the passages it found and says so. Never write a sample answer by hand.
- **Document text and model output are untrusted.** Insert both only as text nodes, never as HTML. The Markdown of a
  document gives structure (titles, lists, code); links and images in it do nothing.
- **The questions come before the search.** Do not change a question, a label or a setting after seeing a held-out result. If a
  label is wrong, report the numbers before and after.
- **Every number has a committed result file.** It says what was measured, on how many questions, and what it cannot prove.
- **No paid API call in tests or CI.** Tests use a fake client. Live mode is always a deliberate choice by a person.
- **Never read, print, log, ask for or commit an API key.** Logs hold ids, statuses, times and token counts, not questions or document text.
- **Invented or properly licensed documents only.** Keep the licence and the source beside them. No client data or names.

## Code

- Node 26 runs the TypeScript directly: imports end in `.ts`, types use `import type`, no `enum` or parameter properties.
- Offsets into a document are JavaScript string indexes. Slice in JavaScript, never in SQL.
- Database tests need a real PostgreSQL with pgvector and a database whose name ends in `_test`, given in `TEST_DATABASE_URL`.
  Without it the tests fail; they never skip. The test run erases that database.
- Before a PR: `npm run typecheck`, `npm run lint`, `npm test`.
