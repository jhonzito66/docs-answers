import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Answer, Document, DocumentSummary, FoundPassage, Meta, SearchMode } from '../../server/src/schema.ts'
import { AnswerView } from './Answer.tsx'
import { asFailure, call, type Failure } from './api.ts'
import { Ask, examples } from './Ask.tsx'
import { Bridge } from './Bridge.tsx'
import { DocumentPane } from './DocumentPane.tsx'
import { Documents, type FileResult } from './Documents.tsx'
import { Icon } from './Icon.tsx'
import { type Element, parse } from './markdown.ts'
import { passagePlaces, type Place, placeKey, placeName, readStatements } from './statements.ts'
import { describeError } from './texts.ts'

export type Result = {
  question: string
  mode: SearchMode
  step: 'searching' | 'writing' | 'done'
  passages: FoundPassage[]
  /** The parsed documents of the passages and quotes, by placeKey. A document that changed since is missing. */
  blocks: Map<string, Element[]>
  answer?: Answer
  failure?: Failure
}
type View = { at: 'library' } | { at: 'document'; id: string; version?: number } | { at: 'place'; place: Place }
const library: View = { at: 'library' }
const narrow = matchMedia('(width < 62rem)')

function useNarrow() {
  const [isNarrow, setNarrow] = useState(narrow.matches)
  useEffect(() => {
    const update = () => setNarrow(narrow.matches)
    narrow.addEventListener('change', update)
    return () => narrow.removeEventListener('change', update)
  }, [])
  return isNarrow
}

/** Adds the documents of these places. One that cannot be read stays away: its places are then shown as they are stored. */
async function parseDocuments(places: Pick<Place, 'documentId' | 'version'>[], known: Map<string, Element[]>) {
  const blocks = new Map(known)
  const missing = new Map(places.filter((place) => !known.has(placeKey(place))).map((place) => [placeKey(place), place]))
  await Promise.allSettled([...missing].map(async ([key, { documentId, version }]) => {
    const document = await call<Document>('GET', `/documents/${documentId}`)
    if (document.version === version) blocks.set(key, parse(document.text, document.format))
  }))
  return blocks
}

/** The newest version of a document. While another one loads this is still the old one: compare the id. */
function useDocument(id: string | undefined, version: number | undefined) {
  const [loaded, setLoaded] = useState<{ id: string; document?: Document; failure?: Failure }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!id) return
    let isWanted = true
    call<Document>('GET', `/documents/${id}`).then(
      (document) => {
        // The same object if nothing changed: a new one would move the page of somebody who reads it.
        if (isWanted) setLoaded((now) => (now?.id === id && now.document?.version === document.version ? now : { id, document }))
      },
      (error) => { if (isWanted) setLoaded({ id, failure: asFailure(error) }) },
    )
    return () => { isWanted = false }
  }, [id, version, attempt])
  return [id ? loaded : undefined, () => setAttempt((now) => now + 1)] as const
}

export function App() {
  const [meta, setMeta] = useState<Meta>()
  const [documents, setDocuments] = useState<DocumentSummary[]>()
  const [setupFailure, setSetupFailure] = useState<Failure>()
  const [draft, setDraft] = useState('')
  const [mode, setMode] = useState<SearchMode>('full_text')
  const [result, setResult] = useState<Result>()
  const [view, setView] = useState(library)
  const [example, setExample] = useState(0)
  const [files, setFiles] = useState<FileResult[]>([])
  const [status, setStatus] = useState('')
  const [isReading, setReading] = useState(false) // Narrow screens only: the document covers the page.
  const isNarrow = useNarrow()
  const isCovered = isReading && isNarrow
  const main = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const pane = useRef<HTMLElement>(null)
  const lastAsked = useRef(0)

  const place = view.at === 'place' ? view.place : undefined
  const [shown, retry] = useDocument(place?.documentId ?? (view.at === 'document' ? view.id : undefined), place?.version ?? (view.at === 'document' ? view.version : undefined))
  const { answer, passages: found } = result ?? {}
  const statements = useMemo(() => (answer?.status === 'answered' ? readStatements(answer) : []), [answer])
  const passages = useMemo(() => passagePlaces(found ?? []), [found])
  const quotes = statements.flatMap((statement) => statement.sources)
  const neighbours = place?.number ? quotes : passages
  const at = neighbours.findIndex((other) => other.id === place?.id)
  const isLive = meta?.mode === 'live'
  const isBusy = !!result && result.step !== 'done'
  const shownExamples = useMemo(() => examples.flatMap(({ question, source }) => {
    const document = documents?.find((other) => other.source?.endsWith(`/${source}`))
    return document ? [{ question, documentId: document.id }] : []
  }), [documents])

  const loadDocuments = useCallback(async () => setDocuments((await call<{ documents: DocumentSummary[] }>('GET', '/documents')).documents), [])
  const start = useCallback(() => Promise.all([call<Meta>('GET', '/meta'), loadDocuments()]).then(([loaded]) => {
    setMeta(loaded)
    setMode(loaded.defaultSearch)
    setSetupFailure(undefined)
  }).catch((error) => setSetupFailure(asFailure(error))), [loadDocuments])
  // oxlint-disable-next-line react/set-state-in-effect -- It sets the state only when the server has answered.
  useEffect(() => void start(), [start])

  // flushSync: the pane may be new, and a page that was covered cannot take the focus before it is shown again.
  function openDocument(next: View) {
    if (isNarrow && !isReading) history.pushState(null, '')
    flushSync(() => {
      setView(next)
      setReading(isNarrow)
    })
    pane.current?.focus({ preventScroll: true })
  }
  function showLibrary(documentId?: string) {
    flushSync(() => setView(library))
    const heading = document.getElementById('library-heading')
    ;((documentId && document.getElementById(`document-${documentId}`)) || heading)?.focus()
  }
  function returnToOrigin() {
    flushSync(() => setReading(false))
    if (view.at === 'document') return showLibrary(view.id)
    const row = place && document.getElementById(place.id)
    row?.closest('details')?.setAttribute('open', '') // A hidden row cannot take the focus.
    const origin = row ?? main.current?.querySelector<HTMLElement>('#question')
    origin?.focus()
  }
  // On a narrow screen every way back is the Back button of the browser.
  const leaveDocument = () => (isCovered ? history.back() : returnToOrigin())
  useEffect(() => {
    const leave = () => { if (isReading) returnToOrigin() }
    addEventListener('popstate', leave)
    return () => removeEventListener('popstate', leave)
  })

  const show = (next: Place) => setView((now) => (now.at === 'place' && now.place.id === next.id ? now : { at: 'place', place: next }))
  function step(by: number) {
    const next = neighbours[at + by]
    if (!next) return
    show(next)
    document.getElementById(next.id)?.scrollIntoView({ block: 'nearest' })
    setStatus(`${next.number ? `Source ${next.number}` : `Passage ${at + by + 1} of ${passages.length}`}, ${placeName(next)}`)
  }

  async function ask(question: string, using = mode) {
    if (!meta || isBusy) return
    const id = ++lastAsked.current
    // Focus in something that the new state removes goes to the heading, which every state has.
    const update = (next: Result) => {
      if (id !== lastAsked.current) return
      const focused = document.activeElement
      setResult(next)
      requestAnimationFrame(() => { if (focused && focused !== document.body && !focused.isConnected) heading.current?.focus() })
    }
    const base = { question, mode: using }
    setDraft(question)
    if (place) setView({ at: 'document', id: place.documentId, version: place.version }) // It stays, without a mark.
    setStatus('Searching your documents.')
    update({ ...base, step: 'searching', passages: [], blocks: new Map() })
    let found: FoundPassage[] = []
    let blocks: Result['blocks'] = new Map()
    try {
      found = (await call<{ passages: FoundPassage[] }>('POST', '/search', { question, mode: using })).passages
      blocks = await parseDocuments(found, blocks)
      if (id !== lastAsked.current) return
      const first = passagePlaces(found)[0]
      setView(first ? { at: 'place', place: first } : library)
      if (!isLive || !first) {
        const answer: Answer = { status: first ? 'passages_only' : 'not_found', reason: first ? undefined : 'no_match', parts: [], citations: [], passages: found }
        setStatus(first ? `${found.length} ${found.length === 1 ? 'passage' : 'passages'} found.` : 'No passage found.')
        return update({ ...base, step: 'done', passages: found, blocks, answer })
      }
      setStatus(`${found.length} passages found. Writing an answer.`)
      update({ ...base, step: 'writing', passages: found, blocks })
      const answer = await call<Answer>('POST', '/answers', { question, mode: using })
      blocks = await parseDocuments([...answer.passages, ...answer.citations], blocks)
      if (id !== lastAsked.current) return
      const read = answer.status === 'answered' ? readStatements(answer) : []
      const source = read.flatMap((statement) => statement.sources)[0]
      // Somebody who reads in the document keeps it.
      if (!pane.current?.contains(document.activeElement)) setView(source ? { at: 'place', place: source } : library)
      setStatus(answer.status === 'answered'
        ? `Answer ready. ${read.length} ${read.length === 1 ? 'statement' : 'statements'}, ${read.filter((statement) => !statement.sources.length).length} without a source.`
        : answer.status === 'not_found' ? 'I don’t know.' : `${answer.passages.length} passages found.`)
      update({ ...base, step: 'done', passages: answer.passages, blocks, answer })
    } catch (error) {
      if (id === lastAsked.current) {
        if (asFailure(error).code === 'documents_changed') retry() // The open document may be the one that changed.
        setStatus('')
        if (!found.length) setView(library)
      }
      update({ ...base, step: 'done', passages: found, blocks, failure: asFailure(error) })
    }
  }
  function goHome() {
    lastAsked.current++
    setResult(undefined)
    setDraft('')
    setView(library)
    setStatus('')
  }
  function searchByMeaning() {
    setMode('vector')
    if (isLive) main.current?.querySelector<HTMLElement>('#question')?.focus()
    else void ask(result!.question, 'vector')
  }

  const setupError = setupFailure && describeError(setupFailure)
  const isHome = !result
  return (
    <div className="app" data-ribbon={place && !place.number ? 'passage' : 'quote'} data-home={isHome || undefined} data-library={view.at === 'library' || undefined} data-covered={isCovered || undefined}>
      <header inert={isCovered}>
        <button type="button" className="brand" onClick={goHome} aria-label="Docs Answers, first screen">
          <svg viewBox="0 0 28 20" aria-hidden="true"><path d="M0 2h8C15 2 13 9 20 9h8v9h-8C13 18 15 11 8 11H0z" /></svg>
          <span>Docs Answers</span>
        </button>
        {meta && <span className="mode">{isLive ? 'Uses the Claude API' : 'Runs on this computer'}</span>}
        <ThemeButton />
      </header>
      <main ref={main} inert={isCovered}>
        {!isHome && <h1 className="sr">Docs Answers</h1>}
        {isHome && (
          <div className="hero">
            <h1><span>Ask your documents. </span><span>See the exact line.</span></h1>
            <p style={{ visibility: meta ? undefined : 'hidden' }}>{meta?.mode === 'passages'
              ? 'The app finds the passages that fit your question and shows them in their document. This copy runs without Claude, so it writes no answers.'
              : 'Every quote in an answer is checked against the stored document. A statement without a quote is marked. If no source can be checked, the app says “I don’t know”.'}</p>
          </div>
        )}
        <Ask {...{ meta, draft, setDraft, mode, setMode, isBusy, isHome }} onAsk={(question) => void ask(question)} />
        {setupError && (
          <div className="notice" role="alert">
            <Icon name="warning" />
            <div><h2>{setupError.heading}</h2><p>{setupError.text}</p><button type="button" className="second" onClick={() => void start()}>Try again</button></div>
          </div>
        )}
        {isHome && meta && shownExamples.length > 0 && (
          <section className="examples" aria-labelledby="examples">
            <h2 id="examples">Try one of these</h2>
            <ul>
              {shownExamples.map(({ question }, i) => (
                <li key={question}>
                  <button type="button" data-bridge={i === example && view.at === 'library' ? 'from' : undefined} onPointerEnter={() => setExample(i)} onFocus={() => setExample(i)}
                    onClick={() => {
                      setDraft(question)
                      main.current?.querySelector<HTMLElement>('#question')?.focus()
                      if (!isLive) void ask(question)
                    }}>{question}<Icon name="right" /></button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {result && meta && (
          <AnswerView {...{ result, statements, passages, meta, heading, isNarrow }} active={place} onShow={show} onOpen={(next) => openDocument({ at: 'place', place: next })}
            canHover={() => !pane.current?.contains(document.activeElement)} onAgain={() => void ask(result.question, result.mode)} onMeaning={searchByMeaning} />
        )}
      </main>
      <aside aria-label="Documents">
        {view.at === 'library' ? (
          <Documents {...{ documents, files, setFiles, setStatus }} limits={meta?.limits} reload={loadDocuments} hasFailed={!!setupFailure} onRemoved={(id) => setDocuments((all) => all?.filter((document) => document.id !== id))} litId={isHome ? shownExamples[example]?.documentId : undefined}
            onOpen={(id) => openDocument({ at: 'document', id })} />
        ) : (
          <DocumentPane ref={pane} loaded={shown} onRetry={retry} id={place?.documentId ?? (view.at === 'document' ? view.id : '')} place={place} question={result?.question ?? ''}
            position={at} count={neighbours.length} quoteCount={result?.answer?.citations.length ?? 0} onStep={step} onLeave={leaveDocument} onLibrary={() => showLibrary()} />
        )}
      </aside>
      <Bridge />
      <output className="sr">{status}</output>
    </div>
  )
}

function ThemeButton() {
  function change() {
    const now = document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    const next = now === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try { localStorage.setItem('theme', next) } catch { /* A browser may refuse. The choice then lasts until the page closes. */ }
  }
  return <button type="button" className="round" aria-label="Change between light and dark" title="Light or dark" onClick={change}><Icon name="theme" /></button>
}
