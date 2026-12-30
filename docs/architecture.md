# Architecture

## The problem

A model can write a quote that is not in the document, or answer from memory. So here **the search finds passages, a model may write an
answer from them, and code proves that every quote is real**. This page explains how. The product rules are in
[spec.md](../specs/01-mvp/spec.md), and the screen is described in [design.md](../specs/01-mvp/design.md).

**What has not been shown yet:** no call to the real Claude API has been made in this project. All tests use a fake one, so nothing here
says how good the written answers are. Only the [search](../evaluation/README.md#results) has been measured.

## From a document to an answer

One Node.js process and one PostgreSQL database with pgvector. The process serves the API and the page, and runs the search model itself.
[Compose](../compose.yaml) starts both and publishes their ports on `127.0.0.1` only.

```mermaid
flowchart TB
  subgraph add[Adding a document]
    D[Markdown or plain text] --> N[Check and normalize]
    N --> S[Split into passages]
    S --> E[Search model: one vector for each passage]
  end
  E -->|one transaction| DB[(PostgreSQL)]
  subgraph ask[Asking a question]
    Q[Question] --> F[Search]
    F --> P[Up to 5 passages]
    P -->|passages mode, the default| R[Response]
    P -->|live mode| C[Claude API]
    C -->|text and pointers to quotes| V[Check every quote]
    V -->|"answer, I don't know, or error"| R
  end
  DB --> F
  DB -->|stored text and version| V
```

1. **Add.** The text gets `\n` line ends and is [split](../server/src/passages.ts) at headings and paragraphs, into passages of at most 1,000
   characters. A passage is a start and an end in the stored text. The slow work comes first; then the document and all its passages are
   [written in one transaction](../server/src/documents.ts).
2. **Search.** [One SQL statement](../server/src/search.ts) does full text, vector or hybrid search. Full text is the default:
   see [ADR 3](decisions/003-which-search.md). If it finds nothing, the result is `not_found`, and
   [no model is called](../server/test/db/answers.test.ts "nothing to pay for: no passage, no question, another website or another host").
3. **Without a model** (`passages` mode), the passages are the result. Live mode needs `ANSWERS=live` and a key; a key alone
   [changes nothing](../server/test/unit/config.test.ts "a key alone does not turn live mode on").
4. **With a model,** Claude gets [one request](../server/src/claude.ts) with the question and the passages, and no tools.
5. **Check.** The server reads the documents again, finds each quote and [slices it from the stored text](../server/src/citations.ts). An
   answer without a checked quote becomes "I don't know". See [ADR 1](decisions/001-exact-quotes.md).
6. **Show.** The page marks the quote in its document. Text from documents and from the model is only inserted as text.
   See [ADR 2](decisions/002-untrusted-documents.md).

## Modules

| File | Job |
|---|---|
| [main.ts](../server/src/main.ts) | Start: configuration, migration, documents, and the port last |
| [config.ts](../server/src/config.ts), [db.ts](../server/src/db.ts), [migrate.ts](../server/src/migrate.ts) | Environment; connections, time limits, transactions; SQL files in order |
| [app.ts](../server/src/app.ts) | Fastify: security headers, `Host` and `Origin` checks, error format, OpenAPI, the built page |
| [schema.ts](../server/src/schema.ts) | One definition for request checks, TypeScript types and OpenAPI; all limits |
| [passages.ts](../server/src/passages.ts) | Text to passages, a pure function |
| [model-files.ts](../server/src/model-files.ts), [embedder.ts](../server/src/embedder.ts) | Download the search model and check its checksum; text to vector, one batch at a time |
| [documents.ts](../server/src/documents.ts) | Add, replace, remove, and prepare again after a change of model or rules |
| [search.ts](../server/src/search.ts) | The three searches |
| [claude.ts](../server/src/claude.ts) | The one paid call |
| [citations.ts](../server/src/citations.ts) | The check of an answer, a pure function |
| [answers.ts](../server/src/answers.ts) | Joins search, call and check; limits on paid calls |
| [eval.ts](../server/src/eval.ts), [eval-answers.ts](../server/src/eval-answers.ts) | The two evaluations, a separate program |
| [markdown.ts](../web/src/markdown.ts), [DocumentPane.tsx](../web/src/DocumentPane.tsx) | On the page: a document as a tree with positions, and the mark |
| [statements.ts](../web/src/statements.ts), [Answer.tsx](../web/src/Answer.tsx) | On the page: the statements of an answer with their sources |

## Data model

Two tables, in [001_init.sql](../server/db/001_init.sql). Questions and answers are not stored in the database.

- **`documents`**: title, format, `text`, its hash, `version` and `index_key`. The hash is unique, so the same text
  [cannot be there twice](../server/test/db/constraints.test.ts "the same text cannot be there twice"). `version` grows with each replacement. `index_key` names the search model and
  the splitting rules; if it is old, the next start [prepares the document again](../server/test/db/documents.test.ts "the next start prepares every old document again, and no other").
- **`passages`**: document, order, heading path, `start_at`, `end_at`, the text between them, a vector of 384 numbers and the words for full text
  search. All of it is derived from `documents` and can be made again.

Positions are JavaScript string indexes: most emoji count as 2. SQL never slices with them.

## When something fails

| What happens | Result | Proof |
|---|---|---|
| A file is empty, too large, a PDF or not UTF-8 | An error with its own code; nothing is stored | [each refused document gives its own error and stores nothing](../server/test/db/documents.test.ts) |
| The process is killed while it adds a document | No document and no passage | [a process killed while it adds a document leaves nothing](../server/test/db/documents.test.ts) |
| Ten documents are added at once | All are added. A [pause of 10 ms](../server/src/embedder.ts) before each batch of the search model lets database connections open | [ten additions at once open their database connections while the model blocks the process](../server/test/db/documents.test.ts) |
| Two people replace the same version | The second gets 409 `stale_version` | [of two replacements of the same version, the second is refused](../server/test/db/documents.test.ts) |
| A cited document changes during the call | 409 `documents_changed`. The call may be paid | [a cited document that is replaced, also by the same text, or removed during the call refuses the answer](../server/test/db/answers.test.ts) |
| It changes after the answer | The page marks nothing and says why | [AC25: a document is added, found, replaced and removed, and an old quote is never marked in a new text](../web/e2e/ask.spec.ts) |
| Claude refuses, is cut off or fails | Each has its own code. The server never tries again | [refused, cut off and failed calls each have their own code, and none is tried again](../server/test/db/answers.test.ts) |
| The caller leaves during a paid call | The call goes on and still counts as running | [a caller that hangs up does not free the place for another paid call](../server/test/db/answers.test.ts) |
| The server stops during a paid call | It [waits for the answer](../server/test/db/answers.test.ts "a stop during a paid call waits for its answer"), at most 8 seconds. After that the paid answer is lost | [code](../server/src/main.ts) |

The tests in [server/test](../server/test) use a real PostgreSQL where they need one. The [browser tests](../web/e2e) use the built page, the real server
and a real database, but a fake search model. No test calls the real Claude, and [CI](../.github/workflows/ci.yml) runs them for each pull request.

## Limits

- **A real quote can fail to support the sentence beside it.** Code checks that it exists, not what it proves.
- **The default search often misses other wording.** It found none of the 16 held-out questions that do not use the words of the document
  ([results](../evaluation/README.md#results)).
- **One local user.** There is no login, and the server answers only to a [local host name](../server/test/db/documents.test.ts "refuses requests from other websites and for other hosts").
- **One process.** The limits of one paid call at a time and 100 for each start are [counters in memory](../server/src/answers.ts). A second process
  would have its own.
- **The search model blocks the process** while it works on a batch of four passages. Other requests run in the
  [short pause between batches](../server/src/embedder.ts).
- **Small libraries.** At most 100 documents of 200 KB. Vector search reads every vector and has no index.
- **English, Markdown and plain text only.** No PDF.
- **Privacy.** In live mode the question and the passages, with their titles and headings, go to the Claude API. The search model runs on this computer.
