# ADR 1: A quote is a slice of the stored text

## Context

A source helps only if it is real. A model can invent a quote, change a word in it, or name the wrong place. The Claude API has a citations
feature: it returns each quote with a pointer to its place. But the promise "this is in your document" is made by this app, so this app must
be able to prove it.

## Decision

The model only points. [`checkAnswer`](../../server/src/citations.ts) finds the place and shows its own copy.

1. **Every passage has a place.** It is a start and an end in the stored text. Tests compare the slice with the passage for
   [every bundled document and 3,000 generated texts](../../server/test/unit/passages.test.ts "AC4 holds for every bundled document"), and
   [in the database](../../server/test/db/documents.test.ts).
2. **The quote must be in the passage that the API names**, character by character. Only spaces at its ends do not count. If not, the citation
   [is dropped](../../server/test/unit/citations.test.ts "a false quote, an unknown passage and a quote of another passage are dropped").
3. **The position from the API is only a hint.** It chooses between [equal quotes in one passage](../../server/test/unit/citations.test.ts "of a repeated quote, the place that the API names is taken, however it counts an emoji").
   A wrong position [never gives a wrong text](../../server/test/unit/citations.test.ts "a wrong place never moves a quote to a wrong text").
4. **The quote is cut from the document**, which is read again after the call. A [test](../../server/test/unit/citations.test.ts "the quote comes from the stored document, not from the model or the passage") gives the
   document another text than the passage, and the result has the text of the document.
5. **The version must be the same.** If a cited document was replaced or removed during the call, the whole answer
   [is refused](../../server/test/db/answers.test.ts "a cited document that is replaced, also by the same text, or removed during the call refuses the answer").
6. **No checked quote, no answer.** The person sees "I don't know", and the text of the model
   [is not in the response](../../server/test/db/answers.test.ts "an answer without a checked citation, or with the marker, gives 'not_found' without its text").

The API can cut its text in the middle of a sentence. The server joins the pieces and cuts again after each sentence, so each source stands with
[its own sentence](../../server/test/unit/citations.test.ts "a part is a whole sentence or line: pieces are joined, and a sentence without a source stays alone"). A sentence without a source is shown and marked.

The page compares once more. If the version or the text at that place is different, it [marks nothing](../../web/src/DocumentPane.tsx).

## Consequences

- **Real is not the same as right.** A quote can exist and not support its sentence. The app shows both, and a person must judge.
- **Good citations can be lost.** One different character is enough. How often this happens with the real API is not known: no real call has
  been made.
- **Positions belong to the stored text, not to the file.** Line ends become `\n` and a byte order mark is
  [removed](../../server/src/passages.ts). They are JavaScript string indexes, so a caller in another language may have to convert them.
- **One case stays unclear.** The API documentation does not say how its position counts an emoji. Both ways are compared, but a repeated quote after
  emoji can fit both. Then the [first place wins](../../server/src/citations.ts). The words are still right.

**Alternatives.** The model could copy quotes into JSON. That costs output tokens, and the model may change a character. Or the app could trust the
pointers of the API. The check is a few lines, and it makes the promise something that a test can break.

**Choose otherwise when** documents have no single exact text, such as PDF. Then a place needs a page and an area, not two numbers.
