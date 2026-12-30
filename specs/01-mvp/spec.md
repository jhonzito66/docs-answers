# 01 - MVP: answers that show their source, and a search that is measured

Status: **approved by the owner on 2026-12-29**, with all recommendations. The answers are at the end.
Companion files: [plan.md](plan.md), [tasks.md](tasks.md).

## Problem

Many demos let you "chat with your documents". Most leave two questions open:

1. **Did the search find the right passage?** If it did not, the best model cannot answer. Few demos measure this.
2. **Is the source real?** A model can write a quote that is not in the document, or answer from memory.

The interesting engineering is around the model: how text is split and found, how that is measured, and what the server checks
before it shows an answer.

## Goal

A small, finished web application and REST API where:

1. a person adds documents and asks a question;
2. the search finds the passages that fit best;
3. with a Claude API key, a model writes an answer from those passages only;
4. the server proves that each quote is in the document, at the place it shows;
5. the app says "I don't know" when it has no answer with a source;
6. one command measures how often the search finds the right passage, without a key.

Success for this repository: a stranger runs one Docker command without a key, asks a question, sees the passage inside its
document, and repeats the search measurement.

## Users and context

| Who | What they need |
|---|---|
| Person with a question | An answer, and a fast way to check it |
| Developer who calls the API | Clear paths, limits and errors, and a page to try them |
| Recruiter | Understand the project from the README in under a minute |
| Engineer evaluating the owner | Run it, repeat the numbers, find honest limits |

- One trusted local user, no login, desktop browser first. The layout must still work on a phone.
- English documents only. The search language and the model are both English.
- No claim about production, users or accuracy beyond the measurements that ship with the project.

## Behavior

### Modes

| Mode | When | What a question gives |
|---|---|---|
| `passages` (default) | No key needed: demo, tests, CI | The five best passages. No generated answer |
| `live` | `ANSWERS=live` and `ANTHROPIC_API_KEY` are both set | The passages, and an answer from the Claude API |

- A key alone does not turn live mode on. Spending money is always a deliberate choice. `live` without a key stops at startup.
- Without a key, the place of the answer says: "No answer was written. This copy runs without a model. These passages match best."
- **In this mode the app does not claim to know if the passages answer the question.** Search always finds something close. Only
  when nothing matches does it say so.
- No sample answer is ever written by hand. After the owner's paid run (T15), the app may replay those real answers for the same
  questions. They are labelled "Recorded answer, <model>, <date>". If there is no run, this does not exist.

### Bundled documents

Recommendation: **the reference pages of the Fastify documentation, version 5.12.10**. That is 20 Markdown files, 409 KB, MIT
licence. The rule is "all of `docs/Reference` except `Index.md`", so nobody picks easy pages. This is a download, so the owner
decides (Q1).

| Option | For | Against |
|---|---|---|
| **Fastify reference (recommended)** | Real text with tables, code and long pages. Exact facts, such as a default limit, can be judged in seconds from the marked passage. Clear licence. This project uses Fastify, so the owner knows it | Made for developers. A model may know Fastify from training |
| Invented handbook | Anyone understands it. A model cannot know it from memory | An AI agent would write the documents and also the questions. Good numbers would then prove little |
| GitHub's Open Source Guides (13 articles, 246 KB, CC BY 4.0) | Real, easy to read | Advice, not facts. Many passages fit one question, so "the right passage" is not clear |

Fastify's guides are not included. They give natural questions without an answer: real Fastify topics that the bundled pages may
not cover. Each one is checked by hand before use.

### Adding a document

- Markdown (`.md`) and plain text (`.txt`), UTF-8, up to 200 KB (200,000 bytes) each and 100 documents in total.
- At most 1,000 passages in a document. Only a text with very many short sections reaches this: the densest bundled page would
  give 860 at 200 KB. Without it, 200 KB of tiny headings would keep the search model busy for many minutes.
- The document can be found as soon as the request ends. There is no queue and no half-added document.
- **PDF is out.** A PDF has no single, certain text: columns, tables and line breaks depend on the tool that reads it. The main
  promise here is an exact place in an exact text. PDF would need a viewer, a parser and its own tests.

### Asking

1. The person types a question (up to 500 characters) or picks one of a few examples. They can choose another search than the default.
2. The passages appear first, with document, section and text.
3. In live mode the answer follows. Each statement has numbered citations.
4. A citation opens the document at the quote, which is marked. The person sees the text around it.

The answer is not streamed. The server checks all citations first, so the screen never shows a source that is removed later.

### What the server guarantees

- **Every quote shown is a slice of the stored document.** The model only points to a place. The server finds the text there and
  shows its own copy.
- **An answer has at least one checked citation.** Otherwise the person sees "I don't know", never the text.
- A citation that cannot be found is dropped. A sentence without any citation is shown with the mark "no source".
- If a cited document changed or was removed while the model was writing, the answer is refused with "The documents changed. Ask again."

### What it cannot guarantee

- **A real quote can fail to support the sentence beside it.** The server checks that the quote exists, not that it proves the
  claim. The person sees both side by side, and the evaluation counts how often this happens in one run.
- The answer can miss something if the right passage was not found.
- A model may answer from memory and add a real quote that is only close.

### "I don't know"

Three things can decide it, in this order:

| Who | When | Reason in the API |
|---|---|---|
| Search | No passage matches at all. No model is called | `no_match` |
| Model | It replies with a fixed marker, because the passages do not answer | `not_in_passages` |
| Server | The answer has no citation that could be checked | `no_verified_citation` |

The first one is rare with vector search, which always returns the nearest passages. There is no limit such as "similarity under
0.6": a value chosen on a few questions would look exact and be a guess.

### Evaluation

**Question set: 80 questions**, committed before any search code exists.

| Group | With an answer | Without an answer | Use |
|---|---|---|---|
| Practice | 20 | 5 | Choose settings and try the prompt |
| Held out | 40 | 15 | Measured once, reported |

- An agent that sees only the documents writes the questions. A second agent checks every label. The plan was that the owner
  reads all of them too; on 2026-12-30 the owner decided not to, and the documentation says so.
- Each answerable question has one or more exact quotes that answer it. The label is a quote, not a passage number, so it stays
  correct when the splitting changes.
- About half use other words than the document ("biggest upload" for `bodyLimit`). Each question says if its wording is `same` or `different`,
  and results are shown for both groups.

**Search, without a key.** Full text, vector and hybrid search run on the same questions.

- **Recall@5**: the share of questions with an accepted passage in the first five. A passage counts only if it has the whole quote.
- **MRR@10**: the average of 1 divided by the position of the first accepted passage. It is 0 if none is in the first ten.

**Rule, fixed now:** start with full text, the simplest. Vector replaces it only if it wins clearly on the held-out questions, and
hybrid must then beat that winner in the same way. "Clearly" means p < 0.05 in an exact two-sided sign test on the questions where only one of the two has a
right passage in the first five. For example, 6 wins and 0 losses is enough; 7 and 1 is not.

**Answers, with the owner's paid run.** One run over the 55 held-out questions:

- answered with a citation that touches an accepted quote;
- said "I don't know" for a question without an answer;
- said "I don't know" for a question with an answer (too careful);
- answered a question without an answer (the worst case);
- **supported or not**: the owner marks each statement with its quotes: yes, no or skipped. Marking is optional, and the rest is "not reviewed". No model grades another model.

**What 40 questions cannot prove.** If 32 of 40 are found, the 95% interval is about 65% to 90%. Small differences are noise. The
numbers are about one set of documents in one language, with questions written by an AI agent. They say nothing about other documents.

### Edge cases

| Situation | Expected behavior |
|---|---|
| Empty file, over 200 KB, not UTF-8, or with a NUL character | Refused with a clear message. Nothing is stored |
| More than 1,000 passages | Refused with a clear message. Nothing is stored |
| A PDF renamed to `.md` | Refused: it starts with `%PDF-`, or its bytes are not valid text |
| Same text added twice | 409 with a link to the first |
| Process stops while a document is added | The document is not there. The person adds it again |
| Process stops at the first start, while the bundled documents are prepared | All of them or none. The next start does it again |
| Document replaced while someone asks | The search sees the old or the new version, never a mix |
| Document replaced or removed before the answer is ready | Answer refused with `documents_changed`. The call is already paid |
| Document replaced after the answer | The citation keeps its quote. Opening it says "This document changed after the answer" and marks nothing |
| Two people replace the same document | The second gets 409 `stale_version` |
| New embedding model or new splitting rules in an update | At startup, before the port opens, each old document is prepared again. If it stops, the next start continues |
| All bundled documents removed | The next start adds them again, because the database is empty. The README says so |
| Question with only words like "what is the" | Full text finds nothing. The app asks for a more exact question |
| Question in another language | It runs, with poor results. The screen says that search works in English |
| Very long table, code block or line | Cut at a line or a space. The quote and its position stay exact |
| Rate limit, network error, invalid key, cut-off or refused answer | A clear message with a code. The passages stay on screen. There is no automatic paid retry |
| Two paid questions at once | One runs, the other gets 429 `busy` |
| No documents, loading, server not reachable | Each state is designed: what happened and what to do next |

### Security

- **Hidden instructions in a document.** The design assumes that they can fool the model. It has no tools, no secrets and no access to
  other documents. The worst result is a false sentence beside a real quote. The server still checks every citation.
- A hostile document can also fill itself with search words to appear first. This is not prevented. Its title is always shown.
- Documents and answers are inserted into the page only as text, so HTML in them never runs. The Markdown of a document is read for its structure
  (headings, lists, tables, code) and then shown with text nodes. Its HTML tags are left out, no image loads, and a link is only its text: it cannot be
  clicked. An answer is plain text. (Changed with the design on 2026-12-30. Before, raw Markdown was shown.)
- **Other websites.** Requests that change data or cost money are refused if they come from another website. Requests that name another host are
  refused too, because a hostile domain can point to this computer. No CORS header is sent. A question is never taken from the page address,
  so a link cannot start a paid call.
- **Cost.** At most five passages per question, 4,000 output tokens, one paid call at a time, and 100 paid calls per start of the
  server. The counter resets on restart, so the owner also sets a spend limit in the Claude Console.
- **What leaves the computer.** In live mode: the question, the five passages, and their titles and headings. Never the whole library. In
  `passages` mode: nothing. The search model runs on this computer.
- Ports are published on `127.0.0.1` only. Logs hold ids, statuses, times and token counts, never questions, document text or the key.

### What "public API" means here

It is documented and stable enough to build on. It is **not** on the internet.

- Paths start with `/api/v1`. A change that breaks callers needs `/api/v2`.
- An OpenAPI file is made from the same definitions that check the requests, so it cannot disagree with them. `/docs` shows it.
- Every error has the same format, and every limit is documented.
- There is no login. Putting it on a server needs its own spec: users, request limits per person, and who pays.

### Accessibility

WCAG 2.2 AA as the target: everything works with the keyboard, a new answer is announced, opening a citation moves focus to the
quote and closing it moves focus back, colour is never the only signal, and the layout holds at 200% zoom and at 360 px width.

### The screen

One page: question, answer, passages, documents. What makes it good:

- **Checking is one step.** From a statement to its marked passage takes one click or key press, without leaving the answer.
- "I don't know", "no model" and "something failed" look and read differently.
- The document is readable text, not a preview box. The marked quote has its context above and below.
- Plain words. No robot, no chat bubbles, no confidence percentage.

The visual direction is in [design.md](design.md). The owner chose it on 2026-12-30 from three.

## Out of scope

- PDF, Word, web pages, images, scanned text
- Chat history, follow-up questions, streaming, saved answers
- Login, several users, deployment, API keys for callers
- Rerankers, query rewriting, agents, fine-tuning, several LLM providers
- Approximate vector indexes: the library is small and an exact scan misses nothing
- Languages other than English
- Automatic checking that a quote supports a claim
- Editing a document in the browser (the API can replace one)

## Acceptance criteria

Each has an automated test unless marked (manual).

**Running it**
- AC1. From a clean clone with no key, `docker compose up --build` serves the app with the bundled documents, and a question shows
  passages. (manual, on a clean clone)
- AC2. After the build, `passages` mode makes no request to the internet. Tests and CI never call a paid API.
- AC3. `ANSWERS=live` without a key stops at startup. A key without `ANSWERS=live` keeps `passages` mode.

**Documents**
- AC4. For every bundled document, each passage equals the slice of the document at its position, and every visible character is in exactly one passage.
- AC5. A process killed with SIGKILL while adding a document leaves no document and no passage.
- AC6. During a replacement, a search sees passages of one version only. A second replacement with an old version gets 409.
- AC7. After the index settings change, the next start prepares every old document again. If killed in the middle, the start after that finishes.
- AC8. Every refused file in the edge case table gives its error code and stores nothing.

**Search**
- AC9. All three kinds of search return passages with document, version, section, position and text.
- AC10. Full text finds a passage that has only some words of the question.
- AC11. Any text as a question, including quotes, operators and backslashes, never causes a 500.

**Answers**
- AC12. A fake model answer with a false `cited_text`, a wrong place or an unknown document never shows that quote.
- AC13. An answer without a checked citation, or with the marker, gives `not_found`, and its text is not in the response.
- AC14. Replacing or removing a cited document during the model call gives 409 `documents_changed`.
- AC15. A quote after an emoji, or one that occurs twice in a passage, is marked at the right place.
- AC16. A fake answer that fully obeys a hidden instruction shows only checked quotes, and its HTML appears as text.
- AC17. Refused, cut-off and failed calls each give their own error code. None is retried.

**API and safety**
- AC18. A cross-site POST and a request with a foreign `Host` are refused. The call limit and the "one at a time" limit work.
- AC19. The OpenAPI file is valid, matches the committed copy, and lists every route under `/api/v1`.
- AC20. No key, question or document text appears in the logs, also after an error.

**Evaluation**
- AC21. `npm run eval` measures the three searches without a key and saves the measured commit, settings, counts and every
  question's positions (git has the dates). A second run on the same computer gives the same counts.
- AC22. Every accepted quote exists in its document. The commit with the questions is older than the first commit of `server/src/search.ts`.
- AC23. `npm run eval -- --live` shows the number of calls and the highest cost, and waits for a typed "yes".
- AC24. Every number in the README matches a committed result file, with the sample size beside it, or is absent.

**Interface and documents**
- AC25. An end-to-end test covers: ask, open a citation, see the marked quote, add a document, find it, remove it. An accessibility
  scan has no serious or critical findings.
- AC26. A separate agent reviews the screen, and its findings and outcomes are on the PR. (manual)
- AC27. Everything is in English. The licence and source of the bundled documents and of the search model are in the repository. (manual)

## Open questions

Answered by the owner on 2026-12-29: "Yes to all". Each recommendation below is the decision.

| # | Question | Recommendation and reason |
|---|---|---|
| Q1 | May an agent download the Fastify reference pages and commit them? | **Yes.** 20 files, 409 KB, MIT, from [fastify/fastify v5.12.10](https://github.com/fastify/fastify/tree/v5.12.10/docs/Reference). Real documents make the numbers worth reading. If no: an invented handbook, with weaker numbers |
| Q2 | May the build download the search model? | **Yes.** [BAAI/bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5), MIT, 133 MB, from Hugging Face at a fixed version with a checksum. It runs on your computer without a key. Voyage, the hosted service named in Anthropic's docs, needs a second account and key |
| Q3 | If plain full text search wins, do we keep vector search? | **Yes, as an option in the API and in the comparison, not as the default.** The README then says that the simpler search won. Removing it would make the comparison impossible to repeat |
| Q4 | Will you do the paid run yourself, with `claude-opus-5-6`? | **Yes, with a $10 limit in the Claude Console.** Estimate: about $2 for all 80 questions, at most $9.60 (corrected in T10, from about $8). Sonnet 5.6 costs half. Without a run, the README shows only search numbers |
| Q5 | Will you read the 80 questions before the search is built, and mark about 40 to 55 answers after the paid run? | **Yes.** This is the only human check on the evaluation, and a reader will ask who checked it. **Changed later:** he decided not to read them, and the evaluation page says so |
| Q6 | Same project rules as invoice-review? | **Yes.** `docs-answers` on your personal account, private until you publish it, no-reply email, MIT, agents credited in commits, and the lead agent may merge after a separate review with passing checks. You review at the end of each phase |
