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
6. **Merge.** The orchestrating agent may merge a reviewed PR with passing checks. The owner sees the results at the end of a phase. He does not review the code.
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

Rows are added in T08 and T17. T15 (the paid run) and T16 (recorded answers, which need T15) are not done. If a review found nothing, the row says so. The PRs have all findings; this table has the main ones.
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
| T08 | [8](https://github.com/jhonzito66/docs-answers/pull/8) | Before the held-out run: `--check` without a saved file would show the numbers, and a failed save would hide a first look. After it: the reviewer's own search gave the same positions, and four texts were not exact | Guards fixed before the run, texts after it. **Reviewed twice** | No person has checked the questions or their labels |
| T09 | [9](https://github.com/jhonzito66/docs-answers/pull/9) | No false quote and no way past the limits on paid calls. One real error: after a sentence that is only a number, the next sentence got a source that it did not have; three smaller findings | All fixed with tests, and **reviewed a second time**. Accepted: behind a proxy that keeps its connection open, a call is still paid after the browser leaves | The real Claude API. All tests use a fake client |
| Skills section of this page | [10](https://github.com/jhonzito66/docs-answers/pull/10) | Two sentences were not exact: who did the design, and what the claude-api skill gives | Both changed, **without a second review** | None named |
| T10 | [11](https://github.com/jhonzito66/docs-answers/pull/11) | No way to spend before the typed "yes", and no leak of the key. The commands of the README failed when pasted, old results looked current after a change, and questions could change during a held-out run | Fixed, and **reviewed a second time**. That review found one new error, a `.DS_Store` file that counted as a changed document. Its fix had no third review | The real Claude API, real token counts, a full disk |
| T11, T12 | [12](https://github.com/jhonzito66/docs-answers/pull/12) | Two agents reviewed, one the code and one the screen. Code: 123,150 random marks were all in the right place, but an empty table cell moved values under the wrong heading, and `grid[2][7]` was shown as `grid2`. Screen: a source in another document could open out of view, and the first text promised more than the app does. The PR has the rest | Fixed, and the code was **reviewed a second time**. That review found two new errors, fixed with tests but without a third review. Not done: sizes and section names in the library, which the API does not send. Left for later: a paid answer can wait up to 20 seconds if reading a document again hangs | A real phone, Safari, Firefox, a screen reader, a real answer from Claude |
| T13 | [13](https://github.com/jhonzito66/docs-answers/pull/13) | The load test of the task, not the review, found the main error: of ten documents added at once, nine failed. The review, by reading the code, found no blocking error and asked for the measured numbers | A short pause before each batch of the search model: ten of ten, also with one CPU. Accepted: the error for a malformed address has no security headers | x64 outside CI; live mode in the container; documents of 200 KB with one CPU on the final code. Blocked internet was not tried again after the last fix |
| T14 | [14](https://github.com/jhonzito66/docs-answers/pull/14) | The 27 browser tests, not the review, found an error of the screen: if a document changed while an answer was written, the old text stayed with its mark. The review, by reading the code, found that a reader of an unchanged document lost the place when another one changed, and two places where a slow computer could make a test fail | Fixed, **without a second review**. The new test for the reader failed before the fix | Other browsers, a real phone, a screen reader, a real answer from Claude |
| T17 | [15](https://github.com/jhonzito66/docs-answers/pull/15) | A last review of these pages and of the whole history found no key, no private path and no client name. The two commands for the paid answers stood in one block, so in some terminals the second one would be read as the key. The diagram said that Claude writes "from these passages only", which code cannot promise | Fixed, **without a second review** | A fresh copy started by a person who follows only the README. CI starts one with Docker |

### Mistakes worth knowing

- **ONNX Runtime sent usage data to Microsoft during the first tests of T05.** It does this by default, and nobody had checked. It was
  found during that task and turned off before the merge, with a test that looks for the files it leaves. What was already sent cannot be
  taken back.
- **A source beside the wrong sentence.** In T09, a sentence that was only a number was read as the number of a list item, so its source went to
  the next sentence. Every quote was still real, so the check of the quotes could not see it. The review found it ([9](https://github.com/jhonzito66/docs-answers/pull/9)).
  The same kind of error came back on the screen in T12: a "Yes." without a source took the source of the next sentence. A fix had caused it, and the
  second review found it ([12](https://github.com/jhonzito66/docs-answers/pull/12)).
- **The one held-out run could have been wasted.** The first version printed the numbers before it saved them. If the save had failed, somebody would
  have seen the result without a record. The review found it before the run ([8](https://github.com/jhonzito66/docs-answers/pull/8)).
- **Nine of ten additions failed.** The search model blocks the process while it works, so new database connections could not open in time. This was
  merged in T06 and found only in T13, by adding ten documents at once in a container ([13](https://github.com/jhonzito66/docs-answers/pull/13)).
- **Instructions that nobody had pasted.** The commands for the paid evaluation failed when the reviewer pasted them into a terminal ([11](https://github.com/jhonzito66/docs-answers/pull/11)).
- **The highest cost was too low.** The approved spec said about $8 for the paid run. T10 corrected it to $9.60, close to the planned limit of $10
  ([spec](../specs/01-mvp/spec.md#open-questions)).

## What the owner decided

- He approved the idea and the spec, with the answers to its [open questions](../specs/01-mvp/spec.md#open-questions), before any code.
- He saw the search numbers after T08 and agreed to keep full text as the default ([ADR 3](decisions/003-which-search.md)).
- He rejected the first design: flat, heavy, with raw Markdown on the screen. Then he saw three directions as working prototypes and chose one
  ([design guide](../specs/01-mvp/design.md)).
- He decided not to read the evaluation questions. So no person has checked them, and the [evaluation page](../evaluation/README.md) says so.
- The paid run with the real model and publishing the repository wait for him.
