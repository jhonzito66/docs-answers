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
const syntax = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'ListMark', 'QuoteMark', 'CodeInfo', 'TableDelimiter', 'StrikethroughMark',
  'HTMLTag', 'Comment', 'ProcessingInstruction'])
/** Left out only in a link that has an address: "grid[2][7]" and "[draft]" look like links to the parser. */
const linkSyntax = new Set(['LinkMark', 'LinkLabel', 'LinkTitle'])
/** Comments and tags in a block of HTML. "a<b && c>d" is no tag. The limit stops a text of 50,000 open comments from taking minutes. */
const htmlSyntax = /<!--[\s\S]{0,20000}?-->|<\?[\s\S]{0,20000}?\?>|<![a-z][^<>]*>|<\/?[a-z][\w:-]*(?:\s+[\w:@.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/gi
const inlineTags: Record<string, Tag> = { Emphasis: 'em', StrongEmphasis: 'strong', InlineCode: 'code', Strikethrough: 's' }
const entities: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&nbsp;': '\u00a0' }
/** A hostile text can nest a hundred thousand quotes. Deeper than this it is shown as it is written. */
const deepest = 24
/** A hundred list or quote signs in one line. The parser would need many seconds, so the document is shown as plain text. */
const absurd = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])[ \t])){100}/m

function childrenOf(node: Syntax): Syntax[] {
  const children = []
  for (let child = node.firstChild; child; child = child.nextSibling) children.push(child)
  return children
}

export function parse(text: string, format: 'markdown' | 'text'): Element[] {
  const run = (from: number, to: number): Run => ({ from, to, text: text.slice(from, to) })
  const element = (tag: Tag, { from, to }: Range, children: Node[]): Element => ({ tag, from, to, children })
  if (format === 'text' || absurd.test(text)) return [element('plain', { from: 0, to: text.length }, [run(0, text.length)])]

  const top = markdown.parse(text).topNode
  const labelOf = (node: Syntax) => {
    const [first, second] = node.getChildren('LinkMark')
    const label = node.getChild('LinkLabel')
    const written = label && label.to - label.from > 2 ? text.slice(label.from + 1, label.to - 1) : text.slice(first?.to, second?.from)
    return written.trim().replace(/\s+/g, ' ').toLowerCase()
  }
  const addresses = new Set<string>()
  const used = new Set<string>()
  top.cursor().iterate(({ name, node }) => {
    if (name === 'LinkReference') {
      const url = node.getChild('URL')
      // "[Limit]: 500 (megabytes)" has the form of an address, and is none.
      if (url && /[/#:]|\.[a-z]/i.test(text.slice(url.from, url.to))) addresses.add(labelOf(node))
    } else if ((name === 'Link' || name === 'Image') && !node.getChild('URL')) used.add(labelOf(node))
  })

  function inline(node: Syntax, depth: number): Node[] {
    if (depth > deepest) return [run(node.from, node.to)]
    const found: Node[] = []
    let at = node.from
    const hasAddress = !!node.getChild('URL') || (/^(Link|Image)$/.test(node.name) && addresses.has(labelOf(node)))
    for (const child of childrenOf(node)) {
      if (child.from > at) found.push(run(at, child.from))
      at = child.to
      const { name, from, to } = child
      const isAddress = name === 'URL' && /^(Link|Image)$/.test(node.name) && /\]\(\s*<?$/.test(text.slice(node.from, from))
      if (syntax.has(name) || isAddress || (hasAddress && linkSyntax.has(name))) continue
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
      case 'Table': return [element('table', node, childrenOf(node).filter((row) => row.name !== 'TableDelimiter').map((row) => {
        // The parser has no node for an empty cell. Without one, the values after it would stand under the wrong heading.
        const cells = childrenOf(row).flatMap((child, i, all): (Range & { node?: Syntax })[] => {
          if (child.name === 'TableCell') return [{ from: child.from, to: child.to, node: child }]
          return i > 0 && all[i - 1]!.name === 'TableDelimiter' ? [{ from: all[i - 1]!.to, to: child.from }] : []
        })
        return element('tr', row, cells.map((cell) => element(row.name === 'TableHeader' ? 'th' : 'td', cell, cell.node ? inline(cell.node, depth) : [])))
      }))]
      case 'FencedCode':
      case 'CodeBlock': {
        const info = childrenOf(node).find((child) => child.name === 'CodeInfo')
        const language = info && text.slice(info.from, info.to)
        const lines = childrenOf(node).filter((child) => child.name === 'CodeText').flatMap(({ from, to }) => color(run(from, to), language))
        return [{ ...element('pre', node, lines), language }]
      }
      case 'LinkReference': return addresses.has(labelOf(node)) && used.has(labelOf(node)) ? [] : [element('p', node, [run(node.from, node.to)])]
      case 'CommentBlock':
      case 'ProcessingInstructionBlock':
      case 'HTMLBlock': {
        const found: Node[] = []
        let at = node.from
        const add = (to: number) => { if (text.slice(at, to).trim()) found.push(run(at, to)) }
        for (const tag of text.slice(node.from, node.to).matchAll(htmlSyntax)) {
          add(node.from + tag.index)
          at = node.from + tag.index + tag[0].length
        }
        add(node.to)
        return found.length ? [element('p', node, found)] : []
      }
      default: return [element('p', node, inline(node, depth))]
    }
  }
  return childrenOf(top).flatMap((node) => block(node, 0))
}

/** "> ℹ️ Note:" is how the bundled pages write a note. The word becomes a label; the sign before it ("ℹ" counts as a letter) is left out. */
function quoteOrNote(quote: Element): Element {
  const paragraph = quote.children[0] as Element | undefined
  const first = paragraph?.children?.[0] as Run | undefined
  const [all, sign = '', word = ''] = (first?.text && /^((?:ℹ|[^\p{L}\p{N}\n])*)((?:Note|Warning|Tip|Important):?)(?=\s)/u.exec(first.text)) || []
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
  if (code.text.length > 20_000 || !/^(js|jsx|mjs|cjs|ts|tsx|javascript|typescript|json)(\s|$)/i.test(language)) return [code]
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
  return nodes.flatMap((node, i) => {
    const next = nodes[i + 1]
    const endsLine = !!next && 'tag' in next && next.tag === 'br'
    if (!('tag' in node)) return [{ isCode: false, isHeading: false, ...parent, endsBlock: endsLine, ...node }]
    const inside = visible(node.children, {
      isCode: parent.isCode || node.tag === 'code' || node.tag === 'pre', isHeading: parent.isHeading || /^h\d$/.test(node.tag),
    })
    const last = inside.at(-1)
    if (last && (endsLine || !['em', 'strong', 'code', 's'].includes(node.tag))) last.endsBlock = true
    return inside
  })
}

/** False if the whole place is syntax, such as the address of a link. Then there is nothing to mark. */
export const canMark = (nodes: Node[], place: Range) => placeText(nodes, place) !== ''

const touching = (nodes: Node[], { from, to }: Range) => nodes.filter((node) => node.to > from && node.from < to)

/** The visible text of a place, in one line. */
export const placeText = (nodes: Node[], place: Range) => visible(touching(nodes, place))
  .flatMap((run) => [...cut(run, place, []).filter((piece) => piece.inPlace).map((piece) => piece.text), run.endsBlock ? ' ' : '']).join('').replace(/\s+/g, ' ').trim()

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
export function findWords(nodes: Node[], question: string, within: Range): (Range & { text: string })[] {
  const wanted = new Set([...question.matchAll(word)].map(([text]) => text.toLowerCase()).filter((text) => !common.has(text)).map(stem))
  return visible(nodes).filter((run) => !run.isHeading && run.to > within.from && run.from < within.to && run.text.length === run.to - run.from)
    .flatMap((run) => [...run.text.matchAll(word)].filter(([text]) => wanted.has(stem(text)))
      .map((match) => ({ text: match[0], from: run.from + match.index, to: run.from + match.index + match[0].length })))
}

export type FlatPiece = { text: string; isCode: boolean; isWord: boolean }
const plain = (text: string): FlatPiece => ({ text, isCode: false, isWord: false })

/** About `length` characters of a passage, from the last place that still shows the most words of the question. `nodes` is the whole document. */
export function excerpt(nodes: Node[], place: Range, question: string, length = 220): FlatPiece[] {
  const near = touching(nodes, place)
  const words = findWords(near, question, place)
  const all = visible(near).filter((run) => run.to > place.from && run.from < place.to)
  const runs = all.some((run) => !run.isHeading) ? all.filter((run) => !run.isHeading) : all
  const starts = runs.flatMap((run, i) => [
    ...(i === 0 || runs[i - 1]!.endsBlock ? [Math.max(run.from, place.from)] : []),
    ...(run.isCode ? [] : [...run.text.matchAll(/[.!?]\s+(?=\S)/g)].map((match) => run.from + match.index + match[0].length)),
  ]).filter((at) => at >= place.from && at < place.to)
  const first = starts[0] ?? place.from
  let start = first
  let best = 1
  for (const at of starts) {
    const inside = words.filter(({ from, to }) => from >= at && to <= at + length)
    const score = 3 * new Set(inside.map(({ text }) => stem(text))).size + Math.min(inside.length, 6) / 2
    if (score >= best) [start, best] = [at, score]
  }

  const pieces = start > first ? [plain('… ')] : []
  let left = length
  for (const run of runs) {
    for (const { text, inPlace, isWord } of cut(run, { from: start, to: place.to }, words)) {
      if (!inPlace) continue
      const flat = text.replace(/\s+/g, ' ')
      if (flat.length <= left) {
        pieces.push({ text: flat, isCode: run.isCode, isWord })
        left -= flat.length
        continue
      }
      const whole = /^.*(?=\s)/.exec(flat.slice(0, left + 1))?.[0] ?? ''
      const short = whole || left < length ? whole : flat.slice(0, left).replace(/[\uD800-\uDBFF]$/, '') // One endless word.
      return [...pieces, ...(short ? [{ text: short, isCode: run.isCode, isWord }] : []), plain(' …')]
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
