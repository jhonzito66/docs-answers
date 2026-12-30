import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { canMark, cut, type Element, excerpt, findWords, parse, placeText, sectionName, visible } from '../src/markdown.ts'

const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const files = readdirSync(new URL('corpus/fastify/', root)).filter((name) => name.endsWith('.md') && name !== 'SOURCE.md')
const markdown = (text: string) => parse(text, 'markdown')
/** The visible text of a place, as the marks show it. */
const marked = (text: string, quote: string) => {
  const from = text.indexOf(quote)
  assert.ok(from >= 0)
  const place = { from, to: from + quote.length }
  return visible(markdown(text)).flatMap((run) => cut(run, place, [])).filter((piece) => piece.inPlace).map((piece) => piece.text)
}

const shown = (text: string) => visible(markdown(text)).map((run) => run.text + (run.endsBlock ? ' ' : '')).join('').trim()

test('every visible piece of the 20 bundled documents is the stored text at its place, and only syntax is left out', () => {
  assert.equal(files.length, 20)
  for (const name of files) {
    const text = read(`corpus/fastify/${name}`)
    let at = 0
    for (const run of visible(markdown(text))) {
      assert.ok(run.from >= at, `${name}: overlap at ${run.from}`)
      assert.equal(run.text, text.slice(run.from, run.to), `${name}: ${run.from}`)
      // Only these may be missing: the sign of a note, real tags and comments, addresses, list numbers, the language of a code block.
      const hidden = text.slice(at, run.from).replace('ℹ', '').replace(/<!--[\s\S]*?-->|<\/?[a-z][^<>]*>|\]\([^)]*\)/g, '')
        .replace(/^ *\[[^\]]*\]:\s*\S*[/#:]\S*$/gm, '').replace(/(```|~~~)[^\n]*/g, '').replace(/^[\s>]*\d+\.\s/gm, '')
        .replace(/\]\[([^\]]*)\]/g, (all, label: string) => (text.toLowerCase().includes(`\n[${label.toLowerCase()}]:`) ? '' : all))
      assert.doesNotMatch(hidden, /[\p{L}\p{N}]/u, `${name}: text is missing before ${run.from}`)
      at = run.to
    }
  }
})

test('every accepted quote of the evaluation can be marked', () => {
  const questions = JSON.parse(read('evaluation/questions.json')) as { accepted: { source: string; quote: string }[] }[]
  const accepted = questions.flatMap((question) => question.accepted)
  assert.ok(accepted.length > 60)
  for (const { source, quote } of accepted) {
    const text = read(source)
    const from = text.indexOf(quote)
    assert.ok(canMark(markdown(text), { from, to: from + quote.length }), quote)
  }
})

test('a quote that crosses bold, code and a link is marked in all of them, without the syntax', () => {
  assert.deepEqual(marked('One **two** `three` and [`four`](./five.md) six.', 'two** `three` and [`four`](./five.md) s'), ['two', ' ', 'three', ' and ', 'four', ' s'])
})

test('marks in a code block, a table, after an emoji and with two equal sentences', () => {
  assert.equal(marked('```js\nconst a = 1 // one\nlet b\n```', 'a = 1 // one').join(''), 'a = 1 // one')
  assert.deepEqual(marked('| a | b |\n|---|---|\n| x `y` | z |', '| x `y` | z'), ['x ', 'y', 'z'])
  assert.equal(marked('👩‍👩‍👧 family. The limit is 5.', 'The limit is 5.').join(''), 'The limit is 5.')
  const twice = 'Same. Same.'
  assert.deepEqual(visible(markdown(twice)).flatMap((run) => cut(run, { from: 6, to: 11 }, [])).map((piece) => piece.inPlace), [false, true])
})

test('an entity is marked whole, and an escaped sign keeps its place', () => {
  assert.deepEqual(marked('a &lt;b&gt; c', 'lt;b'), ['<', 'b'])
  assert.equal(marked('snake\\_case here', '_case').join(''), '_case')
})

test('a place with only syntax cannot be marked', () => {
  const text = 'See [the page](https://example.com/secret).\n\n<!-- hidden -->\n\nEnd.'
  for (const quote of ['https://example.com/secret', '<!-- hidden -->']) {
    const from = text.indexOf(quote)
    assert.equal(canMark(markdown(text), { from, to: from + quote.length }), false)
  }
  assert.equal(canMark(markdown('One.   Two.'), { from: 4, to: 7 }), false, 'only spaces')
})

test('HTML gives only its text, and an image only its description', () => {
  const text = '<script>alert(1)</script>\n\nA <img src=x onerror=alert(2)> ![photo](https://example.com/x.png) <b>bold</b>'
  const shown = visible(markdown(text)).map((run) => run.text).join('')
  assert.doesNotMatch(shown, /[<>]|onerror|example\.com/)
  assert.match(shown, /photo.*bold/s)
})

test('a note keeps the places of its label and its text', () => {
  assert.equal(shown('> 2024-12-30 50% Note: read'), '2024-12-30 50% Note: read')
  const text = '> ℹ️ Note:\n> Only once.'
  const [note] = markdown(text)
  assert.equal(note?.tag, 'note')
  assert.deepEqual(visible([note!]).map((run) => text.slice(run.from, run.to) === run.text), visible([note!]).map(() => true))
})

test('plain text stays as it is', () => {
  const text = '# not a heading\n\n**not bold** <b>'
  assert.deepEqual(visible(parse(text, 'text')).map((run) => run.text), [text])
})

test('hostile texts of 200 KB do not hang the page or overflow the stack', { timeout: 60_000 }, () => {
  for (const [name, text] of Object.entries({
    quotes: '>'.repeat(200_000), stars: '*a '.repeat(66_000), brackets: '['.repeat(200_000), tags: `<div>\n${'<'.repeat(199_000)}`,
    comments: `\`\`\`js\n${'/*'.repeat(99_000)}\n\`\`\``, lists: Array.from({ length: 600 }, (_, i) => `${' '.repeat(i)}- a`).join('\n'), line: 'word '.repeat(40_000),
    numbers: '1. '.repeat(66_000), openComments: `<div>\n${'<!--'.repeat(49_000)}`, attributes: `<div>\n${'<a b="'.repeat(33_000)}`,
  })) {
    const started = performance.now()
    visible(markdown(text))
    const ms = performance.now() - started
    assert.ok(ms < 5_000, `${name}: ${Math.round(ms)} ms`)
  }
})

test('words of the question are found in other forms, not in headings and not the common ones', () => {
  const text = '## Timeout\n\nThe **timeouts** of the `handlerTimeout` stop.'
  assert.deepEqual(findWords(markdown(text), 'what is the timeout?', { from: 0, to: text.length }).map(({ from, to }) => text.slice(from, to)), ['timeouts'])
})

const excerptOf = (text: string, passage: string, question: string) => {
  const from = text.indexOf(passage)
  return excerpt(markdown(text), { from, to: from + passage.length }, question)
}
const joined = (pieces: { text: string }[]) => pieces.map((piece) => piece.text).join('')

test('an excerpt shows the part that matches, with its words, and says that something is left out', () => {
  const text = `### Title\n\n${'Nothing to see here. '.repeat(30)}The upload **limit** is \`5\` MB. ${'More text follows here. '.repeat(30)}`
  const pieces = excerptOf(text, text, 'What is the upload limit?')
  assert.match(joined(pieces), /^… The upload limit is 5 MB\. .* (More|text|follows|here\.) …$/)
  assert.ok(joined(pieces).length < 240)
  assert.deepEqual(pieces.filter((piece) => piece.isWord).map((piece) => piece.text), ['upload', 'limit'])
  assert.equal(joined(excerptOf('Short text.', 'Short text.', 'nothing')).trim(), 'Short text.')
})

test('an excerpt ends after a whole word and has no empty mark', () => {
  for (let before = 200; before < 225; before++) {
    const text = `${'a '.repeat(before / 2)}${before % 2 ? 'b' : ''} **timeout** end of it all`
    const pieces = excerptOf(text, text, 'timeout')
    assert.ok(pieces.every((piece) => piece.text !== ''))
    assert.ok(pieces.filter((piece) => piece.isWord).every((piece) => piece.text === 'timeout'))
    assert.match(joined(pieces), /(^|\s)(a|b|timeout|end|of|it|all)\s*…?$/)
  }
})

test('a passage from the middle of a code block keeps code as code, and the text after it as text', () => {
  const text = '```js\nconst first = ["user"]\n\nconst limit = a *b* c\n```\n\nThe **limit** is here.\n\n```js\nmore()\n```'
  const pieces = excerptOf(text, text.slice(text.indexOf('const limit')), 'limit')
  assert.equal(joined(pieces).trim().replace(/\s+/g, ' '), 'const limit = a *b* c The limit is here. more()')
  assert.deepEqual(pieces.filter((piece) => piece.isWord).map((piece) => piece.isCode), [true, false])
})

test('the words of a quote come from the whole document', () => {
  const text = '```js\n["user"] // */* is\n```\n\nThe **limit**\nis `5`.'
  const place = (quote: string) => ({ from: text.indexOf(quote), to: text.indexOf(quote) + quote.length })
  assert.equal(placeText(markdown(text), place('["user"] // */* is')), '["user"] // */* is')
  assert.equal(placeText(markdown(text), place('The **limit**\nis `5`.')), 'The limit is 5.')
})

test('an empty cell keeps its place, with and without outer pipes', () => {
  const cells = (row: string) => {
    const table = markdown(`| A | B | C |\n|---|---|---|\n${row}`)[0]!
    return (table.children[1] as Element).children.map((cell) => visible([cell]).map((run) => run.text).join(''))
  }
  assert.deepEqual(cells('| Uploads |  | 500 MB |'), ['Uploads', '', '500 MB'])
  assert.deepEqual(cells('| | | 500 MB |'), ['', '', '500 MB'])
  assert.deepEqual(cells('Uploads || 500 MB'), ['Uploads', '', '500 MB'])
  assert.deepEqual(cells('| a | b | c |'), ['a', 'b', 'c'])
})

test('text that only looks like a link, a task, a tag or a comment is shown', () => {
  assert.equal(shown('grid[2][7] and a[i]'), 'grid[2][7] and a[i]')
  assert.equal(shown('[Limit]: 500 (megabytes)\n\nThe [Limit] is hard.'), '[Limit]: 500 (megabytes) The [Limit] is hard.')
  assert.equal(shown('- [x] done\n- [ ] open'), '[x] done [ ] open')
  assert.equal(shown('<div class="x">\nif (a<b && c>d) <a href="x>y">k</a> <!-- c > d -->\n</div>').replace(/\s+/g, ' '), 'if (a<b && c>d) k')
  assert.equal(shown('<!-- a\nb --> after it'), 'after it')
  assert.equal(shown('See [the page][Ref] and [ref].\n\n[ref]: https://example.com/a "T"'), 'See the page and ref.')
})

test('a list keeps the number that it starts with', () => {
  assert.equal(markdown('7. seven\n8. eight')[0]!.start, 7)
})

test('a heading path is shown without its Markdown', () => {
  assert.equal(sectionName('Server > `bodyLimit` <a id="x"></a>', 'Server'), 'bodyLimit')
  assert.equal(sectionName('Setup > 1. Install', 'Guide'), '1. Install')
  assert.equal(sectionName('Server', 'Server'), '')
})

test('a line break in a paragraph does not glue two words', () => {
  const text = 'The limit is 5  \nMB per file, **or 6**\\\nGB.'
  assert.equal(placeText(markdown(text), { from: 0, to: text.length }), 'The limit is 5 MB per file, or 6 GB.')
})
