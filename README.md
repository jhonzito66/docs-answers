# Docs Answers

**Ask a question about your documents, and see the passage that fits best, open and marked in its document.**

<picture>
<source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark) and (max-width: 600px)" srcset="docs/media/hero-phone-dark.png">
<source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/media/hero-dark.png">
<source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: light) and (max-width: 600px)" srcset="docs/media/hero-phone-light.png">
<source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: light)" srcset="docs/media/hero-light.png">
<source media="(prefers-color-scheme: dark) and (max-width: 600px)" srcset="docs/media/hero-phone-dark.svg">
<source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.svg">
<source media="(prefers-color-scheme: light) and (max-width: 600px)" srcset="docs/media/hero-phone-light.svg">
<source media="(prefers-color-scheme: light)" srcset="docs/media/hero-light.svg">
<img src="docs/media/hero-light.png" width="880" alt="Ask your documents. See the exact line. The app has the question: Does async work continue after handlerTimeout fires? Under it, the best passage, from the document Server. A green ribbon joins it to its place in the open document, where words of the question are marked, such as handlerTimeout, fires and async work continues.">
</picture>

*The real app, with a real search in the bundled Fastify documentation. No model wrote an answer here.*

[![CI](https://github.com/jhonzito66/docs-answers/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jhonzito66/docs-answers/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0B4F2E)](LICENSE)

TypeScript, React, Fastify, PostgreSQL with pgvector, a small local search model, Claude API (optional), Docker, GitHub Actions.

**Documentation:** [Architecture](docs/architecture.md) · Decisions: [exact quotes](docs/decisions/001-exact-quotes.md),
[untrusted documents](docs/decisions/002-untrusted-documents.md), [which search](docs/decisions/003-which-search.md) ·
[Spec](specs/01-mvp/spec.md) · [Plan](specs/01-mvp/plan.md) · [Design guide](specs/01-mvp/design.md) ·
[AI workflow](docs/ai-workflow.md) · [Evaluation](evaluation/README.md)

<img src="docs/media/passages.gif" width="880" alt="A question is typed: How do I set the prefix for a plugin? The best passage opens in the document Plugins, joined to its row by a green ribbon that bends while the document scrolls. The next two passages open in the documents TypeScript and Server.">

*The same app, in real time, without a key.*

## Three things to notice

- **A quote on the screen comes from the document, never from the model.** The model only points to a place. The server finds the
  quote there and cuts it from the stored text. If it cannot, the quote is not shown. [Code](server/src/citations.ts#L39),
  [decision](docs/decisions/001-exact-quotes.md)
- **The documents are not trusted.** A document can contain text that tries to give orders to the model. So the model gets no tools,
  and a test uses an answer that obeyed such an order: its invented quote is dropped. [Test](server/test/db/answers.test.ts#L150),
  [decision](docs/decisions/002-untrusted-documents.md)
- **The search was measured, also where it is bad.** The questions were written before the search code, and the rule for choosing a
  search came before the results. [Numbers](#how-good-is-the-search), [decision](docs/decisions/003-which-search.md)

## How it works

```mermaid
flowchart TB
  Question["A question"] --> Search["Search in PostgreSQL"]
  Docs[("Documents, split into passages")] --> Search
  Search --> Passages["Up to five passages, each with its exact place"]
  Passages -->|"without a key, the default"| Screen["The passage, marked in its document"]
  Passages -->|"with a key"| Claude["Claude gets only the question and these passages"]
  Claude --> Check["Code looks for each quote in the document"]
  Check -->|"found"| Answer["Answer with its quotes"]
  Check -->|"no quote found"| Unknown["I don't know"]
```

Many demos let you chat with documents. Two questions often stay open: did the search find the right passage, and is the source real?
This project is about these two.

The [architecture page](docs/architecture.md) has the whole path, the data model and what happens when something fails.

## Quick start

You need Docker with Compose. No account and no API key.

```sh
docker compose up
```

Open <http://127.0.0.1:3200> and choose an example, or add your own Markdown and text files.

The first start took 3 min 49 s on the author's Mac, with the download, the build and the preparation of 20 documents. The second took
1.2 s. The image is 186 MB to download and 724 MB on disk (arm64). After the build, this mode also works without internet.

<details>
<summary><b>Change a port or delete the data</b></summary>
<br>

If port 3200 is taken, run `APP_PORT=3201 docker compose up`. The database uses port 15434; change it in the same way with `DB_PORT`. To
delete all data, run `docker compose down --volumes`.

</details>

<details>
<summary><b>Get written answers from Claude (costs money)</b></summary>
<br>

This calls the Claude API and costs money. It sends each question and the passages that were
found, with their titles and headings, to Anthropic.

1. Run this alone. Then paste the key and press Enter. It shows nothing.

   ```sh
   read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY
   ```

2. Start the app:

   ```sh
   ANSWERS=live docker compose up
   ```

Do not write the key in a file or directly in a
command. A key alone changes nothing: without `ANSWERS=live`, the app never calls the paid API. Anyone who can use Docker on your computer can see
the key with `docker inspect` until you run `docker compose down`.

</details>

## How good is the search?

One run on 40 questions that were kept apart. A question counts as found if a right passage is in the first five.

| Search | All 40 | 24 questions with the words of the document | 16 questions with other words |
|---|---|---|---|
| **Same words** (full text, the default) | **19** | 19 | **0** |
| Similar meaning (vector) | 25 | 22 | 3 |
| Both (hybrid) | 23 | 22 | 1 |

**The default search found 19 of 40, and none of the 16 that use other words.** If you do not know the words of a document, you will
seldom find the right passage. Vector search found 6 more, but this was not a clear win under the
[rule that was fixed before](evaluation/README.md#the-decision-rule) (p = 0.070), so the simplest search stayed the default. You can choose another
one for each question.

These numbers are small and about one set of documents. **AI agents wrote and checked the questions. No person did.** The
[evaluation page](evaluation/README.md) has the intervals, three misses with their reasons, and the commands to repeat the run.

## What it does not do

- **The written answers are not measured yet.** No real call to Claude has been made in this project. The tests use a fake one, so nothing here says how good
  the answers are.
- **A real quote can still fail to support the sentence beside it.** Code checks that the quote exists, not what it proves. A person must read both.
- Without a key, it does not say if a passage answers the question. It shows what fits best.
- No PDF: only Markdown and plain text, in English, up to 100 documents of 200 KB.
- It is a demo for one person on one computer. There is no login.

## Checks

The tests use a real PostgreSQL with pgvector and a fake Claude, so they need no key and cost nothing. 27 of them use the app in a browser. CI also repeats the search
measurement with the real search model, and starts the app with Docker and asks it a question.

<details>
<summary><b>Run the checks</b></summary>
<br>

You need Node.js 26 and Docker.

```sh
npm ci
npm run typecheck && npm run lint
docker compose up -d --wait db
docker compose exec db createdb -U postgres docs_answers_test
export TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:15434/docs_answers_test
npm test
```

Run `createdb` only the first time. The tests erase only this test database, so your documents in the app stay.

- `npx playwright install chromium`, then `npm run test:e2e`: the tests in a browser. They use the same test database, so never run them beside `npm test`.
- `npm run test:model`: the tests of the search model. The first time, it downloads 133 MB.

</details>

## Built with AI agents

AI agents wrote most of this code. A person approved the idea, the spec and the design.
[The AI workflow page](docs/ai-workflow.md) shows the process, what the reviews found, and what the agents got wrong.

By [João Pedro Barbosa](https://github.com/jhonzito66). See also [Offline goods receiving](https://github.com/jhonzito66/offline-receiving) and
[Invoice review](https://github.com/jhonzito66/invoice-review). License: [MIT](LICENSE). The Fastify documentation and the other
[third-party material](THIRD_PARTY.md) keep their own licenses.
