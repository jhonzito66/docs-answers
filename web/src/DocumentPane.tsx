import { type CSSProperties, memo, type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react'
import type { Document } from '../../server/src/schema.ts'
import type { Failure } from './api.ts'
import { drawBridge } from './Bridge.tsx'
import { Icon } from './Icon.tsx'
import { cut, type Element, findWords, type Node, parse, placeText, sectionName } from './markdown.ts'
import { type Place, placeName } from './statements.ts'
import { describeError } from './texts.ts'

type Props = {
  ref: Ref<HTMLElement>
  id: string
  loaded?: { id: string; document?: Document; failure?: Failure }
  place?: Place
  question: string
  position: number
  count: number
  quoteCount: number
  onStep: (by: number) => void
  onLeave: () => void
  onLibrary: () => void
  onRetry: () => void
}
type Range = { from: number; to: number }
const noWords: Range[] = []

export function DocumentPane({ ref, id, loaded, place, question, position, count, quoteCount, onStep, onLeave, onLibrary, onRetry }: Props) {
  const scroller = useRef<HTMLElement>(null)
  const band = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => scroller.current!)

  const isHere = loaded?.id === id
  const file = isHere ? loaded.document : undefined
  const failure = isHere ? loaded.failure : undefined
  const isQuote = place?.number !== undefined
  // A position is only right in the version that was read. The text is compared too: a mark must never be on other words.
  const isChanged = !!(file && place && (file.version !== place.version || file.text.slice(place.start, place.end) !== place.text))
  const range = useMemo(() => (file && place && !isChanged ? { from: place.start, to: place.end } : undefined), [file, place, isChanged])
  const isUnbroken = useMemo(() => !!file && /\S{2000}/.test(file.text), [file])
  const blocks = useMemo(() => (file ? parse(file.text, file.format) : []), [file])
  const words = useMemo(() => (range && !isQuote ? findWords(blocks, question, range) : noWords), [range, isQuote, blocks, question])
  const shown = useMemo(() => (range ? placeText(blocks, range) : ''), [blocks, range])
  const isMarked = shown !== ''

  const lastFile = useRef<Document>(undefined)
  useLayoutEffect(() => {
    const box = scroller.current!
    const isNew = lastFile.current !== file
    lastFile.current = file
    if (isNew) box.scrollTop = 0 // Before measuring: the place in the last document says nothing here.
    const found = placeBand(box, band.current!)
    if (!found) {
      if (isChanged || failure || (range && !isMarked)) box.scrollTop = 0
      return drawBridge()
    }
    const height = box.clientHeight
    const row = document.querySelector('.row[data-bridge=from]')?.getBoundingClientRect()
    // The middle of the place goes to the middle of its row, if there is room.
    const level = row?.height ? Math.max(80, Math.min(height * 0.6, (row.top + row.bottom) / 2 - box.getBoundingClientRect().top - (found.bottom - found.top) / 2)) : 90
    let target = found.top - level
    // A long passage: the part with the most words must be in view.
    const tops = [...box.querySelectorAll('.word')].map((word) => word.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop)
    const near = tops.map((top) => tops.filter((other) => other >= top && other < top + 70).length)
    const densest = tops[near.indexOf(Math.max(...near))]
    if (densest !== undefined && densest - target > height * 0.68) target = densest - height * 0.5
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
    const distance = target - box.scrollTop
    if (!isNew && Math.abs(distance) > height * 0.8) box.scrollTop = target - Math.sign(distance) * height * 0.44 // Nobody needs to see 80 KB fly by.
    box.scrollTo({ top: target, behavior: isNew || isCalm ? 'instant' : 'smooth' })
    drawBridge()
  }, [file, range, words, isChanged, isMarked, failure])

  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      placeBand(scroller.current!, band.current!)
      drawBridge()
    })
    observer.observe(page.current!)
    return () => observer.disconnect()
  }, [])

  const error = failure && describeError(failure)
  const title = place?.title ?? file?.title ?? ''
  const label = place ? `${isQuote ? `Source ${place.number}` : 'Passage'}, ${placeName(place)}${isMarked && isQuote ? `. Quote: ${shown}` : ''}` : title
  return (
    <>
      <div className="bar">
        <button type="button" className="quiet back" onClick={onLeave}><Icon name="left" />Back</button>
        <button type="button" className="quiet all" onClick={onLibrary}><Icon name="documents" />All documents</button>
        <p className="where"><b>{title}</b> <span>{place && sectionName(place.heading, place.title)}</span></p>
        {place && (
          <div className="steps">
            <span>{isQuote ? `Source ${place.number} of ${quoteCount}` : `Passage ${position + 1} of ${count}`}</span>
            <button type="button" className="round" aria-label={isQuote ? 'Previous source' : 'Previous passage'} aria-disabled={position <= 0} onClick={() => onStep(-1)}><Icon name="up" /></button>
            <button type="button" className="round" aria-label={isQuote ? 'Next source' : 'Next passage'} aria-disabled={position >= count - 1} onClick={() => onStep(1)}><Icon name="down" /></button>
          </div>
        )}
      </div>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- It scrolls, so it must take the focus: the arrow keys then work without a mouse. */}
      <section ref={scroller} className="scroll" aria-label={label || 'Document'} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Escape') onLeave() }}>
        <div ref={page} className="page">
          <div ref={band} className="band" />
          {!file && !failure && <p className="late note">Loading the document...</p>}
          {isChanged && place && (isQuote
            ? <Notice heading="This document changed after the answer">The quote may have moved or may be gone, so nothing is marked. This is the quote as it was:<Quote text={place.text} /></Notice>
            : <Notice heading="This document changed after the search">The passage may have moved or may be gone, so nothing is marked. Search again to see the new text.</Notice>)}
          {range && !isMarked && place && <Notice heading={isQuote ? 'This quote cannot be marked' : 'This passage cannot be marked'}>It is in a part of the document that is not shown, such as the address of a link:<Quote text={place.text} /></Notice>}
          {failure?.code === 'not_found'
            ? <Notice heading="This document was removed">{place ? 'The quote or passage that you opened is from before that.' : 'Another page of this app may have removed it.'}</Notice>
            : error && <Notice heading={error.heading}>{error.text}<button type="button" className="second" onClick={onRetry}>Try again</button></Notice>}
          {file && (
            <article key={`${file.id} ${file.version}`} className={isUnbroken ? 'document unbroken' : 'document'} lang="">
              {blocks.map((block, i) => {
                const isTouched = !!range && block.to > range.from && block.from < range.to
                return <Block key={i} node={block} place={isTouched ? range : undefined} isQuote={isQuote} words={isTouched ? words : noWords} />
              })}
            </article>
          )}
        </div>
      </section>
    </>
  )
}

/** Puts the band behind the lines of the open place. Returns where they are in the scrolled content. */
function placeBand(box: HTMLElement, band: HTMLElement) {
  const rects = [...box.querySelectorAll('[data-place]')].map((piece) => piece.getBoundingClientRect()).filter((rect) => rect.height)
  band.hidden = !rects.length
  if (rects.length) band.dataset.bridge = 'to'
  else delete band.dataset.bridge
  if (!rects.length) return
  const zero = box.getBoundingClientRect().top - box.scrollTop
  const top = Math.min(...rects.map((rect) => rect.top)) - zero - 7
  const bottom = Math.max(...rects.map((rect) => rect.bottom)) - zero + 7
  band.style.top = `${top}px`
  band.style.height = `${bottom - top}px`
  return { top, bottom }
}

const Notice = ({ heading, children }: { heading: string; children: ReactNode }) => (
  <div className="notice" role="alert"><Icon name="warning" /><div><h2>{heading}</h2><div>{children}</div></div></div>
)
const Quote = ({ text }: { text: string }) => <blockquote className="quote">{text}</blockquote>

type BlockProps = { node: Node; place?: Range; isQuote: boolean; words: Range[] }
/** Text only: React puts every string into the page as a text node. */
const Block = memo(function Block({ node, place, isQuote, words }: BlockProps): ReactNode {
  if ('tag' in node) return <Tagged node={node}>{node.children.map((child, i) => <Block key={i} node={child} place={place} isQuote={isQuote} words={words} />)}</Tagged>
  const pieces = !place ? node.text : cut(node, place, words).map(({ text, inPlace, isWord }, i) => {
    const content = isWord ? <b className="word">{text}</b> : text
    if (!inPlace) return <span key={i}>{content}</span>
    return isQuote ? <mark key={i} data-place>{content}</mark> : <span key={i} data-place>{content}</span>
  })
  return node.color ? <span className={node.color}>{pieces}</span> : pieces
})

function Tagged({ node, children }: { node: Element; children: ReactNode }) {
  switch (node.tag) {
    case 'pre': {
      // A drawing made of lines falls apart when it wraps, so it scrolls sideways, and must then take the focus.
      const isDrawing = /[\u2500-\u257f]/.test(node.children.map((child) => ('text' in child ? child.text : '')).join(''))
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      return <div className={isDrawing ? 'code drawing' : 'code'}>{node.language && <span>{node.language}</span>}<pre tabIndex={isDrawing ? 0 : undefined}><code>{children}</code></pre></div>
    }
    case 'plain': return <div className="plain">{children}</div>
    case 'note': return <div className="aside">{children}</div>
    case 'label': return <strong className="label">{children}</strong>
    case 'table': return <table><tbody>{children}</tbody></table>
    case 'ol': return <ol start={node.start} style={{ '--digits': String(node.start ?? 1).length } as CSSProperties}>{children}</ol>
    case 'hr': return <hr />
    case 'br': return <br />
    default: return <node.tag>{children}</node.tag>
  }
}
