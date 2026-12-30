import type { DocumentInput, Meta } from '../../server/src/schema.ts'
import { Failure } from './api.ts'

/** The text of a chosen file, or a Failure that describeFileError knows. */
export async function readFile(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>, limits: Meta['limits']): Promise<DocumentInput> {
  const [, name, ending] = /^(.*)\.(md|txt)$/i.exec(file.name) ?? []
  if (name === undefined || !ending) throw new Failure('wrong_type')
  if (file.size > limits.documentBytes) throw new Failure('text_too_large')
  const bytes = await file.arrayBuffer().catch(() => { throw new Failure('unreadable') })
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Failure('not_utf8')
  }
  const title = name.slice(0, limits.titleCharacters).replace(/[\uD800-\uDBFF]$/, '')
  if (!title.trim()) throw new Failure('blank_title')
  return { title, format: ending.toLowerCase() === 'md' ? 'markdown' : 'text', text }
}
