# 01 - MVP: design guide

Reads with [spec.md](spec.md) and [plan.md](plan.md). It is the visual reference for T12 and T14. If it disagrees with the spec, the spec wins.

**Status: chosen by the owner on 30 December 2026.** He rejected a first proposal: flat, heavy, with raw Markdown on the screen. Then three
directions were shown as working prototypes, and he chose A, "Bridge". The answers in the prototypes were written by hand and are not in the app.

## Idea

**One ribbon joins a statement to its quote.** Left is the question and what was found. Right is the document, on a white sheet. The chosen row
on the left and its place in the document are one green shape that crosses the gap and bends while you scroll. It is the product in one
picture: this statement, that place.

1. **Green joins two things.** It means "this row, this place". It is also the logo and the focus ring, never a decoration.
2. **A strong mark is an exact quote. A pale ribbon is a whole passage.** The search found the passage; nobody says that it proves anything.
3. **A number is always a checked quote.** Passages have no numbers, because rank is not proof.
4. **The proof is already open.** After a search, the first place is open in its document.
5. **The sheet is never empty.** It shows the library until a document is open.

Not here: chat bubbles, avatars, sparkles, gradients, typing animation, confidence, toasts, modals, red.

## Tokens

Components use tokens only. Light and dark have the same names. The app follows the system until the person uses the theme button; the choice stays
in this browser.

| Token | Light | Dark | Use |
|---|---|---|---|
| `ground` | `#e9edec` | `#161b19` | asking side |
| `page` | `#ffffff` | `#202725` | sheet, fields, notices |
| `ink` | `#121a17` | `#e9efec` | text, main button |
| `quiet` | `#4d5b55` | `#a5b3ad` | notes |
| `edge` | `#74837c` | `#76867f` | borders of controls |
| `rule` | `#dbe1de` | `#343d39` | lines between rows, decoration only |
| `wash` | `#c4f0d0` | `#17492f` | ribbon to a quote |
| `pale` | `#dcf4e3` | `#1c3629` | ribbon to a passage |
| `line` | `#0a7a43` | `#4fae7a` | edges of the ribbon, number of the open source, focus |
| `mark`, `on-mark` | `#7fdd9c`, `#07190f` | `#23784a`, `#ffffff` | exact quote |
| `under` | `#0a7a43` | `#a6e8c0` | line under a quote |
| `word`, `on-word` | `#aee8c0`, `#064d29` | `#23633f`, `#d3f5df` | words of the question in a passage |
| `code`, `pre`, `note` | `#eef2f0`, `#f5f7f6`, `#f0f4f2` | `#2c3532`, `#1a201e`, `#29312e` | code in a line, code block, note |
| `t-comment`, `t-string`, `t-key`, `t-number` | `#5f6f67`, `#0b6b3d`, `#8a2f5c`, `#8a4a00` | `#93a39c`, `#8fd3a9`, `#eba0c3`, `#e6b877` | quiet colour in code |

### Contrast

WCAG 2 formula, from the values above. Text needs 4.5, borders and signals need 3.

| Pair | Light | Dark |
|---|---|---|
| ink on page / ground / wash | 17.71 / 15.00 / 14.10 | 13.08 / 14.96 / 8.88 |
| quiet on page / ground / wash | 7.14 / 6.04 / 5.68 | 7.00 / 8.01 / 4.75 |
| on-mark on mark | 11.02 | 5.44 |
| on-word on word | 7.19 | 6.11 |
| line on page / ground / wash | 5.42 / 4.59 / 4.31 | 5.56 / 6.36 / 3.78 |
| edge on page / ground | 3.98 / 3.37 | 3.98 / 4.55 |
| lowest code colour on pre | 4.93 | 6.27 |
| **mark on page, wash on page** | **1.65, 1.26** | **2.80, 1.47** |

The fills in the last row are too close to the page to be a signal alone. So the ribbon always has a 1.5px `line` above and below, and a quote has an
`under` line. The number also says it in words. In `forced-colors: active` these lines stay.

## Type

| Font | Weights | Use |
|---|---|---|
| Mona Sans (OFL) | 200-900, normal and italic | everything except code |
| JetBrains Mono (OFL) | 100-800 | code |

Both are variable fonts, latin only, served by the app. Other scripts use the fonts of the system. Sizes: 14 notes, 16 document and controls, 19 statements,
22 headings, 36 "I don't know", 50 first screen. A line of a document has at most 72 characters.

## Layout

**Wide, from 62rem (992 px).** The page itself does not scroll. Left: up to 37.5rem, scrolls alone. Then a gap of 5.5rem, only for the ribbon. Right: the
sheet, to the edges of the window, with a bar and its own scroll. Below 80rem the left side is 26rem and the gap 3.5rem.

**Narrow, below 62rem.** One column and no ribbon: there is no gap to cross. **The quote stands under its statement, without a tap**, in one flow. Its words come
from the parsed document, so code stays code; if that version is gone, it is the stored text. "Read it in Server" and the name of the section open the
document over the page. "Back" and the Back button of the browser return to the same row. The address never holds the question. At 200% zoom,
a 1440 px window gets this layout.

Nothing scrolls sideways from 320 px. Long lines of code and long words wrap, so a mark is never outside the visible width.
Only a code block with a drawing made of lines (`─│┌`) scrolls sideways, because wrapping destroys it.

## The ribbon

- **Shape:** from the right edge of the open row (top and bottom) to the left edge of the sheet (top of the first marked line to bottom of the last,
  with 7px around). Two cubic curves whose control points are at half the gap. The same colour goes on as a band behind the text of the sheet.
- **Follows:** it is drawn again when either side scrolls, when the window changes, and when the fonts arrive.
- **Quote out of view:** it shrinks to a 3px line at the top or bottom of the sheet, which says where the quote is.
- **Hidden:** on narrow screens, when nothing is open, and when a document changed or was removed. It is `aria-hidden`: the text says the same.
- **First screen:** it joins an example to the document that answers it. Hover and focus move it. This shows how the app works before any question.
- **Opening a place:** the middle of the quote goes to the middle of its row, if there is room. Close places use the smooth scrolling of the browser, which a
  wheel or a touch stops. From far away the sheet jumps near and settles, because 80 KB flying by helps nobody. With `prefers-reduced-motion` it jumps.
- After that, the app never moves a side that somebody is reading.

A row opens when the pointer rests on it for 130 ms, when its source has the focus, or with a click. Pointer and focus only show; a click or Enter also moves the
focus into the document.

## The document

Markdown is shown as a document: headings, lists, tables, code blocks with quiet colour, notes. **Everything is inserted as text.** No HTML of a document runs or
is shown, and no image loads. **A link is only its text: it cannot be clicked and its address is not shown.** A plain text file is one block with its own line breaks.

**How positions stay exact.** A quote is two positions in the stored text. [`@lezer/markdown`](https://github.com/lezer-parser/markdown) gives a tree in which every node has
its start and end in that same text. We keep each visible piece as `{ from, to, text }` and leave out only syntax: `#`, `**`, backticks, real tags and comments, addresses of links. So every other letter and digit is on the screen: `grid[2][7]` is no link if nothing defines `[7]`. A
quote marks each piece that it touches. If it crosses bold, code and a link, it becomes several marks that look like one. The test: in all 20 bundled
documents every piece equals the stored text at its place, and every quote of the evaluation has visible text.

A quote can lie only in syntax, such as the address of a link. Then nothing can be marked, and the app says so and shows the quote.

Excerpts and quotes on the left are cut from the parsed whole document too. A passage alone can start in the middle of a code block, and would be read wrongly.

**Passages** show the part with the most words of the question, with these words in `word`. The app compares simple word stems, so it can mark a little more or less than the
search used.

## States

| State | Left | Sheet |
|---|---|---|
| Loading | The form works only when the setup has arrived | "Loading documents..." |
| Setup failed | Notice with "Try again" | "The documents could not be loaded." |
| First screen | What the app does, form, three examples | Library, one row joined to the first example |
| Searching | "Searching your documents" | Stays, without ribbon |
| Waiting for an answer | The five passages, and what happens | First passage |
| Answered | Statements, then the passages, folded | First source |
| Passages only | The passages and the hint | First passage |
| "I don't know", nothing found | Large text, reason, what to do, the passages | Library |
| Failed | Notice; passages stay, if there are any | First passage, or library |
| Document changed, or removed | Stays | Notice, and no mark |
| No documents | Form without examples | "No documents yet" |

"I don't know" is large plain text. "No model" is a sentence. A failure is a box with a triangle. They never look alike.

**Statements.** The server gives whole sentences in order. A list number that is a part of its own stands before the next statement. So does a bare "Yes." or "No.", but only
if both have the same sources, or none; else it stays alone, because a source is never lent. A part without a source
has a dashed square and "No source. Check this yourself." Two statements can have the same number. Only the chosen one is joined.

**While an answer is written,** the button is off, so that one question cannot be paid twice. When the answer arrives, its first source opens,
except if the focus is in the document: somebody is reading there.

### Texts

| Place | Text |
|---|---|
| First screen | **Ask your documents. See the exact line.** Every quote in an answer is checked against the stored document. A statement without a quote is marked. If no source can be checked, the app says "I don't know". |
| The same, without a model | **Ask your documents. See the exact line.** The app finds the passages that fit your question and shows them in their document. This copy runs without Claude, so it writes no answers. |
| Mode | Uses the Claude API / Runs on this computer |
| Button | Ask / Find passages |
| Live note | Sends your question and five passages to Claude. Each question costs money. |
| Same words | Finds passages that have words of your question. Works in English. |
| Similar meaning | Finds passages with a similar meaning, also in other words. It always finds something, even if nothing fits. |
| Both | Joins the two searches. It always finds something, even if nothing fits. |
| Waiting | **Writing an answer** Claude reads these passages. This can take up to a minute. The question may be paid for even if you close this page. |
| Answer | **Answer** Every numbered quote is in the document. Check that it supports the statement. |
| Passages only | **Best passages** No answer was written. This copy runs without Claude. These passages match best. |
| The same, other searches | **Closest passages** No answer was written. This copy runs without Claude. These passages are the closest, but they may not fit. |
| `not_in_passages` | **I don't know** Claude read these passages and found no answer in them. Another part of your documents may still have it. Ask with words that the document uses, or open a document and look for yourself. |
| `no_verified_citation` | **I don't know** Claude wrote an answer, but none of its sources could be found in your documents. So the answer is not shown. You can read the passages below. |
| `no_match` | **No passage found** No passage has the words of your question. Search works in English and skips words like "what" and "the". Ask with words that the document uses. |
| Hint after "Same words" | **Not what you need?** This search looks for the words of your question. If the document says it in other words, it can miss the right passage. [Search by meaning] |
| Hint after the others | **Not what you need?** No search finds everything. Ask again with words that the document uses, or open a document and read it. |
| No documents | **No documents yet** Add Markdown or plain text files, up to 200 KB each. Then ask a question about them. The example documents come back if you restart the app while this list is empty. |
| Document changed | **This document changed after the answer** The quote may have moved or may be gone, so nothing is marked. This is the quote as it was: {quote} |
| The same, for a passage | **This document changed after the search** The passage may have moved or may be gone, so nothing is marked. Search again to see the new text. |
| Document removed | **This document was removed** The quote or passage that you opened is from before that. |
| Quote only in syntax | **This quote cannot be marked** It is in a part of the document that is not shown, such as the address of a link: {quote} |

After the first question the kinds of search are folded: "Search: Same words".

In live mode an example only fills the question, because a click must not cost money by surprise. Without a model it searches at once.
"Search by meaning" does the same: in live mode it changes the choice, and the person asks.

### Errors while asking

The screen chooses by `code`. An unknown code shows the message of the server. "Again" is always a click; the app never repeats a call by itself.

| Code | Heading | Text | Again |
|---|---|---|---|
| `blank_question` | under the field | Write a question. | |
| `invalid_request` | under the field | This question has {n} characters. The limit is 500. | |
| `nul_character`, `not_utf8`, `bad_request`, `text_too_large` | This question could not be read | Type it again, as plain text. | |
| `search_timeout` | The search took too long | Ask a shorter question. | |
| `documents_changed` | The documents changed. Ask again. | A document in this answer changed while it was written, so the answer is not shown. | yes |
| `busy` | Another answer is being written | One answer is written at a time. Wait for it, then ask again. | yes |
| `call_limit_reached` | The limit of paid questions is reached | This copy allows {n} until it is restarted. Failed ones count too. | |
| `provider_rate_limited` | Claude accepts no more requests for now | It is a rate limit or a spend limit. Wait a minute, then ask again. If it stays so, look in the Claude Console. | yes |
| `model_refused` | Claude did not answer this question | Ask it in another way, or read the passages. | |
| `answer_cut_off` | The answer was too long | It was cut off, so it is not shown. Ask about one thing only. | |
| `provider_timeout` | The answer took too long | Claude did not finish in 60 seconds. This question may still cost money. | yes |
| `provider_failed` | Claude gave no answer | Try again later. If it stays so, check the key and the spend limit in the Claude Console. | yes |
| `stopping` | The server is stopping | No paid question was sent. Ask again after it starts. | yes |
| `database_unavailable` | The documents cannot be reached | The database does not answer. Check that it is running. | yes |
| `unknown_host` | Open this app at localhost | It only answers on this computer. | |
| `cross_site` | This request was refused | It came from another website. Open the app itself. | |
| `internal` | Something went wrong | The server had an error. Try again. | yes |
| no reply | The server does not answer | Check that it is running. After an update it can take a few minutes to prepare your documents. | yes |

If there are passages, "The passages below are complete." follows.

## Library

Each row: title, "Added 30 December" for a document of the person, and Remove. Above it: "20 example documents, 0 of your own.", the limits, and "Add documents".

**Adding.** The button takes several `.md` and `.txt` files. They are sent one after another, and each has its own result: Waiting, Adding, Added, Not added with the reason. One refused
file does not stop the next. After 3 seconds: "Adding. A long text takes about 10 seconds." There is no percentage, because the server gives none. The results stay until the next choice.

| Code | Text after "Not added" |
|---|---|
| another file type | Only .md and .txt files can be added. |
| `text_too_large` | This file has {n} KB. The limit is 200 KB. Split it into smaller files. |
| `too_many_passages` | the message of the server, which has the number |
| `empty_text` | This file has no text. |
| cannot be read | This file could not be read. It may have moved or changed. Choose it again. |
| `not_utf8` | This is not a text in UTF-8. Save it as UTF-8, then add it again. |
| `nul_character`, `bad_request`, `invalid_request` | This is not a text file. |
| `pdf_not_supported` | This is a PDF. Save it as Markdown or plain text, then add it again. |
| `blank_title` | This file needs a name. Rename it, then add it again. |
| `already_added` | You already have this text. [Open "{title}"] |
| `too_many_documents` | You have 100 documents, and that is the limit. Remove one first. |
| no reply | The server did not answer. Look in the list before you add it again. |

**Removing** asks once, in the row: "Remove "{title}"? Its text and passages are deleted from this computer. This cannot be undone." [Remove document] [Keep it].
`not_found` then says: "{title}" was already removed. Another error: "{title}" was not removed. Try again.

`stale_version` cannot happen: this screen does not replace documents.

## Keyboard and screen reader

| Action | Result |
|---|---|
| Enter in the question | Asks. Shift+Enter makes a new line |
| Tab to a source or passage | The document moves to it |
| Enter on it | The focus goes to the document. The arrow keys scroll it |
| Escape in the document | Back to that row; from a document of the library, back to the library |
| Previous, Next | Another place. The focus stays on the button |
| A result arrives | The focus does not move. A status line says it |
| Remove | The focus goes to "Keep it", then to the next document or the heading of the library |

- `main` is the asking side, `aside` "Documents" is the sheet. Statements are an `ol`. The document is a region whose name has the source and its quote.
- One status line: "Searching your documents.", "5 passages found.", "Answer ready. 4 statements, 1 without a source.", "I don't know." A failure is an `alert`.
- Targets are at least 44 px high on narrow screens and 24 px everywhere. Focus is a 2.5px ring. Nothing is shown by colour alone.

## Learned from others

Seen on 30 December 2026. Principles only: no code, asset or look was copied.

| From | What we take |
|---|---|
| [NotebookLM help](https://support.google.com/notebooklm/answer/16179559) | A citation ends at the quote in its source, not at the file |
| [Differences viewer of IntelliJ IDEA](https://www.jetbrains.com/help/idea/differences-viewer.html) | Matching parts of two panes line up. The joining shape is common in merge tools |
| [Nielsen Norman Group on checking AI answers](https://www.nngroup.com/articles/ai-chatbots-discourage-error-checking/) | Show the exact passage, or people do not check |
| [Hypothesis on anchoring](https://web.hypothes.is/blog/fuzzy-anchoring/) | We do the opposite: after a change nothing is marked. "Similar" is not "exact" |
| [Stripe](https://docs.stripe.com/payments/payment-intents) and [Vercel](https://vercel.com/docs/functions) documentation | Quiet code and code blocks inside text |
| [Linear](https://linear.app) | The first screen shows the product itself |
| [GOV.UK error summary](https://design-system.service.gov.uk/components/error-summary/) | Errors say what to do |

## Weak point

On a narrow screen there is no ribbon, only a quote under its statement. It works, but the idea is less visible there.
