export type Passage = { heading: string; start: number; end: number }
type Section = { heading: string; start: number; paragraphEnds: number[] }

/** The form in which a document is stored. PostgreSQL cannot store half an emoji, so toWellFormed replaces it first. */
export function normalizeText(text: string): string {
  return text.toWellFormed().replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

/** In characters. After a change, raise the number in INDEX_KEY (documents.ts) and measure again (evaluation/README.md). */
export const PASSAGE_LENGTH = 1000

/** Splits a normalized text. `text.slice(start, end)` is the passage; only white space between passages is left out. */
export function splitPassages(text: string, format: 'markdown' | 'text', maxLength = PASSAGE_LENGTH): Passage[] {
  const passages: Passage[] = []
  const sections = readSections(text, format)

  for (const [i, { heading, start: sectionStart, paragraphEnds }] of sections.entries()) {
    const sectionEnd = trimEnd(text, sections[i + 1]?.start ?? text.length)
    let start = skipSpace(text, sectionStart)
    while (start < sectionEnd) {
      let end = sectionEnd
      if (end - start > maxLength) {
        end = paragraphEnds.findLast((at) => at > start && at <= start + maxLength) ?? cutBlock(text, start, maxLength)
      }
      passages.push({ heading, start, end: trimEnd(text, end) })
      start = skipSpace(text, end)
    }
  }
  return passages
}

/** A section goes from one heading to the next. Plain text has no headings and no code fences, so it is one section. */
function readSections(text: string, format: 'markdown' | 'text'): Section[] {
  let section: Section = { heading: '', start: 0, paragraphEnds: [] }
  const sections = [section]
  const titles: string[] = [] // One for each heading level that is open.
  let openFence = ''
  let lineStart = 0

  for (const line of text.split('\n')) {
    // A fence can open on the line of a list item ("- ```sh"), but never closes on one.
    const [, listMark = '', fence = '', afterFence = ''] =
      (format === 'markdown' && /^[ \t]*((?:[-*+]|\d{1,9}[.)])[ \t]+)*(`{3,}|~{3,})(.*)/s.exec(line)) || []
    const [prefix = '', marks = ''] = (format === 'markdown' && /^ {0,3}(#{1,6})[ \t]/.exec(line)) || []

    if (openFence) {
      // Closed by the same character, at least as many times, with nothing after it.
      if (!listMark && fence.startsWith(openFence) && !afterFence.trim()) openFence = ''
    } else if (fence && !(fence.startsWith('`') && afterFence.includes('`'))) {
      openFence = fence
    } else if (marks) {
      titles.length = marks.length - 1
      titles.push(readTitle(line.slice(prefix.length)))
      section = { heading: titles.filter(Boolean).join(' > '), start: lineStart, paragraphEnds: [] }
      sections.push(section)
    } else if (!line.trim()) {
      section.paragraphEnds.push(lineStart - 1)
    }
    lineStart += line.length + 1
  }
  return sections
}

/** Every passage repeats its path, so without a limit (100 characters a title) one huge title could fill the memory. */
function readTitle(text: string): string {
  const [title = ''] = /^.{0,100}/su.exec(text.trim()) ?? [] // The u flag never cuts an emoji in two.
  return title.replace(/(^|[ \t]+)#+$/, '')
}

/** Where to end a passage inside a block that is too long: at a line end, then at a space, then anywhere. */
function cutBlock(text: string, start: number, maxLength: number): number {
  const window = text.slice(start, start + maxLength + 1)
  const lineEnd = window.lastIndexOf('\n')
  if (lineEnd > 0) return start + lineEnd
  const space = window.lastIndexOf(' ')
  if (space > 0) return start + space
  const end = start + maxLength
  // shortcut: keeps the two halves of an emoji together, but can part a letter from its accent mark. Intl.Segmenter would not.
  return text.codePointAt(end - 1)! > 0xffff ? end - 1 : end
}

function skipSpace(text: string, from: number): number {
  const spaces = text.slice(from).search(/\S/)
  return spaces < 0 ? text.length : from + spaces
}

function trimEnd(text: string, end: number): number {
  return text.slice(0, end).trimEnd().length
}
