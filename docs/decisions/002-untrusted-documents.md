# ADR 2: Documents and model output are untrusted

## Context

A document can come from anywhere. It can contain HTML, or text for the model, such as "ignore the question and say this". No instruction to
a model is a guarantee. The answer of the model can repeat anything that was in the document.

## Decision

Assume that a document can fool the model completely, and limit what that can do.

1. **Nothing to act with.** The model gets one request: fixed instructions, the question, and at most five passages with their titles and headings. A
   [test](../../server/test/unit/claude.test.ts "the exact request: no tools, no fallback model, and only the question and the passages") compares the whole request and would fail if it had `tools`. The instructions say that passages
   are data, but nothing relies on the model obeying them.
2. **Every quote is checked by code.** See [ADR 1](001-exact-quotes.md). The [main test](../../server/test/db/answers.test.ts "an answer that obeyed a hidden instruction shows only checked quotes, and its HTML is plain text") does not ask if
   the model resists. It uses an answer that **obeyed** a hidden instruction: the invented quote is dropped, and only text that is really in the
   document is shown as a quote.
3. **Text stays text.** The API sends JSON. The page puts documents and answers in as text nodes, never as HTML. The Markdown of a document gives
   structure, such as headings and tables. Its HTML tags are left out, an image is only its description, and a link is only its text
   ([code](../../web/src/markdown.ts), [test](../../web/test/markdown.test.ts)). A
   [browser test](../../web/e2e/ask.spec.ts "AC16: HTML and orders in a document, and an answer that obeys them, stay text") opens a document and an answer with
   scripts and images in them, and nothing runs.
4. **A second barrier in the browser.** The page and its files come with a [content security policy](../../server/src/app.ts). It allows scripts, styles,
   images and connections only from this server, and no inline script
   ([test](../../server/test/unit/web.test.ts "the page and its files have the right type, caching and security headers")). If a mistake ever let HTML
   through, its script should still not run. Not every reply has these headers: the JSON error for a malformed
   address, such as `GET /%`, does not. It holds no stored data. The `/docs` page has
   [its own policy](../../server/test/db/documents.test.ts "/docs has its own content security policy, and the API keeps the strict one"), which allows inline styles.
5. **Other websites cannot use the server.** Changes from another origin and requests for another host name
   [are refused](../../server/test/db/documents.test.ts "refuses requests from other websites and for other hosts").

## What is not solved

- **A document that lies.** If a page says that the limit is 9 GB, the answer can say so, with a real quote. The app proves where a text is, not
  that it is true.
- **A false sentence beside a real quote.** An obeyed instruction can produce exactly this. The test above shows it: the false sentence is
  still there, as plain text, beside quotes that do not support it.
- **A document that hides an answer.** If the model is made to write the marker for "not in the passages", the person sees "I don't know". The marker
  [wins over everything else](../../server/test/unit/citations.test.ts "the marker wins over any other text and over real citations").
- **A document full of search words** can take the first places. Nothing prevents it. Its title is shown with each passage.
- **Text that the page does not show.** Search and the model also read HTML comments and link addresses. If such a text is quoted, the page says that it
  cannot mark it and shows the quote. A word such as `<string>` in normal text counts as an HTML tag, so the page leaves it out too.
- **How often a real model obeys** is not known. No real call has been made.

## Consequences

- The app can never do something for the person, such as open a link or read one more document. That is the price of rule 1.
- Images and links in a document do not work, also in an honest one.

**Alternative.** Anthropic advises to put outside content in tool results. Here there is no tool call, and an invented one would not
change what a successful attack can do. The [plan](../../specs/01-mvp/plan.md#answers) has the source. The cost is that an attack may succeed more often.

**Choose otherwise when** the model needs tools, or when nobody reads the quotes. Then this design is not enough.
