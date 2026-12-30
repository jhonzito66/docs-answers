import { GFM, parser } from '@lezer/markdown'

// Reads Markdown for its structure and keeps, for every visible piece, its place in the stored text. Quotes are places in that
// text, so nothing here may lose or shift a position. The result is only ever shown as text nodes: there is no HTML anywhere.

/** A visible piece. `text` is the stored text from `from` to `to`, except for an entity such as `&lt;`. */
export type Run = { from: number; to: number; text: string; color?: Color }
export type Element = { tag: Tag; from: number; to: number; children: Node[]; start?: number; language?: string }
export type Node = Run | Element
type Tag = 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'ul' | 'ol' | 'li' | 'blockquote' | 'pre' | 'table' | 'tr' | 'th' | 'td' | 'hr' | 'br'
  | 'em' | 'strong' | 'code' | 's' | 'plain' | 'note' | 'label'
type Color = 'comment' | 'string' | 'key' | 'digits'
type Range = { from: number; to: number }
type Syntax = NonNullable<ReturnType<typeof markdown.parse>['topNode']>

const markdown = parser.configure(GFM)
const syntax = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'LinkMark', 'LinkTitle', 'LinkLabel', 'LinkReference', 'ListMark', 'QuoteMark', 'CodeInfo',
  'TableDelimiter', 'StrikethroughMark', 'TaskMarker', 'HTMLTag', 'Comment', 'CommentBlock', 'ProcessingInstruction', 'ProcessingInstructionBlock'])
const inlineTags: Record<string, Tag> = { Emphasis: 'em', StrongEmphasis: 'strong', InlineCode: 'code', Strikethrough: 's' }
const entities: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&nbsp;': '\u00a0' }
/** A hostile text can nest a hundred thousand quotes. Deeper than this it is shown as it is written. */
const deepest = 24

function childrenOf(node: Syntax): Syntax[] {
  const children = []
  for (let child = node.firstChild; child; child = child.nextSibling) children.push(child)
  return children
}

export function parse(text: string, format: 'markdown' | 'text'): Element[] {
  const run = (from: number, to: number): Run => ({ from, to, text: text.slice(from, to) })
  const element = (tag: Tag, { from, to }: Range, children: Node[]): Element => ({ tag, from, to, children })
  if (format === 'text') return [element('plain', { from: 0, to: text.length }, [run(0, text.length)])]

  function inline(node: Syntax, depth: number): Node[] {
    if (depth > deepest) return [run(node.from, node.to)]
    const found: Node[] = []
    let at = node.from
    for (const child of childrenOf(node)) {
      if (child.from > at) found.push(run(at, child.from))
      at = child.to
      const { name, from, to } = child
      const isAddress = name === 'URL' && /^(Link|Image)$/.test(node.name) && /\]\(\s*<?$/.test(text.slice(node.from, from))
      if (syntax.has(name) || isAddress) continue
      const tag = inlineTags[name]
      if (tag) found.push(element(tag, child, inline(child, depth + 1)))
      else if (name === 'Escape') found.push(run(from + 1, to))
      else if (name === 'Entity') found.push({ from, to, text: entities[text.slice(from, to)] ?? text.slice(from, to) })
      else if (name === 'HardBreak') found.push(element('br', child, []))
      else found.push(...inline(child, depth + 1))
    }
    if (node.to > at) found.push(run(at, node.to))
    return found
  }

  function block(node: Syntax, depth: number): Element[] {
    const { name } = node
    if (syntax.has(name)) return []
    if (depth > deepest) return [element('p', node, [run(node.from, node.to)])]
    const blocks = () => childrenOf(node).flatMap((child) => block(child, depth + 1))
    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name)
    if (heading) return [element(`h${heading[1]}` as Tag, node, inline(node, depth))]
    switch (name) {
      case 'BulletList': return [element('ul', node, blocks())]
      case 'OrderedList': return [{ ...element('ol', node, blocks()), start: parseInt(text.slice(node.from, node.from + 9)) }]
      case 'ListItem': return [element('li', node, blocks())]
      case 'Blockquote': return [quoteOrNote(element('blockquote', node, blocks()))]
      case 'HorizontalRule': return [element('hr', node, [])]
      case 'Table': return [element('table', node, childrenOf(node).filter((row) => row.name !== 'TableDelimiter').map((row) =>
        element('tr', row, childrenOf(row).filter((cell) => cell.name === 'TableCell').map((cell) =>
          element(row.name === 'TableHeader' ? 'th' : 'td', cell, inline(cell, depth))))))]
      case 'FencedCode':
      case 'CodeBlock': {
        const info = childrenOf(node).find((child) => child.name === 'CodeInfo')
        const language = info && text.slice(info.from, info.to).split(/\s/)[0]
        const lines = childrenOf(node).filter((child) => child.name === 'CodeText').flatMap(({ from, to }) => color(run(from, to), language))
        return [{ ...element('pre', node, lines), language }]
      }
      case 'HTMLBlock': {
        const found: Node[] = []
        let at = node.from
        const add = (to: number) => { if (text.slice(at, to).trim()) found.push(run(at, to)) }
        for (const tag of text.slice(node.from, node.to).matchAll(/<[^<>]*>/g)) {
          add(node.from + tag.index)
          at = node.from + tag.index + tag[0].length
        }
        add(node.to)
        return found.length ? [element('p', node, found)] : []
      }
      default: return [element('p', node, inline(node, depth))]
    }
  }
  return childrenOf(markdown.parse(text).topNode).flatMap((node) => block(node, 0))
}

/** "> ℹ️ Note:" is how the bundled pages write a note. The word becomes a label; the sign before it ("ℹ" counts as a letter) is left out. */
function quoteOrNote(quote: Element): Element {
  const paragraph = quote.children[0] as Element | undefined
  const first = paragraph?.children?.[0] as Run | undefined
  const [all, sign = '', word = ''] = (first?.text && /^((?:ℹ|[^\p{L}\n])*)((?:Note|Warning|Tip|Important):?)(?=\s)/u.exec(first.text)) || []
  if (!all || !paragraph || !first) return quote
  const start = first.from + sign.length
  const end = start + word.length
  const label: Element = { tag: 'label', from: start, to: end, children: [{ from: start, to: end, text: word }] }
  const rest = { ...first, from: end, text: first.text.slice(all.length) }
  return { ...quote, tag: 'note', children: [{ ...paragraph, children: [label, rest, ...paragraph.children.slice(1)] }, ...quote.children.slice(1)] }
}

const token = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|return|async|await|import|from|export|default|new|if|else|for|of|in|throw|try|catch|class|extends|type|interface|declare|typeof|this|null|undefined|true|false)\b|\b(\d[\d_.]*)\b/g
const colors: Color[] = ['comment', 'string', 'key', 'digits']

function color(code: Run, language = ''): Run[] {
  // A long block of unclosed comments would take the expression minutes.
  if (code.text.length > 20_000 || !/^(js|jsx|mjs|cjs|ts|tsx|javascript|typescript|json)$/i.test(language)) return [code]
  const found: Run[] = []
  let at = 0
  const add = (to: number, color?: Color) => {
    if (to > at) found.push({ from: code.from + at, to: code.from + to, text: code.text.slice(at, to), color })
    at = to
  }
  for (const match of code.text.matchAll(token)) {
    add(match.index)
    add(match.index + match[0].length, colors[match.slice(1).findIndex((group) => group !== undefined)])
  }
  add(code.text.length)
  return found
}

export type Piece = { text: string; inPlace: boolean; isWord: boolean }

/** Cuts a run where the open place and the words of the question start and end. An entity is never cut. */
export function cut(run: Run, place: Range | undefined, words: Range[]): Piece[] {
  const isWhole = run.text.length !== run.to - run.from
  const near = words.filter(({ from, to }) => to > run.from && from < run.to)
  const edges = isWhole ? [] : [...(place ? [place] : []), ...near].flatMap(({ from, to }) => [from, to]).filter((at) => at > run.from && at < run.to)
  const ends = [...new Set([...edges, run.to])].sort((a, b) => a - b)
  let from = run.from
  return ends.map((to) => {
    const touches = (range: Range) => range.from < to && range.to > from
    const piece = {
      text: isWhole ? run.text : run.text.slice(from - run.from, to - run.from),
      inPlace: !!place && touches(place),
      isWord: near.some(touches),
    }
    from = to
    return piece
  })
}

type Visible = Run & { isCode: boolean; isHeading: boolean; endsBlock: boolean }

/** All runs of a tree in order. */
export function visible(nodes: Node[], parent: Partial<Visible> = {}): Visible[] {
  return nodes.flatMap((node) => {
    if (!('tag' in node)) return [{ isCode: false, isHeading: false, endsBlock: false, ...parent, ...node }]
    const inside = visible(node.children, {
      isCode: parent.isCode || node.tag === 'code' || node.tag === 'pre', isHeading: parent.isHeading || /^h\d$/.test(node.tag),
    })
    const last = inside.at(-1)
    if (last && !['em', 'strong', 'code', 's'].includes(node.tag)) last.endsBlock = true
    return inside
  })
}

/** False if the whole place is syntax, such as the address of a link. Then there is nothing to mark. */
export const canMark = (nodes: Node[], place: Range) =>
  visible(nodes).some((run) => cut(run, place, []).some((piece) => piece.inPlace && piece.text.trim()))

const common = new Set(('a about after an and are as at be by can do does for from has have how i if in is it its my not of on or should so than that the then there this to was what when ' +
  'where which who why will with you your').split(' '))
const word = /[\p{L}\p{N}_]+/gu
/** shortcut: a simple English stem, only for marking. PostgreSQL has better rules, so a found word can stay unmarked. */
function stem(text: string) {
  const lower = text.toLowerCase()
  const ending = ['ations', 'ation', 'ing', 'ies', 'ied', 'es', 'ed', 's', 'e', 'y'].find((end) => lower.endsWith(end) && lower.length - end.length > 2)
  return ending ? lower.slice(0, -ending.length) : lower
}

/** The words of the question in the visible text between two places. */
export function findWords(nodes: Node[], question: string, within: Range): Range[] {
  const wanted = new Set([...question.matchAll(word)].map(([text]) => text.toLowerCase()).filter((text) => !common.has(text)).map(stem))
  return visible(nodes).filter((run) => !run.isHeading && run.to > within.from && run.from < within.to && run.text.length === run.to - run.from)
    .flatMap((run) => [...run.text.matchAll(word)].filter(([text]) => wanted.has(stem(text)))
      .map((match) => ({ from: run.from + match.index, to: run.from + match.index + match[0].length })))
}

export type FlatPiece = { text: string; isCode: boolean; isWord: boolean }
const plain = (text: string): FlatPiece => ({ text, isCode: false, isWord: false })

/** A quote in one line, without the syntax. A quote that is only syntax stays as it is written. */
export function flatQuote(quote: string): FlatPiece[] {
  const runs = visible(parse(quote, 'markdown'))
  if (!runs.some((run) => run.text.trim())) return [plain(quote)]
  return runs.flatMap((run) => [{ text: run.text, isCode: run.isCode, isWord: false }, ...(run.endsBlock ? [plain(' ')] : [])])
}

/** About `length` characters of a passage, from the last place that still shows the most words of the question. */
export function excerpt(passage: string, format: 'markdown' | 'text', question: string, length = 220): FlatPiece[] {
  const tree = parse(passage, format)
  const words = findWords(tree, question, { from: 0, to: passage.length })
  const runs = visible(tree).filter((run) => !run.isHeading)
  if (!runs.length) return flatQuote(passage)
  const starts = runs.flatMap((run, i) => [
    ...(i === 0 || runs[i - 1]!.endsBlock ? [run.from] : []),
    ...(run.isCode ? [] : [...run.text.matchAll(/[.!?]\s+(?=\S)/g)].map((match) => run.from + match.index + match[0].length)),
  ])
  const first = starts[0] ?? 0
  let start = first
  let best = 1
  for (const at of starts) {
    const inside = words.filter(({ from, to }) => from >= at && to <= at + length)
    const score = 3 * new Set(inside.map(({ from, to }) => stem(passage.slice(from, to)))).size + Math.min(inside.length, 6) / 2
    if (score >= best) [start, best] = [at, score]
  }

  const pieces = start > first ? [plain('… ')] : []
  let left = length
  for (const run of runs) {
    for (const { text, inPlace, isWord } of cut(run, { from: start, to: passage.length }, words)) {
      if (!inPlace) continue
      const flat = text.replace(/\s+/g, ' ')
      if (flat.length <= left) {
        pieces.push({ text: flat, isCode: run.isCode, isWord })
        left -= flat.length
      } else {
        const short = flat.slice(0, left).replace(/\s\S*$/, '').replace(/[\uD800-\uDBFF]$/, '')
        return [...pieces, { text: short, isCode: run.isCode, isWord }, plain(' …')]
      }
    }
    if (run.endsBlock) pieces.push(plain(' '))
  }
  return pieces
}

/** The last heading of a path such as "Server > `bodyLimit`", as it is shown. Empty if that is the title of the document. */
export function sectionName(heading: string, title: string): string {
  const last = heading.split(' > ').at(-1)!
  return heading === title ? '' : visible(parse(`# ${last}`, 'markdown')).map((run) => run.text).join('').trim()
}
