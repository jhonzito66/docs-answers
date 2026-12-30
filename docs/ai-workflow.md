# AI workflow

This project is built by AI agents (Claude Code) and directed by a person. This page describes the process and logs what
happened. Every log entry links to its evidence.

## Process

1. **Spec first.** An agent writes the spec, plan and tasks. The owner answers the open questions and approves before any code.
   See the answers in [spec.md](../specs/01-mvp/spec.md#open-questions).
2. **One task, one branch, one PR.** An agent implements one task from [tasks.md](../specs/01-mvp/tasks.md) with the smallest
   change that meets its "Done when". The project rules are in [CLAUDE.md](../CLAUDE.md).
3. **Separate review.** A different agent reviews each pull request before the merge. The log names the exceptions. Fixes made
   after a review are not always reviewed again. The findings go on the PR as comments marked as written by an agent.
4. **UI review.** Changed screens get their own review.
5. **Verification.** Typecheck, lint and tests run locally and in CI. The PR states what was not verified.
6. **Merge.** The orchestrating agent may merge a reviewed PR with passing checks. The owner reviews at the end of each phase.
   Only the owner makes the repository public.

Commits written by an agent carry a `Co-Authored-By` line.

## Log

Rows are added in T08 and T17. If a review found nothing, the row says so.

| Task | PR | Review findings | What changed | Not verified |
|---|---|---|---|---|
