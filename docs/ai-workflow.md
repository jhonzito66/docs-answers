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

## Tools and skills

The owner set up this workflow in Claude Code before the project: one command that runs the steps, and agents for the
spec, the code and the reviews. A general agent did the design. Most agents load a skill, a file of instructions for one kind of work.

| Step | Agent | Skill or format | What it adds |
|---|---|---|---|
| Spec | Spec writer | The three files of [Spec Kit](https://github.com/github/spec-kit): spec, plan, tasks | No code before the owner approves what will be built |
| Build | Implementer | [ponytail](https://github.com/DietrichGebert/ponytail) | The smallest change that solves the whole task |
| Code review | Reviewer, never the author | ponytail-review | Looks for errors, security problems, missing tests and code that nobody needs |
| Design | Designer | [impeccable](https://github.com/pbakaus/impeccable) | Layout, states, wording and accessibility of the screens |
| Claude API code | Implementer and reviewer | claude-api, from Anthropic | Reference documentation, so the agent does not rely on memory |

The skills are the work of their authors, not part of this repository. Spec Kit gave the format; its command line tool was not used.

## Log

Rows are added in T08 and T17. If a review found nothing, the row says so. The PRs have all findings; this table has the main ones.
In every row the reviewer was an agent, and no person reviewed the code before the merge.

| Task | PR | Review findings | What changed | Not verified |
|---|---|---|---|---|
| T01 | [1](https://github.com/jhonzito66/docs-answers/pull/1) | GPU files of the model runtime were blocked only in CI; four scripts were missing; the database health check could pass too early | All fixed by the orchestrating agent, **without a second review** | The runtime with a real model, and on Linux |
| T04 | [2](https://github.com/jhonzito66/docs-answers/pull/2) | A query that timed out kept running and kept its locks; a killed test run broke all later runs | Fixed by the orchestrating agent, **without a second review** | A process killed during a migration; a database newer than the code |
| T03 | [3](https://github.com/jhonzito66/docs-answers/pull/3) | A code fence on the line of a list item was missed, so a shell comment became a heading; two tests passed without the rule they were for | Fixed by the orchestrating agent, **without a second review**. Underlined headings and headings in quotes are still not read | How many tokens a passage has (measured in T06) |
| T05 | [4](https://github.com/jhonzito66/docs-answers/pull/4) | `npm test` could pass with zero tests; the model blocks the process while it works; no CI job ran the real model | Tests fixed by the orchestrating agent, **without a second review**. The blocking is documented, not solved. The CI job came in T08 | Speed on a real x64 computer; whole vectors against the original Python model |
| T06 | [5](https://github.com/jhonzito66/docs-answers/pull/5) | Several long documents at once made requests fail; stopping during an addition took 8 s; a log line could contain document text | Fixed, and **reviewed a second time**: the reviewer broke three fixes in a copy, and a test failed each time | Speed in a container; the OpenAPI file with an official validator |
| T02 | [6](https://github.com/jhonzito66/docs-answers/pull/6) | A second agent answered all 80 questions before it saw the labels. 7 questions were unclear, unnatural or wrong about Fastify; 9 had missing or weak quotes; one question "without an answer" had a partial one | Changed before any search code existed. The new question texts had **no second check** | **No person checked the questions or their labels.** The plan said that the owner would; he decided not to |
| T07 | [7](https://github.com/jhonzito66/docs-answers/pull/7) | No bug in the search. No test saw hybrid search take fewer than 20 passages of each list; a slow search gave a "try again" error | Fixed by the orchestrating agent, **without a second review**. Still no test sees `ts_rank` in place of `ts_rank_cd`, 59 in place of 60 in the fusion, or the missing rule for equal scores inside each list | How good the search is (T08) |

### Mistakes worth knowing

- **ONNX Runtime sent usage data to Microsoft during the first tests of T05.** It does this by default, and nobody had checked. It was
  found during that task and turned off before the merge, with a test that looks for the files it leaves. What was already sent cannot be
  taken back.
