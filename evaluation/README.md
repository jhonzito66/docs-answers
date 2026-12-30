# Evaluation

[questions.json](questions.json) has 80 questions about the [Fastify reference pages](../corpus/fastify/SOURCE.md). They measure how often the
search finds the right passage. They were written before any search code.

**Who wrote them:** an AI agent (Claude), which saw only the documents. **Checked by:** a second agent,
which answered each question before it looked at the quotes. No label was wrong. Before any search existed, 8 questions got a clearer text
and 9 got better or more quotes. **Read by the owner:** no. The owner decided
not to read them, so no person has checked the questions or their labels.

## The questions

| Group | With an answer | Without an answer | Use |
|---|---|---|---|
| `practice` | 20 (6 `same`, 14 `different`) | 5 | Choose settings |
| `held-out` | 40 (24 `same`, 16 `different`) | 15 | Measured once, reported |

- `accepted` lists the exact quotes that answer the question, with their file. One of them is enough. If a quote occurs more than once
  in its file, each place counts.
- An empty `accepted` means that the documents have no answer.
- `wording` is `same` if the question uses the main words of its quotes, and `different` if it does not. Questions without an answer
  have no quote. They always say `different`, and this means nothing for them.

## Writing rules

1. The quote comes first, then the question.
2. Every one of the 20 files has at least one question, and long files have more. The quotes come from different parts of a file.
3. Half of the questions with an answer use other words than the document.
4. A question asks one thing, in the way a developer asks it. No tricks.
5. One quote is enough to answer. A quote is short: a sentence, a table row or a code line, with the exact characters of the file.
6. Other quotes that also answer the question are listed too, also from other files.
7. Questions without an answer are about real Fastify topics. Each topic was searched in all files with several words.

**Groups.** They were chosen after all questions were written, by a fixed seed. For each question, take the SHA-256 of
`docs-answers-2026-12-29:<id>`, for example `docs-answers-2026-12-29:q01`, and sort by it. The first 20 questions with an answer and the
first 5 without one are `practice`. This was the first and only draw. It put more `different` questions in practice than in held-out. The
draw was not repeated, because choosing a draw is also choosing by hand.

## What is measured

Only questions with an answer count here.

- **Recall@5**: the share of questions with an accepted passage in the first five results. A passage counts only if it has a whole
  accepted quote.
- **MRR@10**: the average of 1 divided by the position of the first accepted passage. It is 0 if none is in the first ten.

## The decision rule

It was fixed before the first measurement:

1. Start with full text search, the simplest.
2. Vector search replaces it only if it wins clearly on the held-out questions.
3. Hybrid search must then beat that winner in the same way.

"Clearly" means p < 0.05 in an exact two-sided sign test. The test uses only the questions where one search has a right passage in the first
five and the other does not. 6 wins and 0 losses is enough. 7 wins and 1 loss is not.

No question, label or setting changes after a held-out result is seen. If a label is wrong, the numbers before and after are both
reported.

## Settings

Only the practice questions may change a setting, and only one setting is compared: the longest passage, 1,000 characters (the start
value) against 500 and 1,500. This rule was written before the first run:

- 20 questions are few, so another length must win clearly. It replaces 1,000 only if at least one of the three searches wins with the
  sign test above, and no search finds fewer questions in its first five.
- In every other case 1,000 stays.

**Result: 1,000 stays.** These are all the settings that were tried. Each cell is the number of the 20 practice questions found in the first
five, and MRR@10:

| Longest passage | Passages | Full text | Vector | Hybrid | Quotes cut |
|---|---|---|---|---|---|
| [500](results/search-practice-passages-500.json) | 1,208 | 5, 0.199 | 11, 0.396 | 9, 0.398 | 1 |
| [**1,000**](results/search-practice.json) | 720 | 6, 0.177 | 11, 0.436 | 8, 0.355 | 0 |
| [1,500](results/search-practice-passages-1500.json) | 585 | 5, 0.155 | 11, 0.403 | 8, 0.287 | 0 |

Against 1,000, no search changed on more than 4 questions, and none had more than one win more than losses (p = 1 each time). To repeat a
row, change `PASSAGE_LENGTH` in `server/src/passages.ts`; that is why `commit` is null in two of the files.

The other settings are usual values and were not compared: lists of 20, length normalization 1 in `ts_rank_cd`, and 60 in the fusion.

## How to run it

It needs no key. `DATABASE_URL` is any PostgreSQL with pgvector. The run works in a schema named `eval`, which it removes, and does not
change your documents.

```
npm run eval                           # practice questions; saves evaluation/results/search-practice.json
npm run eval -- --check                # compares with the saved file and saves nothing
npm run eval -- --held-out             # once, after the settings are committed
npm run eval -- --held-out --check
```

`--check` fails if the settings are different, or if a count differs by more than one question. In a result file, `commit` is the code that
was measured, and null means that it had uncommitted changes. A position is the place of the first right passage in a list of 20, or null.

## Results

One run on the 40 held-out questions with an answer ([result file](results/search-held-out.json)). The share found in the first five
(Recall@5) has its 95% Wilson score interval.

| Search | Found, all | MRR@10 | Found, `same` | MRR@10 | Found, `different` | MRR@10 |
|---|---|---|---|---|---|---|
| Full text | 19 of 40 (33% to 63%) | 0.366 | 19 of 24 (60% to 91%) | 0.603 | 0 of 16 (0% to 19%) | 0.010 |
| Vector | 25 of 40 (47% to 76%) | 0.527 | 22 of 24 (74% to 98%) | 0.792 | 3 of 16 (7% to 43%) | 0.130 |
| Hybrid | 23 of 40 (42% to 71%) | 0.525 | 22 of 24 (74% to 98%) | 0.821 | 1 of 16 (1% to 28%) | 0.080 |

| Comparison | Wins | Losses | p |
|---|---|---|---|
| Vector against full text | 7 | 1 | 0.070 |
| Hybrid against full text | 5 | 1 | 0.219 |
| Hybrid against vector | 1 | 3 | 0.625 |

**Decision: full text stays the default.** Vector search does not win clearly, and hybrid search does not either. The other two can still be
chosen in each request.

**What this shows, and what not.** It does not show that full text is as good as vector search. Vector search found 6 more questions, and
one loss fewer would have changed the decision. The practice questions point the same way, but the rule does not count them. With 40
questions the intervals are wide and overlap. The clearest result is about wording: every search finds most answers if the question uses the
words of the document, and few if it does not. The default search, full text, found none of the 16 questions that
use other words, so a person who does not know the words of the documents will seldom get the right passage. The questions were written and checked by AI agents, so these shares are not a forecast for real people.

### Three misses

- **q11, "What does FST_ERR_DUPLICATED_ROUTE mean?"** (full text: not in 20, vector: 4, hybrid: 12). PostgreSQL splits the name into `fst`,
  `err`, `duplic` and `rout`. The table of contents of the Errors page repeats `fst` and `err` up to 28 times each in one passage, so its parts
  take the first places. One of them has the name, but not the meaning.
- **q27, "I get "app.use is not a function". What do I need to install?"** (no search has it in 20). PostgreSQL keeps `app.use` as one word, and
  the page writes `fastify.use`. The Middleware passage has none of the words of the question: it says "requires an external plugin", not "install".
  Vector search puts a passage about decorators first.
- **q47, "The app answers on my laptop, but nobody can reach it inside a pod. What should it bind to?"** (no search has it in 20). The passage
  says "Docker", "containers" and "listen on `0.0.0.0`", and shares no word with the question. Vector search does not connect "pod" with
  "container" here, and puts the list of tested operating systems first.

The labels of these three are right. After the run, an agent looked for unlisted answers in the first five results of every miss. It found
two borderline passages (q29, q60), both only for hybrid search. Counting them would not change the decision. No label was changed.

## What this set cannot prove

- **Small differences are noise.** If 32 of 40 questions are found, the 95% Wilson score interval is about 65% to 90%. The two wording groups are even smaller.
- It is about one set of documents, in English, for developers. It says nothing about other documents.
- AI agents wrote and checked the questions, and no person did. Real people may ask in other ways, and may ask about other things.
- Another passage may answer a question and not be listed. The search then gets no point for it.
- Most questions without an answer are about add-on packages or deployment. Questions that almost have an answer are harder, and are rare here.
- It does not measure whether a written answer is correct. It measures only whether the passage was found.
