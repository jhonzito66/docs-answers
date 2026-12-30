import { useId, useRef, useState } from 'react'
import type { Meta, SearchMode } from '../../server/src/schema.ts'
import { Icon } from './Icon.tsx'
import { searches } from './texts.ts'

/** None of them is in the evaluation. Shown only while their document is in the library. */
export const examples = [
  { question: 'Does async work continue after handlerTimeout fires?', source: 'Server.md' },
  { question: 'What does reply.hijack() do?', source: 'Reply.md' },
  { question: 'How do I set the prefix for a plugin?', source: 'Plugins.md' },
]

type Props = {
  meta?: Meta
  draft: string
  setDraft: (draft: string) => void
  mode: SearchMode
  setMode: (mode: SearchMode) => void
  isBusy: boolean
  isHome: boolean
  onAsk: (question: string) => void
}

export function Ask({ meta, draft, setDraft, mode, setMode, isBusy, isHome, onAsk }: Props) {
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const ids = { error: useId(), note: useId(), search: useId() }
  const limit = meta?.limits.questionCharacters ?? 500
  const length = Array.from(draft.trim()).length
  const isOff = !meta || isBusy

  function submit() {
    if (isOff) return
    const problem = !length ? 'Write a question.' : length > limit ? `This question has ${length} characters. The limit is ${limit}.` : ''
    setError(problem)
    if (problem) field.current?.focus()
    else onAsk(draft.trim())
  }

  const choice = (
    <fieldset disabled={!meta}>
      <legend className="sr">Kind of search</legend>
      {(Object.keys(searches) as SearchMode[]).map((key) => (
        <label key={key}><input type="radio" name="search" value={key} checked={mode === key} aria-describedby={ids.search} onChange={() => setMode(key)} />{searches[key].name}</label>
      ))}
      <p id={ids.search} className="note">{searches[mode].note}</p>
    </fieldset>
  )
  return (
    <form className={isHome ? 'ask large' : 'ask'} onSubmit={(event) => { event.preventDefault(); submit() }}>
      <label htmlFor="question" className="sr">Ask your documents a question</label>
      <div className="field">
        <textarea id="question" ref={field} rows={isHome ? 2 : 1} placeholder="Type a question" value={draft} aria-invalid={!!error} aria-describedby={`${ids.error} ${ids.note}`}
          onChange={(event) => { setDraft(event.target.value); setError('') }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            submit()
          }} />
        <button className="primary" aria-disabled={isOff}>{meta?.mode === 'live' ? 'Ask' : 'Find passages'}</button>
      </div>
      <p id={ids.error} className="problem" role="alert">{error && <><Icon name="warning" />{error}</>}</p>
      <div id={ids.note} className="note">
        {meta?.mode === 'live' && <p>Sends your question and five passages to Claude. Each question costs money.</p>}
        {length >= limit * 0.8 && <p>{length} of {limit} characters</p>}
      </div>
      {isHome ? choice : <details><summary>Search: {searches[mode].name}</summary>{choice}</details>}
    </form>
  )
}
