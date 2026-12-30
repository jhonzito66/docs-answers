# ADR 3: Full text search stays the default

## Context

The app has three searches: PostgreSQL full text, vector search with a small local model, and a hybrid of both. It is easy to choose the one
that sounds best, or to look at numbers first and then find a reason. So the rule came first.

## Decision

The rule was in the [approved spec](../../specs/01-mvp/spec.md#evaluation), before any search code existed:

- Start with full text, the simplest.
- Another search replaces it only if it wins clearly on the held-out questions: p < 0.05 in an exact two-sided sign test. The test counts only the
  questions where one of the two has a right passage in the first five and the other does not.

The settings were fixed with 20 other questions. Then the 40 held-out questions ran once
([result file](../../evaluation/results/search-held-out.json)):

| Search | Found in the first five | Same words as the document | Other words |
|---|---|---|---|
| Full text | 19 of 40 | 19 of 24 | 0 of 16 |
| Vector | 25 of 40 | 22 of 24 | 3 of 16 |
| Hybrid | 23 of 40 | 22 of 24 | 1 of 16 |

Vector against full text has 7 wins and 1 loss, p = 0.070. Hybrid against full text has 5 and 1, p = 0.219. Neither is under 0.05, so **full text
[stays the default](../../server/src/search.ts)**. Each request can choose another search. The owner saw these numbers and agreed.

## How to read this

- **It does not show that full text is as good.** Vector search found 6 more questions. One loss fewer would have changed the decision.
- **The [practice questions](../../evaluation/results/search-practice.json) point the same way:** 6 of 20 for full text, 11 for vector. The rule does not count them.
- **40 questions are few.** The 95% intervals are 33% to 63% for full text and 47% to 76% for vector. A test this small can miss a real difference.
- **No person checked the questions or their labels.** One AI agent wrote them and another checked them. The plan said that the owner would read them; he
  decided not to.
- It is one set of documents, the Fastify reference, in English.

The [evaluation page](../../evaluation/README.md) has all numbers, three misses with their reasons, and the commands to repeat the run.

## Consequences

- **The default is weak when a person uses other words than the document.** It found none of those 16 questions. In `passages` mode, the page
  warns about this after a search and offers "Search by meaning", which is the vector search.
- **Full text can say "nothing found".** Vector search [always finds something](../../server/test/db/search.test.ts "nothing to find is an empty list, not an error"), also when nothing fits.
- **The simple default saves little.** A full text question does not use the search model, but the app still loads the model and makes a vector
  for each passage, because the other searches stay available.
- **The rule protects against a lucky result, and it has a price:** the search with the better numbers is not the default.

**Alternative.** Take the highest number. With these results that is vector search, and it may well be the better choice. But choosing a new rule after seeing
the numbers would make the held-out questions worthless.

**Choose otherwise when** a new and larger set of questions, checked by a person and better written by real users, gives a clear win under the same
rule. The 40 questions here cannot be used again to choose a setting, because their results are known.
