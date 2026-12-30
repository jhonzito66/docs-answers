import { type FocusEventHandler, memo, type PointerEventHandler, type Ref, useRef } from 'react'
import type { DocumentSummary, Meta } from '../../server/src/schema.ts'
import type { Result } from './App.tsx'
import { Icon } from './Icon.tsx'
import { excerpt, type FlatPiece, flatQuote, sectionName } from './markdown.ts'
import { type Place, type Statement } from './statements.ts'
import { describeError, notFound } from './texts.ts'

type Props = {
  result: Result
  statements: Statement[]
  passages: Place[]
  documents?: DocumentSummary[]
  meta: Meta
  heading: Ref<HTMLHeadingElement>
  isNarrow: boolean
  active?: Place
  canHover: () => boolean
  onShow: (place: Place) => void
  onOpen: (place: Place) => void
  onAgain: () => void
  onMeaning: () => void
}

const isWords = (result: Result) => result.mode === 'full_text'

function headingOf({ step, answer, ...result }: Result, isClosest: boolean): [heading: string, text?: string] {
  if (step === 'searching') return ['Searching your documents']
  if (step === 'writing') return ['Writing an answer', 'Claude reads these passages. This can take up to a minute. The question may be paid for even if you close this page.']
  if (answer?.status === 'answered') return ['Answer', 'Every numbered quote is in the document. Check that it supports the statement.']
  if (answer?.reason) return [...notFound[answer.reason]]
  const heading = isClosest ? 'Closest passages' : 'Best passages'
  if (result.failure) return [heading]
  return [heading, `No answer was written. This copy runs without a model. ${isClosest ? 'These passages are the closest, but they may not fit.' : 'These passages match best.'}`]
}

export function AnswerView(props: Props) {
  const { result, statements, passages, meta, heading, onAgain, onMeaning } = props
  const { step, answer, failure } = result
  const error = failure && describeError(failure, meta.limits)
  const [title, text] = headingOf(result, !isWords(result))
  const isUnknown = !!answer?.reason
  return (
    <>
      {error && (
        <div className="notice" role="alert">
          <Icon name="warning" />
          <div>
            <h2 ref={heading} tabIndex={-1}>{error.heading}</h2>
            <p>{error.text}{passages.length > 0 && ' The passages below are complete.'}</p>
            {error.again && <button type="button" className="second" onClick={onAgain}>Ask again</button>}
          </div>
        </div>
      )}
      {(!error || passages.length > 0) && (
        <div className={isUnknown ? 'head unknown' : 'head'}>
          <h2 ref={error ? undefined : heading} tabIndex={-1}>{title}</h2>
          {text && <p>{text}</p>}
          {step !== 'done' && <div className="progress" />}
          {answer?.reason === 'no_match' && isWords(result) && <button type="button" className="second" onClick={onMeaning}>Search by meaning</button>}
        </div>
      )}
      {statements.length > 0 && <Statements {...props} />}
      {passages.length > 0 && (answer?.status === 'answered'
        ? <details className="read"><summary>The passages that Claude read ({passages.length})</summary><PassageList {...props} /></details>
        : <>{isUnknown && <h3 className="sub">The passages that Claude read</h3>}<PassageList {...props} /></>)}
      {answer?.status === 'passages_only' && (
        <div className="hint">
          <h3>Not what you need?</h3>
          {isWords(result) ? (
            <>
              <p>This search looks for the words of your question. If the document says it in other words, it can miss the right passage.</p>
              <button type="button" className="second" onClick={onMeaning}>Search by meaning</button>
            </>
          ) : <p>No search finds everything. Ask again with words that the document uses, or open a document and read it.</p>}
        </div>
      )}
    </>
  )
}

/** A mouse that only crosses a row must not move the document. */
function useHover({ canHover, onShow }: Props) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  return (place: Place | undefined): { onPointerEnter: PointerEventHandler; onPointerLeave: PointerEventHandler } => ({
    onPointerEnter: (event) => {
      if (place && event.pointerType === 'mouse') timer.current = setTimeout(() => { if (canHover()) onShow(place) }, 130)
    },
    onPointerLeave: () => clearTimeout(timer.current),
  })
}

function sourceProps({ active, onShow, onOpen }: Props, place: Place) {
  const onFocus: FocusEventHandler = () => onShow(place)
  return { type: 'button' as const, id: place.id, 'aria-current': active?.id === place.id || undefined, onFocus, onClick: () => onOpen(place) }
}

function Statements(props: Props) {
  const { statements, active, isNarrow } = props
  const hover = useHover(props)
  return (
    <ol className="rows">
      {statements.map(({ label, text, sources }, i) => {
        const isOn = sources.some((source) => source.id === active?.id)
        return (
          <li key={i} className={isOn ? 'row on' : 'row'} data-bridge={isOn ? 'from' : undefined} {...hover(isOn ? undefined : sources[0])}>
            <p className="say" dir="auto">{label && `${label} `}{text}</p>
            {!sources.length && <p className="unsupported"><span className="number" />No source. Check this yourself.</p>}
            {isNarrow ? sources.map((source) => (
              <div className="proof" key={source.id}>
                <blockquote><Flat pieces={flatQuote(source.text)} /></blockquote>
                <button {...sourceProps(props, source)}><span className="number">{source.number}</span><span>Read it in {source.title}</span><Icon name="right" /></button>
              </div>
            )) : sources.length > 0 && (
              <div className="sources">
                {sources.map((source) => (
                  <button key={source.id} className="source" {...sourceProps(props, source)}><span className="sr">Source </span>
                    <span className="number">{source.number}</span><PlaceName place={source} />
                  </button>
                ))}
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function PassageList(props: Props) {
  const { passages, active, documents, result } = props
  const hover = useHover(props)
  return (
    <ol className="rows">
      {passages.map((place) => {
        const isOn = place.id === active?.id
        return (
          <li key={place.id} className={isOn ? 'row on' : 'row'} data-bridge={isOn ? 'from' : undefined} {...hover(isOn ? undefined : place)}>
            <button className="passage" {...sourceProps(props, place)}>
              <PlaceName place={place} />
              <Excerpt text={place.text} format={documents?.find((document) => document.id === place.documentId)?.format ?? 'markdown'} question={result.question} />
            </button>
          </li>
        )
      })}
    </ol>
  )
}

const PlaceName = ({ place }: { place: Place }) => <span className="where"><b>{place.title}</b> <span>{sectionName(place.heading, place.title)}</span></span>

const Excerpt = memo(({ text, format, question }: { text: string; format: 'markdown' | 'text'; question: string }) =>
  <span className="excerpt"><Flat pieces={excerpt(text, format, question)} /></span>)

const Flat = ({ pieces }: { pieces: FlatPiece[] }) => pieces.map(({ text, isCode, isWord }, i) => {
  const content = isWord ? <b className="word">{text}</b> : text
  return isCode ? <code key={i}>{content}</code> : <span key={i}>{content}</span>
})
