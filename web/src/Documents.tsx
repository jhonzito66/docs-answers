import { useId, useRef, useState } from 'react'
import type { AlreadyAddedDetails, DocumentInput, DocumentSummary, Meta } from '../../server/src/schema.ts'
import { asFailure, call, Failure } from './api.ts'
import { Icon } from './Icon.tsx'
import { describeError, describeFileError } from './texts.ts'

export type FileResult = { name: string; state: 'Waiting' | 'Adding' | 'Added' | 'Not added'; reason?: string; sameAs?: string }

type Props = {
  documents?: DocumentSummary[]
  limits?: Meta['limits']
  files: FileResult[]
  setFiles: (update: (files: FileResult[]) => FileResult[]) => void
  setStatus: (text: string) => void
  reload: () => Promise<void>
  litId?: string
  onOpen: (id: string) => void
}

async function add(file: File, limits: Meta['limits']) {
  const [, name, ending] = /^(.*)\.(md|txt)$/i.exec(file.name) ?? []
  if (name === undefined || !ending) throw new Failure('wrong_type')
  if (file.size > limits.documentBytes) throw new Failure('text_too_large')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw new Failure('not_utf8')
  }
  const title = name.slice(0, limits.titleCharacters).replace(/[\uD800-\uDBFF]$/, '')
  if (!title.trim()) throw new Failure('blank_title')
  await call('POST', '/documents', { title, format: ending.toLowerCase() === 'md' ? 'markdown' : 'text', text } satisfies DocumentInput)
}

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' })

export function Documents({ documents, limits, files, setFiles, setStatus, reload, litId, onOpen }: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const [removing, setRemoving] = useState<string>()
  const [problem, setProblem] = useState('')
  const isAdding = files.some((file) => file.state === 'Adding' || file.state === 'Waiting')

  async function addAll(chosen: File[]) {
    if (!limits || !chosen.length) return
    setFiles(() => chosen.map(({ name }) => ({ name, state: 'Waiting' })))
    let added = 0
    for (const [i, file] of chosen.entries()) {
      const update = (next: Omit<FileResult, 'name'>) => setFiles((all) => all.map((other, j) => (j === i ? { name: other.name, ...next } : other)))
      update({ state: 'Adding' })
      try {
        await add(file, limits)
        added++
        update({ state: 'Added' })
      } catch (error) {
        const failure = asFailure(error)
        update({ state: 'Not added', reason: describeFileError(failure, file.size, limits), sameAs: failure.code === 'already_added' ? (failure.details as AlreadyAddedDetails).id : undefined })
      }
      await reload().catch(() => {}) // The list is then old. The result of the file is still right.
    }
    setStatus(`${added} of ${chosen.length} files added.`)
  }

  async function remove({ id, title }: DocumentSummary, next: string | undefined) {
    let text = `"${title}" was removed.`
    try {
      await call('DELETE', `/documents/${id}`)
    } catch (error) {
      const failure = asFailure(error)
      if (failure.code !== 'not_found') {
        setProblem(`"${title}" was not removed. ${describeError(failure).text}`)
        return
      }
      text = `"${title}" was already removed.`
    }
    setProblem('')
    setStatus(text)
    await reload().catch(() => setProblem('The list could not be read again. Reload the page.'))
    setRemoving(undefined)
    requestAnimationFrame(() => (document.getElementById(`document-${next}`) ?? document.getElementById('library-heading'))?.focus())
  }

  return (
    <div className="scroll library">
      <div className="libraryhead">
        <div>
          <h2 id="library-heading" tabIndex={-1}>Your documents</h2>
          {documents && limits && <p className="note">{documents.length} of {limits.documents}. Markdown or plain text, up to {limits.documentBytes / 1000} KB each. English works best.</p>}
        </div>
        <button type="button" className="second" aria-disabled={isAdding || !limits} onClick={() => { if (!isAdding && limits) picker.current?.click() }}>
          <Icon name="plus" />{isAdding ? `Adding ${files.filter((file) => file.state !== 'Waiting').length} of ${files.length}` : 'Add documents'}
        </button>
        <input ref={picker} type="file" accept=".md,.txt" multiple hidden onChange={(event) => {
          void addAll([...event.target.files ?? []])
          event.target.value = '' // Or the same file could not be chosen again.
        }} />
      </div>
      {files.length > 0 && (
        <ul className="files" aria-label="Added files">
          {files.map((file, i) => {
            const same = documents?.find((document) => document.id === file.sameAs)
            return (
              <li key={i}>
                <b>{file.name}</b><span>{file.state}</span>
                {file.state === 'Adding' && <p className="slow">A long text takes about 10 seconds.</p>}
                {file.reason && <p>{file.reason}{same && <> <button type="button" className="link" onClick={() => onOpen(same.id)}>Open “{same.title}”</button></>}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {!documents && <p className="late note empty">Loading documents...</p>}
      {documents?.length === 0 && (
        <div className="empty">
          <h3>No documents yet</h3>
          <p>Add Markdown or plain text files, up to 200 KB each. Then ask a question about them. The example documents come back if you restart the app while this list is empty.</p>
        </div>
      )}
      <ul className="documents">
        {documents?.map((document, i) => (
          <li key={document.id} className={document.id === litId ? 'on' : undefined} data-bridge={document.id === litId ? 'to' : undefined}>
            {removing === document.id ? (
              <Confirm document={document} problem={problem} onRemove={() => remove(document, (documents[i + 1] ?? documents[i - 1])?.id)} onKeep={() => {
                setRemoving(undefined)
                setProblem('')
                requestAnimationFrame(() => window.document.getElementById(`remove-${document.id}`)?.focus())
              }} />
            ) : (
              <>
                <button type="button" id={`document-${document.id}`} className="open" onClick={() => onOpen(document.id)}>
                  <b>{document.title}</b><span>{document.source ? 'Example' : `Added ${day.format(new Date(document.createdAt))}`}</span>
                </button>
                <button type="button" id={`remove-${document.id}`} className="round" aria-label={`Remove ${document.title}`} title="Remove" onClick={() => { setProblem(''); setRemoving(document.id) }}><Icon name="close" /></button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Confirm({ document, problem, onRemove, onKeep }: { document: DocumentSummary; problem: string; onRemove: () => Promise<void>; onKeep: () => void }) {
  const [isRemoving, setRemoving] = useState(false)
  const text = useId()
  return (
    <fieldset className="confirm" aria-labelledby={text}>
      <p id={text}><b>Remove “{document.title}”?</b> Its text and passages are deleted from this computer. This cannot be undone.</p>
      <p className="problem" role="alert">{problem}</p>
      <div>
        <button type="button" className="danger" aria-disabled={isRemoving} onClick={() => {
          if (isRemoving) return
          setRemoving(true)
          void onRemove().finally(() => setRemoving(false))
        }}>Remove document</button>
        <button type="button" className="second" ref={focusOnce} onClick={onKeep}>Keep it</button>
      </div>
    </fieldset>
  )
}
/** Outside of the component, so that a new render does not take the focus again. */
const focusOnce = (button: HTMLButtonElement | null) => button?.focus()
